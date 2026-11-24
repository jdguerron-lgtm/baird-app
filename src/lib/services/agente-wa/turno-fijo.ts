/**
 * Agente de WhatsApp — turno en modo `fijo` (fase 0, 2026-11-24).
 *
 * Qué hace con UN mensaje entrante a la línea de la API:
 *   1. Clasifica al remitente (enrutador).
 *   2. Abre o reutiliza su conversación y guarda el mensaje. Si el `wamid` ya
 *      estaba guardado (Meta reintentó), termina.
 *   3. Guarda el anuncio de origen si el mensaje lo trae.
 *   4. Envía la respuesta fija que le corresponde, UNA sola vez por
 *      conversación: en el primer mensaje, o si la última respuesta salió hace
 *      más de 24 horas. Nunca a cada mensaje.
 *
 * Sin IA, sin herramientas. Es además el respaldo permanente de la fase 1.
 *
 * Esta función puede LANZAR (base caída, tabla sin migrar…). El receptor la
 * envuelve en try/catch: un fallo aquí nunca rompe el webhook ni impide la
 * alerta a la persona. Ante la duda, no responde.
 *
 * Especificación: docs/mejoras-futuras/agente-whatsapp/README.md § 5 y § 11.
 */
import { enviarMensajeTexto, isPhoneAllowed } from '@/lib/services/whatsapp.service'
import { phoneToDigits } from '@/lib/utils/phone'
import { extraerAnuncio } from './anuncio'
import { modoAgente } from './config'
import {
  abrirOReutilizarConversacion,
  guardarMensajeEntrante,
  guardarMensajeSaliente,
  liberarRespuesta,
  marcarEntranteProcesado,
  reclamarRespuesta,
  registrarEntrante,
} from './conversacion.repo'
import { clasificarRemitente, type TipoContacto } from './enrutador'
import { construirRespuestaFija } from './respuestas-fijas'

/** Horas mínimas entre dos respuestas fijas a la misma conversación. */
export const HORAS_ENTRE_RESPUESTAS_FIJAS = 24

/**
 * Tipos de mensaje de Meta que se guardan pero no disparan respuesta: una
 * reacción a una plantilla o un aviso del sistema (cambio de número) no son
 * alguien pidiendo ayuda.
 */
const TIPOS_SIN_RESPUESTA = new Set(['reaction', 'system'])

export interface MensajeEntrante {
  /** `messages[].id` de Meta. */
  wamid: string | null
  /** `messages[].from`. */
  from: string
  /** `messages[].type`. */
  tipo: string
  /** Contenido ya resumido por el receptor (texto o "[Imagen] pie de foto"). */
  texto: string
  /** `messages[].referral`, si el chat vino de un anuncio. */
  referral?: unknown
}

export type MotivoTurno =
  | 'respondida'
  | 'wamid_repetido'
  | 'contacto_sin_respuesta'
  | 'tipo_de_mensaje_sin_respuesta'
  | 'filtrado_whitelist_pruebas'
  | 'ya_respondida'
  | 'envio_fallido'

export interface ResultadoTurno {
  tipoContacto: TipoContacto
  duplicado: boolean
  respondio: boolean
  motivo: MotivoTurno
}

/** true si ya pasó el tiempo mínimo desde la última respuesta (o nunca hubo). */
export function respuestaFijaPendiente(ultimoSalienteAt: string | null, ahora: Date): boolean {
  if (!ultimoSalienteAt) return true
  const ms = ahora.getTime() - new Date(ultimoSalienteAt).getTime()
  if (!Number.isFinite(ms)) return true
  return ms > HORAS_ENTRE_RESPUESTAS_FIJAS * 60 * 60 * 1000
}

/**
 * Con `AGENTE_WA_ALERTAR_TODO=false`, ¿se puede omitir la alerta a la persona
 * por este mensaje? Solo cuando el turno terminó bien Y el mensaje no necesita
 * a nadie: reintento de Meta, supervisor (sus mensajes existen para mantener
 * abierta la ventana del resumen diario) o número interno. Clientes y técnicos
 * SIEMPRE alertan en modo fijo: no hay escalamiento ni bandeja todavía, y el
 * texto que reciben promete que una persona verá su mensaje. Si el turno falló
 * (`null`), se alerta.
 */
export function alertaPrescindible(resultado: ResultadoTurno | null): boolean {
  if (!resultado) return false
  if (resultado.duplicado) return true
  return resultado.tipoContacto === 'supervisor' || resultado.tipoContacto === 'interno'
}

export async function atenderMensajeEntrante(msg: MensajeEntrante, ahora: Date = new Date()): Promise<ResultadoTurno> {
  const modo = modoAgente()
  const telefono = phoneToDigits(msg.from)

  const clasificacion = await clasificarRemitente(telefono)
  const conv = await abrirOReutilizarConversacion(telefono, clasificacion.tipo)

  const guardado = await guardarMensajeEntrante({
    conversacionId: conv.id,
    wamid: msg.wamid,
    tipo: msg.tipo,
    texto: msg.texto,
  })
  if (guardado.duplicado) {
    return { tipoContacto: clasificacion.tipo, duplicado: true, respondio: false, motivo: 'wamid_repetido' }
  }

  const anuncioDelMensaje = extraerAnuncio(msg.referral, msg.wamid, ahora)
  await registrarEntrante(conv.id, { tipo: clasificacion.tipo, ahora, anuncio: anuncioDelMensaje })

  const terminar = async (respondio: boolean, motivo: MotivoTurno, extra: Record<string, unknown> = {}) => {
    if (guardado.id) {
      await marcarEntranteProcesado(
        guardado.id,
        { modo, tipo_contacto: clasificacion.tipo, respondio, motivo, ...extra },
        ahora,
      )
    }
    return { tipoContacto: clasificacion.tipo, duplicado: false, respondio, motivo }
  }

  const respuesta = construirRespuestaFija(clasificacion, {
    anuncioDelMensaje,
    anuncioGuardado: conv.anuncio,
    ahora,
  })
  if (!respuesta) return terminar(false, 'contacto_sin_respuesta')
  if (TIPOS_SIN_RESPUESTA.has(msg.tipo)) return terminar(false, 'tipo_de_mensaje_sin_respuesta')

  // `enviarMensajeTexto` omite en silencio los números fuera de
  // BAIRD_TEST_PHONE_WHITELIST: se revisa antes para no registrar como enviada
  // una respuesta que nunca salió.
  if (!isPhoneAllowed(telefono)) return terminar(false, 'filtrado_whitelist_pruebas')

  if (!respuestaFijaPendiente(conv.ultimo_saliente_at, ahora)) return terminar(false, 'ya_respondida')
  if (!(await reclamarRespuesta(conv, ahora))) return terminar(false, 'ya_respondida')

  try {
    await enviarMensajeTexto(telefono, respuesta.texto)
  } catch (err) {
    const detalle = err instanceof Error ? err.message : String(err)
    console.error(`[agente-wa] respuesta fija NO enviada a ${telefono}:`, detalle)
    await liberarRespuesta(conv)
    return terminar(false, 'envio_fallido', { error: detalle.slice(0, 300) })
  }

  await guardarMensajeSaliente({
    conversacionId: conv.id,
    texto: respuesta.texto,
    detalle: { modo, respuesta: respuesta.clave, en_respuesta_a: msg.wamid },
    ahora,
  })
  return terminar(true, 'respondida', { respuesta: respuesta.clave })
}
