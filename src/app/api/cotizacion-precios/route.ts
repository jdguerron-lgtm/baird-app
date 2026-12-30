import { NextRequest, NextResponse } from 'next/server'
import { supabaseAdmin as supabase } from '@/lib/supabase-admin'
import { verificarAdmin } from '@/lib/auth/admin'
import {
  enviarCotizacionCliente,
  enviarVerificacionPasoCliente,
  notificarCambioEstado,
} from '@/lib/services/whatsapp.service'
import type { CotizacionReparacion, ProductoNecesario, TipoEquipo, TipoSolicitud } from '@/types/solicitud'
import { calcularPagoTecnico } from '@/types/solicitud'
import { calcularTarifaParticular } from '@/lib/constants/tarifas/particular'
import { aplicarAdicionales, leerAdicionales } from '@/lib/utils/servicios-adicionales'

export const maxDuration = 30

/**
 * POST /api/cotizacion-precios
 *
 * Admin de Baird fija precio (mano_obra + precio_unitario por producto) y
 * tiempo de entrega para una solicitud en estado 'pendiente_pricing'.
 *
 * Tras esto se transiciona la solicitud:
 *  - Particular  → cotizacion_enviada + envío de cotizacion_cliente_v2
 *  - Garantía    → aprobacion_paso_pendiente + envío de verificar_siguiente_paso_v2
 *
 * Body: {
 *   solicitudId: string,
 *   manoObra?: number,                      // requerido en particular
 *   tiempoEntrega: string,                  // requerido siempre
 *   productosPrecios: Array<{ sku: string, precio_unitario: number }>
 * }
 */
