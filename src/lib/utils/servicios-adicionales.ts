/**
 * Servicios adicionales en el mismo caso (2026-12-18).
 *
 * El cliente suele pedir más cosas durante la visita ("ya que está aquí,
 * hágale mantenimiento a la nevera"). En vez de abrir otro caso, cada pedido
 * se agrega como una LÍNEA dentro de `cotizacion.adicionales` y se suma a los
 * dos números de los que sale todo lo demás:
 *
 *   - `cotizacion.total`  → anticipo / abono / saldo (totalClienteParaCobro)
 *   - `pago_tecnico`      → liquidación del técnico
 *
 * Por eso NO se toca el módulo de pagos ni hace falta migración.
 *
 * ÚNICA regla de precio de una línea (la usan el formulario del técnico, la
 * ficha admin y el servidor; el servidor SIEMPRE recalcula, nunca confía en
 * montos que lleguen del navegador):
 *
 *   - mantenimiento / cambio_filtro → precio de la tabla vigente para la
 *     fecha de creación del caso; técnico = neto de tarifa fija (÷1.3447 × 0.8).
 *     FLEXIBLE (decisión del dueño 2026-12-18): quien agrega puede cambiar el
 *     precio al cliente (`precio_cliente`, p. ej. rebaja por ser la misma
 *     visita) y aplica a cualquier equipo; el pago del técnico sale del
 *     precio que quede. Se guarda `precio_tabla` para saber cuánto se movió.
 *   - otro → el técnico (o el admin) dice cuánto quiere ganar el técnico y el
 *     cliente paga con la fórmula de cotización (`calcularTarifaParticular`).
 *
 * El recargo finde/festivo no se repite: aplica una vez por caso y ya va en
 * el servicio principal. Solo particular: en garantía paga la marca.
 */

import { IVA_TARIFA, TIPOS_EQUIPO, calcularPagoTecnico, type TipoEquipo } from '@/types/solicitud'
import { calcularTarifaParticular, pagoNetoTecnicoTarifaFija } from '@/lib/constants/tarifas/particular'

export const TIPOS_ADICIONAL = ['mantenimiento', 'cambio_filtro', 'otro'] as const
export type TipoAdicional = typeof TIPOS_ADICIONAL[number]

/** Tope de líneas por caso (evita cotizaciones inmanejables y abuso del endpoint). */
export const MAX_ADICIONALES = 8
/** Piso del precio al cliente de una línea de tabla cuando se cambia a mano (COP). */
export const MIN_PRECIO_ADICIONAL = 10_000
/** Tope de lo que el técnico puede pedir ganar en una línea "otro" (COP). */
export const MAX_COSTO_ADICIONAL = 20_000_000

export interface ServicioAdicional {
  id: string
  tipo: TipoAdicional
  /** Equipo al que se le hace el servicio (obligatorio en los de tabla). */
  tipo_equipo?: string
  /** Texto que ve el cliente en la cotización. */
  descripcion: string
  /** Lo que recibe el técnico por esta línea. */
  costo_tecnico: number
  /** Lo que paga el cliente por esta línea (IVA incluido). */
  total_cliente: number
  /** Precio de la tabla cuando el precio se cambió a mano (auditoría). */
  precio_tabla?: number
  // Auditoría interna (misma forma que los agregados de la cotización):
  base_venta: number
  iva_venta: number
  margen_baird: number
  comision_pasarela: number
  /** 'tecnico' o el correo del admin que la agregó. */
  agregado_por: string
  agregado_at: string
}

/** Lo que llega del formulario: sin montos calculados. */
export interface EntradaAdicional {
  tipo: TipoAdicional
  tipo_equipo?: string
  descripcion?: string
  /** Solo `otro`: cuánto quiere ganar el técnico (COP). */
  costo_tecnico?: number
  /** Solo los de tabla: precio al cliente puesto a mano (COP, IVA incluido). */
  precio_cliente?: number
}

export interface ContextoAdicional {
  /** `created_at` del caso: elige la versión de la tabla de precios. */
  creadaEn: string | Date | null | undefined
  agregadoPor: string
  ahora?: string
  id?: string
}

export type ResultadoAdicional =
  | { ok: true; adicional: ServicioAdicional }
  | { ok: false; error: string }

function nuevoId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return c?.randomUUID ? c.randomUUID() : `ad-${Date.now()}-${Math.round(Math.random() * 1e9)}`
}

function esTipoEquipo(v: unknown): v is TipoEquipo {
  return typeof v === 'string' && (TIPOS_EQUIPO as readonly string[]).includes(v)
}

