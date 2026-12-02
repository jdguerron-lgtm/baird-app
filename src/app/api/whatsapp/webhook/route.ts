import { after, NextRequest, NextResponse } from 'next/server'
import { enviarMensajeTexto, verificarFirmaWebhook } from '@/lib/services/whatsapp.service'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { agenteAtiende, alertarTodo } from '@/lib/services/agente-wa/config'
import { alertaPrescindible, atenderMensajeEntrante, type ResultadoTurno } from '@/lib/services/agente-wa/turno-fijo'

// Número que recibe la alerta de cada mensaje entrante a la línea (2026-08-23).
// Mensaje libre (no plantilla): solo llega si este número tiene ventana de 24h
// abierta con la línea — basta con que le escriba cualquier cosa a la línea de
// vez en cuando. El fallo queda en logs, nunca rompe el webhook.
const ALERTA_ENTRANTES_PHONE = process.env.WHATSAPP_ALERT_PHONE ?? '573153019192'

type WebhookMessage = {
  /** wamid del mensaje (lo usa el agente para no procesarlo dos veces). */
  id?: string
  from?: string
  type?: string
  timestamp?: string
  text?: { body?: string }
  button?: { text?: string }
  interactive?: { button_reply?: { title?: string }; list_reply?: { title?: string } }
  image?: { caption?: string }
  video?: { caption?: string }
  document?: { caption?: string; filename?: string }
  location?: { latitude?: number; longitude?: number; name?: string; address?: string }
  /** Presente solo si el chat vino de un anuncio de clic a WhatsApp (ver agente-wa/anuncio.ts). */
  referral?: unknown
}

type WebhookContact = { wa_id?: string; profile?: { name?: string } }

/**
 * Un status=failed de Meta (número sin WhatsApp, mal digitado, bloqueado…)
 * se registra en el historial de la solicitud ACTIVA más reciente de ese
 * cliente (tipo 'mensaje_cliente', payload.entrega='failed'), para que el
 * admin lo vea en /admin/solicitudes/[id] en vez de solo en los logs de
 * Vercel (2026-10-09). Best-effort: nunca rompe el webhook.
 */
const ESTADOS_TERMINALES = ['completada', 'cancelada', 'en_disputa', 'reparacion_rechazada', 'finalizado_sin_reparacion', 'no_show_cliente']

async function registrarEntregaFallida(recipient: string, wamid: string, detalle: string): Promise<void> {
  try {
    const { data: sol } = await supabaseAdmin
      .from('solicitudes_servicio')
      .select('id, estado')
      // Titular o receptor del servicio (2026-10-13): el failed de Meta puede
      // ser de cualquiera de los dos números.
      .or(`cliente_telefono.eq.${recipient},receptor_telefono.eq.${recipient}`)
      .not('estado', 'in', `(${ESTADOS_TERMINALES.join(',')})`)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!sol) return
    await supabaseAdmin.from('solicitud_eventos').insert({
      solicitud_id: sol.id,
      tipo: 'mensaje_cliente',
      estado_previo: sol.estado,
      estado_nuevo: sol.estado,
      actor: 'sistema',
      motivo: `⚠️ WhatsApp NO entregado al cliente (+${recipient}): ${detalle || 'sin detalle de Meta'}. Verifica el número o contáctalo por otro medio.`,
      payload: { canal: 'whatsapp', entrega: 'failed', wamid, detalle },
    })
  } catch (err) {
    console.error('[Webhook] No se pudo registrar la entrega fallida en el historial:', err)
  }
}

function describirContenido(msg: WebhookMessage): string {
  switch (msg.type) {
    case 'text':
      return msg.text?.body ?? '(texto vacío)'
    case 'button':
      return `[Botón] ${msg.button?.text ?? ''}`.trim()
    case 'interactive':
      return `[Respuesta] ${msg.interactive?.button_reply?.title ?? msg.interactive?.list_reply?.title ?? ''}`.trim()
    case 'image':
      return `[Imagen]${msg.image?.caption ? ` ${msg.image.caption}` : ''}`
    case 'video':
      return `[Video]${msg.video?.caption ? ` ${msg.video.caption}` : ''}`
    case 'audio':
      return '[Audio / nota de voz]'
    case 'document':
      return `[Documento] ${msg.document?.filename ?? ''}${msg.document?.caption ? ` — ${msg.document.caption}` : ''}`.trim()
    case 'location': {
      const loc = msg.location
      const etiqueta = [loc?.name, loc?.address].filter(Boolean).join(', ')
      return `[Ubicación] ${etiqueta || `${loc?.latitude ?? '?'}, ${loc?.longitude ?? '?'}`}`
    }
    case 'sticker':
      return '[Sticker]'
    case 'contacts':
      return '[Contacto compartido]'
    default:
      return `[${msg.type ?? 'mensaje'}]`
  }
}

