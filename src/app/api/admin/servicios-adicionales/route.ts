import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin as supabase } from '@/lib/supabase-admin'
import { obtenerEmailAdmin } from '@/lib/auth/admin'
import { ESTADOS_TERMINALES } from '@/lib/constants/estados'
import { enviarValorActualizadoCliente, notificarCambioEstado } from '@/lib/services/whatsapp.service'
import type { CotizacionReparacion } from '@/types/solicitud'
import {
  aplicarAdicionales,
  construirAdicional,
  leerAdicionales,
  MAX_ADICIONALES,
  type ServicioAdicional,
} from '@/lib/utils/servicios-adicionales'

export const maxDuration = 30

/**
 * POST /api/admin/servicios-adicionales  (2026-12-18)
 *
 * El admin agrega o quita servicios adicionales de un caso PARTICULAR que ya
 * tiene cotización (lo que el cliente pidió de más: otro mantenimiento, un
 * cambio de filtro, un trabajo extra).
 *
 * Body: { id: string, adicionales: Array<{ id?, tipo, tipo_equipo?, descripcion?, costo_tecnico? }> }
 *   - `adicionales` es la LISTA COMPLETA que debe quedar.
 *   - Una entrada cuyo `id` ya existe se conserva tal cual (mismo precio y
 *     mismo autor); las demás se calculan en el servidor; las que falten se quitan.
 *
 * Efecto:
 *   - cotizacion.adicionales + total y agregados recalculados (aplicarAdicionales).
 *   - pago_tecnico += diferencia de lo que gana el técnico por las líneas.
 *   - Si el total al cliente cambió: reabre la aprobación (estado →
 *     cotizacion_enviada) y avisa con valor_actualizado_cliente_v1, igual que
 *     /api/admin/actualizar-valor.
 *   - Cotización aún sin precio (pendiente_precio): solo guarda la lista; se
 *     suma cuando el admin fije precios en /api/cotizacion-precios.
 *
 * No toca el módulo de pagos: los cobros leen cotizacion.total.
 */
