import { describe, expect, it } from 'vitest'
import {
  CONTRATO_VERSION,
  ambienteActual,
  autorizarContenido,
  construirCatalogo,
  parsearRango,
  resumirResultados,
  type FilaSolicitud,
} from '@/lib/integraciones/contenido'
import { TARIFA_DIAGNOSTICO, TARIFAS_MANTENIMIENTO, TIPOS_EQUIPO } from '@/types/solicitud'

// Estas pruebas son el CONTRATO con baird-contenido
// (docs/integraciones/CONTENIDO.md). Si una falla porque cambió un nombre de
// campo, no se "arregla" la prueba: se sube CONTRATO_VERSION y se actualiza
// el lector del otro repo.

const CLAVE = 'clave-de-prueba-de-al-menos-24-caracteres'

describe('autorizarContenido', () => {
  it('sin clave configurada (o demasiado corta) queda apagado, no abierto', () => {
    expect(autorizarContenido('Bearer x', undefined)).toBe('sin_configurar')
    expect(autorizarContenido('Bearer corta', 'corta')).toBe('sin_configurar')
    expect(autorizarContenido(null, '   ')).toBe('sin_configurar')
  })

  it('acepta solo el Bearer exacto', () => {
    expect(autorizarContenido(`Bearer ${CLAVE}`, CLAVE)).toBe('ok')
    expect(autorizarContenido(`Bearer ${CLAVE}x`, CLAVE)).toBe('no_autorizado')
    expect(autorizarContenido(`bearer ${CLAVE}`, CLAVE)).toBe('no_autorizado')
    expect(autorizarContenido(CLAVE, CLAVE)).toBe('no_autorizado')
    expect(autorizarContenido(null, CLAVE)).toBe('no_autorizado')
  })
})

describe('ambienteActual', () => {
  it('lee VERCEL_ENV y cae a development', () => {
    expect(ambienteActual({ VERCEL_ENV: 'production' })).toBe('production')
    expect(ambienteActual({ VERCEL_ENV: 'preview' })).toBe('preview')
    expect(ambienteActual({})).toBe('development')
  })
})