/**
 * Alerta al admin por cada mensaje entrante (2026-08-23). Best-effort:
 * si el envío falla (p.ej. ventana de 24h cerrada con el admin) solo
 * se loguea — el webhook siempre responde 200 a Meta. Nunca lanza.
 */
async function alertarMensajeEntrante(msg: WebhookMessage, contacts: WebhookContact[]): Promise<void> {
  if (msg.from && msg.from !== ALERTA_ENTRANTES_PHONE) {
    const nombre = contacts.find(c => c.wa_id === msg.from)?.profile?.name
    const alerta =
      `🔔 Esta persona necesita atención con un servicio.\n\n` +
      `👤 ${nombre ?? 'Sin nombre'}\n` +
      `📱 +${msg.from}\n` +
      `💬 ${describirContenido(msg)}`
    try {
      await enviarMensajeTexto(ALERTA_ENTRANTES_PHONE, alerta)
    } catch (err) {
      console.error(
        `[Webhook] Alerta de mensaje entrante NO enviada a ${ALERTA_ENTRANTES_PHONE}:`,
        err instanceof Error ? err.message : String(err),
      )
    }
  }
}

/**
 * Agente de WhatsApp, fase 0 (2026-11-24): por cada mensaje que le toca al
 * agente (`agenteAtiende`), guardar, clasificar y enviar la respuesta fija.
 * Corre DESPUÉS de responder 200 a Meta (`after()`), en orden y de a uno.
 *
 * Nunca lanza: un fallo al guardar o responder solo se loguea. La alerta a la
 * persona ya salió antes (camino de siempre) salvo que `alertaDiferida` sea
 * true (AGENTE_WA_ALERTAR_TODO=false): ahí se decide con el resultado del
 * turno, y si el turno falló se alerta igual.
 *
 * Ver src/lib/services/agente-wa/ y docs/mejoras-futuras/agente-whatsapp/README.md.
 */
type PendienteAgente = { msg: WebhookMessage; alertaDiferida: boolean }

async function atenderConAgente(pendientes: PendienteAgente[], contacts: WebhookContact[]): Promise<void> {
  for (const { msg, alertaDiferida } of pendientes) {
    let resultado: ResultadoTurno | null = null
    try {
      resultado = await atenderMensajeEntrante({
        wamid: msg.id ? String(msg.id) : null,
        from: String(msg.from ?? ''),
        tipo: String(msg.type ?? 'desconocido'),
        texto: describirContenido(msg),
        referral: msg.referral,
      })
      console.log(
        `[Webhook][agente-wa] ${msg.from}: ${resultado.tipoContacto} — ` +
        `${resultado.respondio ? 'respuesta fija enviada' : `sin respuesta (${resultado.motivo})`}`,
      )
    } catch (err) {
      console.error(
        `[Webhook][agente-wa] No se pudo atender el mensaje de ${msg.from}:`,
        err instanceof Error ? err.message : String(err),
      )
    }
    try {
      if (alertaDiferida && !alertaPrescindible(resultado)) await alertarMensajeEntrante(msg, contacts)
    } catch (err) {
      console.error('[Webhook][agente-wa] Alerta diferida falló:', err instanceof Error ? err.message : String(err))
    }
  }
}

/**
 * GET /api/whatsapp/webhook
 *
 * Verificación del webhook requerida por Meta al configurarlo en el panel.
 * Meta hace un GET con hub.mode, hub.verify_token y hub.challenge.
 * Si el verify_token coincide, responde con hub.challenge para confirmar.
 */
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url)

  const mode = searchParams.get('hub.mode')
  const token = searchParams.get('hub.verify_token')
  const challenge = searchParams.get('hub.challenge')

  if (mode === 'subscribe' && token === process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN) {
    console.log('[Webhook] Verificación exitosa')
    return new NextResponse(challenge, { status: 200 })
  }

  console.warn('[Webhook] Verificación fallida — token incorrecto')
  return new NextResponse('Forbidden', { status: 403 })
}