export async function POST(req: NextRequest) {
  try {
    const adminEmail = await obtenerEmailAdmin(req)
    if (!adminEmail) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Body inválido' }, { status: 400 })
    const id = typeof body.id === 'string' ? body.id.trim() : ''
    if (!id) return NextResponse.json({ error: 'id requerido' }, { status: 400 })
    if (!Array.isArray(body.adicionales)) return NextResponse.json({ error: 'adicionales requerido (lista)' }, { status: 400 })
    if (body.adicionales.length > MAX_ADICIONALES) {
      return NextResponse.json({ error: `Máximo ${MAX_ADICIONALES} servicios adicionales por caso` }, { status: 400 })
    }

    const { data: sol, error: readErr } = await supabase
      .from('solicitudes_servicio')
      .select('id, estado, es_garantia, tipo_solicitud, cotizacion, pago_tecnico, created_at')
      .eq('id', id)
      .single()
    if (readErr || !sol) return NextResponse.json({ error: 'Solicitud no encontrada' }, { status: 404 })

    if (sol.es_garantia) {
      return NextResponse.json(
        { error: 'En garantía paga la marca: un servicio adicional va como un caso particular aparte.' },
        { status: 409 },
      )
    }
    if (ESTADOS_TERMINALES.has(sol.estado)) {
      return NextResponse.json({ error: `El caso está cerrado ("${sol.estado}"); no se le pueden agregar servicios.` }, { status: 409 })
    }
    const cotPrev = (sol.cotizacion ?? null) as CotizacionReparacion | null
    if (!cotPrev?.token) {
      return NextResponse.json(
        { error: 'Este caso todavía no tiene cotización. Los servicios adicionales se agregan desde el diagnóstico del técnico o después de él.' },
        { status: 409 },
      )
    }

    // Lista final: las líneas existentes (por id) se conservan intactas.
    const previas = leerAdicionales(cotPrev)
    const porId = new Map(previas.map(a => [a.id, a]))
    const nuevas: ServicioAdicional[] = []
    for (const entrada of body.adicionales as unknown[]) {
      const idEntrada = entrada && typeof entrada === 'object' ? (entrada as { id?: unknown }).id : null
      const existente = typeof idEntrada === 'string' ? porId.get(idEntrada) : undefined
      if (existente) {
        nuevas.push(existente)
        continue
      }
      const r = construirAdicional(entrada, { creadaEn: sol.created_at, agregadoPor: adminEmail })
      if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
      nuevas.push(r.adicional)
    }
    if (new Set(nuevas.map(a => a.id)).size !== nuevas.length) {
      return NextResponse.json({ error: 'Hay servicios adicionales repetidos' }, { status: 400 })
    }

    const agregadas = nuevas.filter(a => !porId.has(a.id))
    const idsNuevos = new Set(nuevas.map(a => a.id))
    const quitadas = previas.filter(a => !idsNuevos.has(a.id))
    if (agregadas.length === 0 && quitadas.length === 0) {
      return NextResponse.json({ success: true, sin_cambios: true, cotizacion: cotPrev, estado: sol.estado, pago_tecnico: sol.pago_tecnico })
    }

    const resumen = [
      ...agregadas.map(a => `+ ${a.descripcion} ($${a.total_cliente.toLocaleString('es-CO')})`),
      ...quitadas.map(a => `− ${a.descripcion} ($${a.total_cliente.toLocaleString('es-CO')})`),
    ].join('; ')
    const estadoPrevio = sol.estado
    const now = new Date().toISOString()

    // Cotización aún sin precio: solo se guarda la lista.
    const sinPrecio = cotPrev.pendiente_precio === true
    const aplicado = sinPrecio ? null : aplicarAdicionales(cotPrev, nuevas)
    const cotizacionData: CotizacionReparacion = aplicado
      ? {
          ...aplicado.cotizacion,
          valor_anterior: typeof cotPrev.total === 'number' ? cotPrev.total : 0,
          valor_actualizado_at: now,
          valor_actualizado_motivo: `Servicios adicionales: ${resumen}`.slice(0, 500),
        }
      : { ...cotPrev, adicionales: nuevas }
    const reabre = !!aplicado && aplicado.deltaTotalCliente !== 0
    const estadoNuevo = reabre ? 'cotizacion_enviada' : estadoPrevio
    const pagoTecnico = Math.max(0, Number(sol.pago_tecnico ?? 0) + (aplicado?.deltaPagoTecnico ?? 0))

    const { data: updated, error: updErr } = await supabase
      .from('solicitudes_servicio')
      .update({ cotizacion: cotizacionData, estado: estadoNuevo, pago_tecnico: pagoTecnico })
      .eq('id', id)
      .eq('estado', estadoPrevio)
      .select('id')
      .maybeSingle()
    if (updErr) {
      console.error('[servicios-adicionales] update falló:', updErr)
      return NextResponse.json({ error: updErr.message }, { status: 500 })
    }
    if (!updated) {
      return NextResponse.json({ error: 'El estado cambió mientras tanto. Recarga la página e inténtalo de nuevo.' }, { status: 409 })
    }

    // Auditoría (best-effort).
    try {
      const cambiaEstado = estadoNuevo !== estadoPrevio
      const { error: auditErr } = await supabase.from('solicitud_eventos').insert({
        solicitud_id: id,
        tipo: cambiaEstado ? 'cambio_estado_admin' : 'nota_admin',
        estado_previo: estadoPrevio,
        estado_nuevo: estadoNuevo,
        actor: adminEmail,
        motivo: `Servicios adicionales: ${resumen}`.slice(0, 500),
        payload: {
          origen: 'servicios_adicionales',
          agregadas: agregadas.map(a => ({ id: a.id, descripcion: a.descripcion, total_cliente: a.total_cliente, costo_tecnico: a.costo_tecnico })),
          quitadas: quitadas.map(a => ({ id: a.id, descripcion: a.descripcion, total_cliente: a.total_cliente, costo_tecnico: a.costo_tecnico })),
          total_anterior: cotPrev.total ?? 0,
          total_nuevo: cotizacionData.total ?? 0,
        },
      })
      if (auditErr) console.error('[servicios-adicionales] audit falló:', auditErr)
    } catch (err) {
      console.error('[servicios-adicionales] audit threw:', err)
    }

    let whatsappEnviado: boolean | null = null
    let whatsappError: string | undefined
    if (reabre) {
      if (estadoPrevio !== 'cotizacion_enviada') {
        await notificarCambioEstado(id, estadoPrevio, 'cotizacion_enviada', { registrarEvento: false })
      }
      const wa = await enviarValorActualizadoCliente(id)
      whatsappEnviado = wa.ok
      if (!wa.ok) {
        whatsappError = wa.error
        console.error('[servicios-adicionales] WhatsApp no salió:', wa.error)
      }
    }

    return NextResponse.json({
      success: true,
      cotizacion: cotizacionData,
      estado: estadoNuevo,
      pago_tecnico: pagoTecnico,
      pendiente_precio: sinPrecio,
      reabre_aprobacion: reabre,
      whatsapp_enviado: whatsappEnviado,
      ...(whatsappError ? { whatsapp_error: whatsappError } : {}),
    })
  } catch (err) {
    console.error('Error en /api/admin/servicios-adicionales:', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Error interno' }, { status: 500 })
  }
}