/** Etiqueta por defecto de una línea (lo que ve el cliente). */
export function descripcionAdicional(tipo: TipoAdicional, tipoEquipo?: string | null, texto?: string | null): string {
  if (tipo === 'mantenimiento') return `Mantenimiento de ${(tipoEquipo ?? 'equipo').toLowerCase()}`
  if (tipo === 'cambio_filtro') return `Cambio de filtro${tipoEquipo ? ` de ${tipoEquipo.toLowerCase()}` : ''}`
  return (texto ?? '').trim()
}

/** Precio de la tabla de una línea (0 si la tabla no tiene ese equipo). */
export function precioTablaAdicional(
  tipo: TipoAdicional,
  tipoEquipo: string | null | undefined,
  // Hoy la tabla tiene una sola versión; al entrar la vigencia de tarifas se le pasa a calcularPagoTecnico.
  _creadaEn?: ContextoAdicional['creadaEn'],
): number {
  if (tipo === 'otro') return 0
  if (tipo === 'mantenimiento' && !esTipoEquipo(tipoEquipo)) return 0
  const equipo = (esTipoEquipo(tipoEquipo) ? tipoEquipo : TIPOS_EQUIPO[0]) as TipoEquipo
  const v = calcularPagoTecnico(equipo, tipo === 'mantenimiento' ? 'Mantenimiento' : 'Cambio de filtro', false)
  return Number.isFinite(v) && v > 0 ? v : 0
}

/**
 * Valida una entrada y calcula su línea completa. Punto ÚNICO de precio.
 */
export function construirAdicional(entrada: unknown, ctx: ContextoAdicional): ResultadoAdicional {
  if (!entrada || typeof entrada !== 'object') return { ok: false, error: 'Servicio adicional inválido' }
  const e = entrada as Record<string, unknown>
  const tipo = e.tipo
  if (typeof tipo !== 'string' || !(TIPOS_ADICIONAL as readonly string[]).includes(tipo)) {
    return { ok: false, error: 'Tipo de servicio adicional inválido' }
  }
  const comun = {
    id: typeof e.id === 'string' && e.id ? e.id.slice(0, 64) : (ctx.id ?? nuevoId()),
    agregado_por: ctx.agregadoPor,
    agregado_at: ctx.ahora ?? new Date().toISOString(),
  }

  if (tipo === 'mantenimiento' || tipo === 'cambio_filtro') {
    if (!esTipoEquipo(e.tipo_equipo)) {
      return { ok: false, error: 'Elige el equipo del servicio adicional' }
    }
    const tabla = precioTablaAdicional(tipo, e.tipo_equipo, ctx.creadaEn)
    const manual = e.precio_cliente == null || e.precio_cliente === '' ? null : Math.round(Number(e.precio_cliente))
    if (manual !== null && (!Number.isFinite(manual) || manual < MIN_PRECIO_ADICIONAL)) {
      return { ok: false, error: `El precio al cliente debe ser de al menos $${MIN_PRECIO_ADICIONAL.toLocaleString('es-CO')}` }
    }
    if (manual !== null && manual > MAX_COSTO_ADICIONAL) {
      return { ok: false, error: 'El valor del servicio adicional es demasiado alto' }
    }
    const total = manual ?? tabla
    if (total <= 0) {
      return { ok: false, error: `No hay precio en la tabla para ${e.tipo_equipo}: escribe el precio al cliente` }
    }
    const costo = pagoNetoTecnicoTarifaFija(total)
    const base = Math.round(total / (1 + IVA_TARIFA))
    return {
      ok: true,
      adicional: {
        ...comun,
        tipo,
        tipo_equipo: e.tipo_equipo,
        descripcion: descripcionAdicional(tipo, e.tipo_equipo),
        costo_tecnico: costo,
        total_cliente: total,
        ...(tabla > 0 && total !== tabla ? { precio_tabla: tabla } : {}),
        base_venta: base,
        iva_venta: total - base,
        // En precios de tabla Baird absorbe la comisión de la pasarela.
        margen_baird: Math.max(0, base - costo),
        comision_pasarela: 0,
      },
    }
  }

  const descripcion = typeof e.descripcion === 'string' ? e.descripcion.trim().slice(0, 140) : ''
  if (descripcion.length < 3) return { ok: false, error: 'Describe el servicio adicional' }
  const costo = Math.round(Number(e.costo_tecnico))
  if (!Number.isFinite(costo) || costo < 1000) {
    return { ok: false, error: 'Indica el valor del servicio adicional (mínimo $1.000)' }
  }
  if (costo > MAX_COSTO_ADICIONAL) return { ok: false, error: 'El valor del servicio adicional es demasiado alto' }
  const t = calcularTarifaParticular({ costoTecnico: costo })
  return {
    ok: true,
    adicional: {
      ...comun,
      tipo: 'otro',
      ...(esTipoEquipo(e.tipo_equipo) ? { tipo_equipo: e.tipo_equipo } : {}),
      descripcion,
      costo_tecnico: costo,
      total_cliente: t.totalCliente,
      base_venta: t.baseVenta,
      iva_venta: t.ivaCliente,
      margen_baird: t.margenBaird,
      comision_pasarela: t.comisionPasarela,
    },
  }
}