/**
 * POST /api/whatsapp/webhook
 *
 * Recibe eventos de la API de WhatsApp (mensajes entrantes de usuarios).
 * Por cada mensaje entrante reenvía una alerta a la línea de atención y
 * registra los envíos fallidos (status=failed). Con `AGENTE_WA_ENABLED=true`
 * además guarda el mensaje y envía la respuesta fija del agente (fase 0);
 * con el interruptor apagado se comporta exactamente como antes.
 *
 * La lógica de aceptación ocurre en /api/whatsapp/accept (cuando el técnico
 * abre el link /aceptar/{token} desde su browser), NO desde aquí.
 *
 * Si en el futuro se usan botones interactivos o respuestas de texto en lugar
 * de links, este handler procesaría los button_reply events.
 */
export async function POST(req: NextRequest) {
  try {
    const rawBody = await req.text()

    // Verificar firma obligatoria (rechazar requests sin firma o con firma inválida)
    const signature = req.headers.get('x-hub-signature-256')
    if (!signature || !verificarFirmaWebhook(rawBody, signature)) {
      console.warn('[Webhook] Firma ausente o inválida — request rechazado')
      return new NextResponse('Unauthorized', { status: 401 })
    }

    const body = JSON.parse(rawBody)

    // Meta envía un ping de prueba con este formato — responder 200 siempre
    if (body.object !== 'whatsapp_business_account') {
      return NextResponse.json({ status: 'ignored' })
    }

    // Log del evento para debugging (sin procesar lógica de negocio aquí aún)
    const entries = body.entry ?? []
    for (const entry of entries) {
      for (const change of entry.changes ?? []) {
        const messages = change.value?.messages ?? []
        const contacts: WebhookContact[] = change.value?.contacts ?? []
        const pendientesAgente: PendienteAgente[] = []
        for (const msg of messages) {
          console.log(`[Webhook] Mensaje de ${msg.from}: tipo=${msg.type}`)

          // Agente de WhatsApp (fase 0). Con AGENTE_WA_ENABLED apagado
          // `atiende` es siempre false y este bloque queda como antes: solo
          // la alerta.
          const atiende = agenteAtiende(msg.from)
          const alertaDiferida = atiende && !alertarTodo()

          // Alerta al admin por cada mensaje entrante (2026-08-23). Best-effort:
          // si el envío falla (p.ej. ventana de 24h cerrada con el admin) solo
          // se loguea — el webhook siempre responde 200 a Meta.
          if (!alertaDiferida) await alertarMensajeEntrante(msg as WebhookMessage, contacts)

          if (atiende) pendientesAgente.push({ msg: msg as WebhookMessage, alertaDiferida })
        }

        // El turno del agente corre tras responder a Meta (docs/GOTCHAS.md:
        // nada de promesas sueltas). Si `after()` no está disponible, se
        // espera aquí mismo: `atenderConAgente` nunca lanza.
        if (pendientesAgente.length > 0) {
          const tarea = () => atenderConAgente(pendientesAgente, contacts)
          let programada = false
          try {
            after(tarea)
            programada = true
          } catch (err) {
            console.warn('[Webhook][agente-wa] after() no disponible, se atiende en línea:', err instanceof Error ? err.message : String(err))
          }
          if (!programada) await tarea()
        }

        // Detección de envíos fallidos (2026-08-07). Meta acepta el POST de
        // enviarPlantilla (200 + wamid) aunque el número no exista — el fallo
        // real llega DESPUÉS por acá como status=failed (p.ej. error 131026
        // "message undeliverable" cuando el número no tiene WhatsApp o está
        // mal digitado). Caso real: cliente tipeó su celular con 9 dígitos,
        // la cotización "se envió" dos veces y nunca llegó. Este log hace el
        // fallo visible en los runtime logs de Vercel (buscar "UNDELIVERED").
        const statuses = change.value?.statuses ?? []
        for (const st of statuses) {
          if (st.status === 'failed') {
            const errores = (st.errors ?? [])
              .map((e: { code?: number; title?: string; message?: string }) =>
                `${e.code ?? '?'} ${e.title ?? e.message ?? ''}`.trim())
              .join('; ')
            console.error(
              `[Webhook] ⚠️ UNDELIVERED — mensaje ${st.id} a ${st.recipient_id} FALLÓ: ${errores || 'sin detalle'}. ` +
              `Revisar cliente_telefono/whatsapp del destinatario en la BD (¿número incompleto o sin WhatsApp?).`,
            )
            if (st.recipient_id) await registrarEntregaFallida(String(st.recipient_id), String(st.id ?? ''), errores)
          }
        }
      }
    }

    // Meta requiere respuesta 200 inmediata
    return NextResponse.json({ status: 'ok' })
  } catch (error) {
    console.error('[Webhook] Error procesando evento:', error)
    // Aún así respondemos 200 para evitar reintentos de Meta
    return NextResponse.json({ status: 'error_logged' })
  }
}