export async function POST(req: NextRequest) {
  try {
    const isAdmin = await verificarAdmin(req)
    if (!isAdmin) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })

    const body = await req.json().catch(() => null)
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ error: 'Body inválido' }, { status: 400 })
    }

    const solicitudId = typeof body.solicitudId === 'string' ? body.solicitudId : ''
    const tiempoEntrega = typeof body.tiempoEntrega === 'string' ? body.tiempoEntrega.trim() : ''
    const manoObraRaw = Number(body.manoObra)
    const productosPreciosArr = Array.isArray(body.productosPrecios) ? body.productosPrecios : []

    if (!solicitudId) {
      return NextResponse.json({ error: 'solicitudId requerido' }, { status: 400 })
    }
    if (!tiempoEntrega) {
      return NextResponse.json({ error: 'tiempoEntrega requerido' }, { status: 400 })
    }

    const preciosPorSku = new Map<string, number>()
    for (const item of productosPreciosArr) {
      if (!item || typeof item !== 'object') continue
      const sku = typeof item.sku === 'string' ? item.sku.trim().toUpperCase() : ''
      const precio = Number(item.precio_unitario)
      if (sku && Number.isFinite(precio) && precio >= 0) {
        preciosPorSku.set(sku, precio)
      }
    }

    const { data: sol, error: solErr } = await supabase
      .from('solicitudes_servicio')
      .select('id, estado, es_garantia, tipo_equipo, tipo_solicitud, cotizacion, siguiente_paso, recargo_weekend_aplicado')
      .eq('id', solicitudId)
      .single()

    if (solErr || !sol) {
      return NextResponse.json({ error: 'Solicitud no encontrada' }, { status: 404 })
    }
    if (sol.estado !== 'pendiente_pricing') {
      return NextResponse.json(
        { error: `La solicitud está en estado "${sol.estado}", no se puede fijar precios.` },
        { status: 409 },
      )
    }

    // ─── PARTICULAR ───
    if (!sol.es_garantia) {
      const manoObra = Number.isFinite(manoObraRaw) && manoObraRaw >= 0 ? Math.round(manoObraRaw) : 0
      if (manoObra <= 0) {
        return NextResponse.json({ error: 'manoObra requerida (> 0) para servicio particular' }, { status: 400 })
      }

      const cotPrev = (sol.cotizacion ?? {}) as Partial<CotizacionReparacion>
      const necesariosPrev: ProductoNecesario[] = cotPrev.productos_necesarios ?? []

      const necesariosConPrecio: ProductoNecesario[] = necesariosPrev.map(p => {
        const precio = preciosPorSku.get(p.sku.toUpperCase()) ?? 0
        const subtotal = Math.round(precio * Math.max(1, p.cantidad || 1))
        return { ...p, precio_unitario: precio, subtotal }
      })
      const repuestosTotal = necesariosConPrecio.reduce((acc, p) => acc + (p.subtotal ?? 0), 0)

      // FÓRMULA 2026-07-05: el total al cliente incluye utilidad Baird + IVA.
      //   costoTecnico = manoObra (admin) + sum(subtotales repuestos)
      //   totalCliente = costoTecnico × 1.13 (utilidad Baird) × 1.19 (IVA)
      // El IVA se aplica sobre la venta completa (costo + utilidad) para que
      // la factura DIAN cuadre. Ver src/lib/constants/tarifas/particular.ts.
      // Recargo finde/festivo (2026-07-21): persistido al confirmar horario —
      // la cotización lo incorpora (cliente paga recargo + IVA; técnico 90%).
      const recargoBruto = sol.recargo_weekend_aplicado ?? 0
      const costoTecnico = manoObra + repuestosTotal
      const tarifa = calcularTarifaParticular({ costoTecnico, recargoBruto })

      // Diagnóstico DISCRIMINADO (2026-08-25): la visita se SUMA al total —
      // mismo criterio que /api/diagnostico rama "reparar". Se reusa el valor
      // ya persistido si el diagnóstico lo dejó; si no, catálogo.
      const diagnosticoCliente = typeof cotPrev.diagnostico_cliente === 'number' && cotPrev.diagnostico_cliente > 0
        ? cotPrev.diagnostico_cliente
        : calcularPagoTecnico(sol.tipo_equipo as TipoEquipo, sol.tipo_solicitud as TipoSolicitud, false)

      const cotizacionSinAdicionales: CotizacionReparacion = {
        ...(cotPrev as CotizacionReparacion),
        productos_necesarios: necesariosConPrecio,
        productos_recomendados: cotPrev.productos_recomendados ?? [],
        diagnostico_tecnico: cotPrev.diagnostico_tecnico ?? '',
        token: cotPrev.token ?? crypto.randomUUID(),
        cotizado_at: cotPrev.cotizado_at ?? new Date().toISOString(),
        // Compat con la página /cotizacion/{token}: total = totalCliente.
        // mano_obra/repuestos quedan en 0 para que se renderice solo el total
        // (igual que el flujo sin admin gate, ver fix de 2026-05-12).
        mano_obra: 0,
        repuestos: 0,
        // Desglose al cliente (2026-08-25): total = diagnóstico + servicio.
        diagnostico_cliente: diagnosticoCliente,
        servicio_cliente: tarifa.totalCliente,
        total: tarifa.totalCliente + diagnosticoCliente,
        // Datos auditables internos (no se muestran al cliente)
        costo_tecnico: costoTecnico,
        mano_obra_admin: manoObra,
        repuestos_total_admin: repuestosTotal,
        base_venta: tarifa.baseVenta,
        iva_venta: tarifa.ivaCliente,
        margen_baird: tarifa.margenBaird,
        // Mitad de la comisión Wompi trasladada al cliente (2026-08-19).
        comision_pasarela: tarifa.comisionPasarela,
        recargo_weekend: recargoBruto,
        tiempo_entrega: tiempoEntrega,
        pendiente_precio: false,
        pricing_set_at: new Date().toISOString(),
      } as CotizacionReparacion

      // Servicios adicionales (2026-12-18) que el técnico dejó en el
      // diagnóstico: se suman ahora que la cotización ya tiene precio.
      const conAdicionales = aplicarAdicionales(
        { ...cotizacionSinAdicionales, adicionales: [] },
        leerAdicionales(cotPrev),
      )
      const cotizacionData: CotizacionReparacion = conAdicionales.cotizacion

      const { error: updErr } = await supabase
        .from('solicitudes_servicio')
        .update({
          cotizacion: cotizacionData,
          estado: 'cotizacion_enviada',
          // Neto al técnico: su costo íntegro + 90% del recargo finde/festivo.
          pago_tecnico: tarifa.pagoTecnicoTotal + conAdicionales.deltaPagoTecnico,
        })
        .eq('id', sol.id)
        .eq('estado', 'pendiente_pricing')
      if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 })

      await notificarCambioEstado(sol.id, 'pendiente_pricing', 'cotizacion_enviada')

      // Sincronizar costos en repuestos_pendientes (best-effort)
      for (const p of necesariosConPrecio) {
        await supabase
          .from('repuestos_pendientes')
          .update({ costo: p.precio_unitario ?? 0, tiempo_estimado: tiempoEntrega })
          .eq('solicitud_id', sol.id)
          .eq('sku', p.sku)
          .eq('estado', 'pendiente')
      }

      const waResult = await enviarCotizacionCliente(sol.id)
      if (!waResult.ok) console.error('[cotizacion-precios] Error enviando cotización:', waResult.error)

      return NextResponse.json({
        success: true,
        flow: 'particular',
        costo_tecnico: costoTecnico,
        repuestos_total: repuestosTotal,
        total_cliente: cotizacionData.total,
        whatsapp_enviado: waResult.ok,
      })
    }

    // ─── GARANTÍA ───
    // En garantía solo necesitamos fijar tiempo_entrega (precio lo cubre la marca).
    // Actualizamos repuestos_pendientes y mandamos verificación al cliente.
    const { error: updErr } = await supabase
      .from('solicitudes_servicio')
      .update({ estado: 'aprobacion_paso_pendiente' })
      .eq('id', sol.id)
      .eq('estado', 'pendiente_pricing')
    if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 })

    await notificarCambioEstado(sol.id, 'pendiente_pricing', 'aprobacion_paso_pendiente')

    await supabase
      .from('repuestos_pendientes')
      .update({ tiempo_estimado: tiempoEntrega })
      .eq('solicitud_id', sol.id)
      .eq('estado', 'pendiente')

    const waResult = await enviarVerificacionPasoCliente(sol.id)
    if (!waResult.ok) console.error('[cotizacion-precios] Error enviando verificación:', waResult.error)

    return NextResponse.json({
      success: true,
      flow: 'garantia',
      whatsapp_enviado: waResult.ok,
    })
  } catch (err) {
    console.error('Error en /api/cotizacion-precios:', err)
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Error interno' },
      { status: 500 },
    )
  }
}