describe('construirCatalogo — contrato v1', () => {
  const c = construirCatalogo()

  it('lleva la versión del contrato y la moneda', () => {
    expect(c.contrato).toBe(CONTRATO_VERSION)
    expect(CONTRATO_VERSION).toMatch(/^1\.\d+$/)
    expect(c.moneda).toBe('COP')
    expect(c.iva_incluido).toBe(true)
  })

  it('los precios salen de las constantes que cobra /solicitar', () => {
    expect(c.precios.diagnostico).toBe(TARIFA_DIAGNOSTICO)
    expect(c.precios.anticipo_diagnostico).toBe(TARIFA_DIAGNOSTICO / 2)
    expect(c.precios.mantenimiento).toEqual(TARIFAS_MANTENIMIENTO)
    expect(c.precios.mantenimiento_desde).toBeLessThanOrEqual(c.precios.mantenimiento_hasta)
  })

  it('mantiene los campos que lee contenido', () => {
    expect(Object.keys(c).sort()).toEqual(
      ['cobertura', 'condiciones', 'contrato', 'equipos', 'iva_incluido', 'moneda', 'precios', 'tipos_solicitud', 'urls', 'utm'].sort(),
    )
    expect(Object.keys(c.precios).sort()).toEqual(
      [
        'anticipo_diagnostico',
        'anticipo_porcentaje',
        'cambio_filtro',
        'diagnostico',
        'mantenimiento',
        'mantenimiento_desde',
        'mantenimiento_hasta',
        'recargo_fin_de_semana_o_festivo',
        'reparacion_visita',
      ].sort(),
    )
    expect(c.equipos).toEqual([...TIPOS_EQUIPO])
    expect(c.cobertura).toContain('Bogotá')
    expect(c.condiciones.garantia_sin_costo_marcas).toContain('Mabe')
  })

  it('las URLs son siempre las del dominio oficial', () => {
    expect(c.urls.solicitar).toBe('https://lineablanca.bairdservice.com/solicitar')
    expect(c.urls.registro_tecnicos).toBe('https://lineablanca.bairdservice.com/registro')
    for (const l of c.urls.landings) expect(l.url).toMatch(/^https:\/\/lineablanca\.bairdservice\.com\/servicios\//)
  })

  it('declara utm_campaign como llave de pieza', () => {
    expect(c.utm.llave_de_pieza).toBe('utm_campaign')
    expect(c.utm.parametros_aceptados).toEqual(expect.arrayContaining(['utm_source', 'utm_medium', 'utm_campaign']))
  })
})

describe('resumirResultados — contrato v1', () => {
  const meta = { desde: '2026-12-01', hasta: '2026-12-28', ambiente: 'preview' as const, generadoAt: new Date('2026-12-28T15:00:00Z') }
  const fila = (p: Partial<FilaSolicitud> & { utm?: Record<string, string> | null }): FilaSolicitud => ({
    created_at: p.created_at ?? '2026-12-10T15:00:00.000Z',
    estado: p.estado ?? 'notificada',
    es_garantia: p.es_garantia ?? false,
    tecnico_asignado_id: p.tecnico_asignado_id ?? null,
    origen: p.utm === null ? null : { ultima: { ts: '2026-12-10T14:00:00.000Z', landing: '/solicitar', ...(p.utm ?? {}) } },
  })
  const IG = { utm_source: 'instagram', utm_medium: 'reel', utm_campaign: 'W50-V01' }

  it('agrupa por pieza y cuenta el embudo', () => {
    const r = resumirResultados(
      [
        fila({ utm: IG, created_at: '2026-12-09T10:00:00.000Z', estado: 'completada', tecnico_asignado_id: 't1' }),
        fila({ utm: IG, created_at: '2026-12-11T10:00:00.000Z', estado: 'cancelada' }),
        fila({ utm: IG, created_at: '2026-12-10T10:00:00.000Z', estado: 'asignada', tecnico_asignado_id: 't2', es_garantia: true }),
        fila({ utm: { ...IG, utm_source: 'Facebook', utm_medium: 'Video' } }),
        fila({ utm: {} }),
        fila({ utm: { referrer: 'www.google.com' } as Record<string, string> }),
      ],
      meta,
    )

    expect(r.contrato).toBe(CONTRATO_VERSION)
    expect(r.ambiente).toBe('preview')
    expect(r.atribucion).toBe('ultimo_toque_no_directo')
    expect(r.rango).toEqual({ desde: '2026-12-01', hasta: '2026-12-28' })
    expect(r.totales).toEqual({ solicitudes: 6, con_campana: 4, sin_campana: 2 })

    expect(r.campanas).toHaveLength(2)
    expect(r.campanas[0]).toEqual({
      utm_campaign: 'W50-V01',
      utm_source: 'instagram',
      utm_medium: 'reel',
      canal: 'social',
      solicitudes: 3,
      particulares: 2,
      garantias: 1,
      con_tecnico: 2,
      completadas: 1,
      perdidas: 1,
      en_curso: 1,
      primera_solicitud: '2026-12-09T10:00:00.000Z',
      ultima_solicitud: '2026-12-11T10:00:00.000Z',
    })
    // Fuente y medio se normalizan a minúsculas.
    expect(r.campanas[1]).toMatchObject({ utm_source: 'facebook', utm_medium: 'video', solicitudes: 1 })
    expect(r.sin_campana).toEqual({ directo: 1, organico_buscador: 1 })
  })

  it('no expone nada que identifique a una solicitud o a un cliente', () => {
    const r = resumirResultados([fila({ utm: IG, tecnico_asignado_id: 'id-secreto' })], meta)
    const texto = JSON.stringify(r)
    expect(texto).not.toContain('id-secreto')
    expect(Object.keys(r.campanas[0])).not.toEqual(expect.arrayContaining(['id', 'cliente_nombre', 'cliente_telefono', 'direccion']))
  })

  it('sin filas devuelve la misma forma, vacía', () => {
    const r = resumirResultados([], meta)
    expect(r.totales).toEqual({ solicitudes: 0, con_campana: 0, sin_campana: 0 })
    expect(r.campanas).toEqual([])
    expect(r.sin_campana).toEqual({})
  })
})

describe('parsearRango', () => {
  const ahora = new Date('2026-12-28T15:00:00Z') // 10:00 en Bogotá

  it('por defecto: los últimos 90 días hasta hoy (Bogotá)', () => {
    const r = parsearRango(null, null, ahora)
    expect(r).toMatchObject({ ok: true, desde: '2026-09-30', hasta: '2026-12-28' })
  })

  it('los días son de Bogotá: incluye el día "hasta" completo', () => {
    const r = parsearRango('2026-12-01', '2026-12-28', ahora)
    expect(r).toEqual({
      ok: true,
      desde: '2026-12-01',
      hasta: '2026-12-28',
      desdeIso: '2026-12-01T05:00:00.000Z',
      hastaIso: '2026-12-29T05:00:00.000Z',
    })
  })

  it('usa el día de Bogotá cuando en UTC ya es mañana', () => {
    expect(parsearRango(null, null, new Date('2026-12-29T02:00:00Z'))).toMatchObject({ hasta: '2026-12-28' })
  })

  it('rechaza formatos, orden y rangos inválidos', () => {
    expect(parsearRango('28/12/2026', null, ahora).ok).toBe(false)
    expect(parsearRango('2026-13-40', '2026-12-28', ahora).ok).toBe(false)
    expect(parsearRango('2026-12-28', '2026-12-01', ahora).ok).toBe(false)
    expect(parsearRango('2025-01-01', '2026-12-28', ahora).ok).toBe(false)
  })
})