/** Valida y calcula una lista completa (falla con el primer error). */
export function construirAdicionales(
  entradas: unknown,
  ctx: Omit<ContextoAdicional, 'id'>,
): { ok: true; adicionales: ServicioAdicional[] } | { ok: false; error: string } {
  if (entradas == null) return { ok: true, adicionales: [] }
  if (!Array.isArray(entradas)) return { ok: false, error: 'Lista de servicios adicionales inválida' }
  if (entradas.length > MAX_ADICIONALES) {
    return { ok: false, error: `Máximo ${MAX_ADICIONALES} servicios adicionales por caso` }
  }
  const out: ServicioAdicional[] = []
  for (const e of entradas) {
    const r = construirAdicional(e, ctx)
    if (!r.ok) return r
    out.push(r.adicional)
  }
  return { ok: true, adicionales: out }
}

const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? v : 0)

/** Lee `cotizacion.adicionales` tolerando basura en el JSONB. */
export function leerAdicionales(cotizacion: unknown): ServicioAdicional[] {
  const lista = (cotizacion as { adicionales?: unknown } | null | undefined)?.adicionales
  if (!Array.isArray(lista)) return []
  return lista.filter(
    (a): a is ServicioAdicional =>
      !!a && typeof a === 'object' && typeof (a as ServicioAdicional).id === 'string' &&
      n((a as ServicioAdicional).total_cliente) > 0,
  )
}

export interface TotalesAdicionales {
  totalCliente: number
  costoTecnico: number
  baseVenta: number
  ivaVenta: number
  margenBaird: number
  comisionPasarela: number
}

export function totalesAdicionales(lineas: readonly ServicioAdicional[]): TotalesAdicionales {
  const t: TotalesAdicionales = { totalCliente: 0, costoTecnico: 0, baseVenta: 0, ivaVenta: 0, margenBaird: 0, comisionPasarela: 0 }
  for (const a of lineas) {
    t.totalCliente += n(a.total_cliente)
    t.costoTecnico += n(a.costo_tecnico)
    t.baseVenta += n(a.base_venta)
    t.ivaVenta += n(a.iva_venta)
    t.margenBaird += n(a.margen_baird)
    t.comisionPasarela += n(a.comision_pasarela)
  }
  return t
}

type CotizacionConAgregados = {
  total?: unknown
  costo_tecnico?: unknown
  base_venta?: unknown
  iva_venta?: unknown
  margen_baird?: unknown
  comision_pasarela?: unknown
  adicionales?: unknown
}

/**
 * Reemplaza las líneas adicionales de una cotización YA valorizada y deja los
 * agregados cuadrados: quita lo que sumaban las líneas viejas y suma las
 * nuevas. `deltaPagoTecnico` es lo que hay que sumarle a `pago_tecnico`.
 *
 * No usar con cotizaciones `pendiente_precio` (total aún en 0): ahí solo se
 * guarda la lista y /api/cotizacion-precios la suma al fijar los precios.
 */
export function aplicarAdicionales<T extends CotizacionConAgregados>(
  cotizacion: T,
  nuevas: readonly ServicioAdicional[],
): { cotizacion: T & { adicionales: ServicioAdicional[]; total: number }; deltaPagoTecnico: number; deltaTotalCliente: number } {
  const antes = totalesAdicionales(leerAdicionales(cotizacion))
  const ahora = totalesAdicionales(nuevas)
  const ajustar = (actual: unknown, quita: number, pone: number): number | undefined =>
    typeof actual === 'number' && Number.isFinite(actual) ? Math.max(0, actual - quita + pone) : undefined
  const opcional = (clave: 'costo_tecnico' | 'base_venta' | 'iva_venta' | 'margen_baird' | 'comision_pasarela', quita: number, pone: number) => {
    const v = ajustar(cotizacion[clave], quita, pone)
    return v === undefined ? {} : { [clave]: v }
  }
  return {
    cotizacion: {
      ...cotizacion,
      ...opcional('costo_tecnico', antes.costoTecnico, ahora.costoTecnico),
      ...opcional('base_venta', antes.baseVenta, ahora.baseVenta),
      ...opcional('iva_venta', antes.ivaVenta, ahora.ivaVenta),
      ...opcional('margen_baird', antes.margenBaird, ahora.margenBaird),
      ...opcional('comision_pasarela', antes.comisionPasarela, ahora.comisionPasarela),
      total: Math.max(0, n(cotizacion.total) - antes.totalCliente + ahora.totalCliente),
      adicionales: [...nuevas],
    },
    deltaPagoTecnico: ahora.costoTecnico - antes.costoTecnico,
    deltaTotalCliente: ahora.totalCliente - antes.totalCliente,
  }
}
