import { describe, it, expect } from 'vitest'
import {
  precioTablaAdicional,
  MIN_PRECIO_ADICIONAL,
  construirAdicional,
  construirAdicionales,
  aplicarAdicionales,
  leerAdicionales,
  totalesAdicionales,
  MAX_ADICIONALES,
} from '@/lib/utils/servicios-adicionales'
import { TARIFAS_MANTENIMIENTO, TARIFA_CAMBIO_FILTRO } from '@/types/solicitud'
import { calcularTarifaParticular, pagoNetoTecnicoTarifaFija } from '@/lib/constants/tarifas/particular'

// Fecha vieja: siempre usa la tabla v1, sin depender de NEXT_PUBLIC_TARIFAS_V2_DESDE.
const ctx = { creadaEn: '2026-01-10T10:00:00-05:00', agregadoPor: 'tecnico', ahora: '2026-12-18T10:00:00Z' }

describe('construirAdicional', () => {
  it('mantenimiento usa el precio de la tabla y el neto de tarifa fija', () => {
    const r = construirAdicional({ tipo: 'mantenimiento', tipo_equipo: 'Nevera' }, { ...ctx, id: 'a1' })
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const precio = TARIFAS_MANTENIMIENTO['Nevera']
    expect(r.adicional.total_cliente).toBe(precio)
    expect(r.adicional.costo_tecnico).toBe(pagoNetoTecnicoTarifaFija(precio))
    expect(r.adicional.base_venta + r.adicional.iva_venta).toBe(precio)
    expect(r.adicional.descripcion).toBe('Mantenimiento de nevera')
    expect(r.adicional.id).toBe('a1')
  })

  it('cambio de filtro usa su tarifa fija', () => {
    const r = construirAdicional({ tipo: 'cambio_filtro', tipo_equipo: 'Nevecón' }, ctx)
    expect(r.ok && r.adicional.total_cliente).toBe(TARIFA_CAMBIO_FILTRO)
  })

  it('otro: el cliente paga con la fórmula de cotización y el técnico recibe íntegro', () => {
    const r = construirAdicional({ tipo: 'otro', descripcion: ' Cambio de manguera ', costo_tecnico: 50000 }, ctx)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const t = calcularTarifaParticular({ costoTecnico: 50000 })
    expect(r.adicional.costo_tecnico).toBe(50000)
    expect(r.adicional.total_cliente).toBe(t.totalCliente)
    expect(r.adicional.descripcion).toBe('Cambio de manguera')
  })

  it('ignora montos que mande el navegador', () => {
    const r = construirAdicional({ tipo: 'mantenimiento', tipo_equipo: 'Estufa', total_cliente: 1, costo_tecnico: 999999 }, ctx)
    expect(r.ok && r.adicional.total_cliente).toBe(TARIFAS_MANTENIMIENTO['Estufa'])
  })

  it('rechaza entradas incompletas', () => {
    expect(construirAdicional({ tipo: 'mantenimiento' }, ctx).ok).toBe(false)
    expect(construirAdicional({ tipo: 'mantenimiento', tipo_equipo: 'Televisor' }, ctx).ok).toBe(false)
    expect(construirAdicional({ tipo: 'otro', descripcion: 'x', costo_tecnico: 50000 }, ctx).ok).toBe(false)
    expect(construirAdicional({ tipo: 'otro', descripcion: 'Algo', costo_tecnico: 0 }, ctx).ok).toBe(false)
    expect(construirAdicional({ tipo: 'regalo' }, ctx).ok).toBe(false)
    expect(construirAdicional(null, ctx).ok).toBe(false)
  })
})

describe('construirAdicionales', () => {
  it('lista vacía o ausente es válida', () => {
    expect(construirAdicionales(undefined, ctx)).toEqual({ ok: true, adicionales: [] })
    expect(construirAdicionales([], ctx)).toEqual({ ok: true, adicionales: [] })
  })
  it('respeta el tope de líneas', () => {
    const muchas = Array.from({ length: MAX_ADICIONALES + 1 }, () => ({ tipo: 'mantenimiento', tipo_equipo: 'Nevera' }))
    expect(construirAdicionales(muchas, ctx).ok).toBe(false)
  })
  it('falla completa si una línea es inválida', () => {
    expect(construirAdicionales([{ tipo: 'mantenimiento', tipo_equipo: 'Nevera' }, { tipo: 'otro' }], ctx).ok).toBe(false)
  })
})

describe('aplicarAdicionales', () => {
  const linea = (tipoEquipo: string) => {
    const r = construirAdicional({ tipo: 'mantenimiento', tipo_equipo: tipoEquipo }, ctx)
    if (!r.ok) throw new Error(r.error)
    return r.adicional
  }
  const base = { total: 300000, costo_tecnico: 150000, base_venta: 252101, iva_venta: 47899, margen_baird: 19500, comision_pasarela: 2800 }

  it('suma las líneas a total y agregados, y entrega el delta del técnico', () => {
    const a = linea('Nevera')
    const r = aplicarAdicionales(base, [a])
    expect(r.cotizacion.total).toBe(300000 + a.total_cliente)
    expect(r.cotizacion.costo_tecnico).toBe(150000 + a.costo_tecnico)
    expect(r.cotizacion.base_venta).toBe(252101 + a.base_venta)
    expect(r.cotizacion.base_venta! + r.cotizacion.iva_venta!).toBe(r.cotizacion.total)
    expect(r.deltaPagoTecnico).toBe(a.costo_tecnico)
    expect(r.deltaTotalCliente).toBe(a.total_cliente)
  })

  it('reemplazar líneas no duplica: quita las viejas y pone las nuevas', () => {
    const a = linea('Nevera')
    const b = linea('Estufa')
    const con = aplicarAdicionales(base, [a]).cotizacion
    const r = aplicarAdicionales(con, [b])
    expect(r.cotizacion.total).toBe(300000 + b.total_cliente)
    expect(r.deltaPagoTecnico).toBe(b.costo_tecnico - a.costo_tecnico)
  })

  it('quitar todas vuelve exactamente a la cotización original', () => {
    const con = aplicarAdicionales(base, [linea('Nevera'), linea('Lavadora')]).cotizacion
    const r = aplicarAdicionales(con, [])
    expect(r.cotizacion.total).toBe(base.total)
    expect(r.cotizacion.costo_tecnico).toBe(base.costo_tecnico)
    expect(r.cotizacion.margen_baird).toBe(base.margen_baird)
    expect(r.cotizacion.adicionales).toEqual([])
  })

  it('no inventa agregados que la cotización no traía', () => {
    const r = aplicarAdicionales({ total: 100000 }, [linea('Nevera')])
    expect('base_venta' in r.cotizacion).toBe(false)
  })
})

describe('leerAdicionales / totalesAdicionales', () => {
  it('tolera JSONB sin la lista o con basura', () => {
    expect(leerAdicionales(null)).toEqual([])
    expect(leerAdicionales({ adicionales: 'x' })).toEqual([])
    expect(leerAdicionales({ adicionales: [null, { id: 'a' }, { id: 'b', total_cliente: 10 }] })).toHaveLength(1)
    expect(totalesAdicionales([]).totalCliente).toBe(0)
  })
})

describe('precio flexible en líneas de tabla', () => {
  it('sin precio a mano usa la tabla y no guarda precio_tabla', () => {
    const r = construirAdicional({ tipo: 'mantenimiento', tipo_equipo: 'Nevera' }, ctx)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.adicional.total_cliente).toBe(precioTablaAdicional('mantenimiento', 'Nevera', ctx.creadaEn))
    expect(r.adicional.precio_tabla).toBeUndefined()
  })

  it('con precio a mano cobra ese valor, recalcula el pago del técnico y deja la tabla como referencia', () => {
    const r = construirAdicional({ tipo: 'mantenimiento', tipo_equipo: 'Nevera', precio_cliente: 90000 }, ctx)
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.adicional.total_cliente).toBe(90000)
    expect(r.adicional.costo_tecnico).toBe(pagoNetoTecnicoTarifaFija(90000))
    expect(r.adicional.precio_tabla).toBe(precioTablaAdicional('mantenimiento', 'Nevera', ctx.creadaEn))
    expect(r.adicional.base_venta + r.adicional.iva_venta).toBe(90000)
  })

  it('rechaza precios a mano por debajo del piso', () => {
    const r = construirAdicional({ tipo: 'mantenimiento', tipo_equipo: 'Nevera', precio_cliente: MIN_PRECIO_ADICIONAL - 1 }, ctx)
    expect(r.ok).toBe(false)
  })

  it('cambio de filtro aplica a cualquier equipo', () => {
    const r = construirAdicional({ tipo: 'cambio_filtro', tipo_equipo: 'Lavadora' }, ctx)
    expect(r.ok).toBe(true)
  })
})
