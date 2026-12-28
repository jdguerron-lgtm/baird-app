/**
 * Integración con el proyecto de contenido (`baird-contenido`, 2026-12-28).
 *
 * Ese proyecto produce y publica las piezas de redes que traen tráfico a la
 * app. No tiene servidor: corre en un PC y solo LEE de aquí. La app le expone
 * tres cosas, todas de solo lectura:
 *
 *   GET /api/public/catalogo                       público — precios, equipos,
 *                                                  cobertura y URLs canónicas
 *   GET /api/integraciones/contenido/salud         con clave — chequeo de conexión
 *   GET /api/integraciones/contenido/resultados    con clave — solicitudes por
 *                                                  pieza (utm_campaign), solo conteos
 *
 * El contrato (campos, versión, reglas de UTM) está en
 * docs/integraciones/CONTENIDO.md y tiene copia en el repo de contenido.
 * Cambiar un campo existente = romper el contrato: se sube CONTRATO_VERSION
 * (mayor) y se avisa. Agregar campos es compatible (se sube el menor).
 *
 * Este archivo es puro (sin BD ni red) para poder probar el contrato.
 */

import { timingSafeEqual } from 'node:crypto'
import {
  ANTICIPO_PORCENTAJE,
  CANCELACION_CUTOFF_HORAS,
  TARIFA_CAMBIO_FILTRO,
  TARIFA_DIAGNOSTICO,
  TARIFAS_MANTENIMIENTO,
  TIPOS_EQUIPO,
  TIPOS_SOLICITUD,
  TYC_VERSION,
} from '@/types/solicitud'
import { RECARGO_FIN_DE_SEMANA_PARTICULAR_CLIENTE } from '@/lib/constants/tarifas/particular'
import { COBERTURA_SEO, SERVICIOS_SEO } from '@/lib/constants/servicios-seo'
import { MARCAS_LANDING } from '@/lib/constants/marcas-seo'
import { TIENDA_URL } from '@/lib/constants/tienda'
import { PARAMS_CAMPANA } from '@/lib/analytics/rutas'
import { clasificarCanal, type Canal, type Toque } from '@/lib/analytics/atribucion'

/** Versión del contrato. Mayor = cambio incompatible; menor = campos nuevos. */
export const CONTRATO_VERSION = '1.0'

// Dominio canónico fijo (ver nota en src/app/robots.ts): las URLs que se le
// entregan a contenido son siempre las de producción, también desde staging,
// porque son las que van en las piezas publicadas.
const BASE_URL = 'https://lineablanca.bairdservice.com'

export type Ambiente = 'production' | 'preview' | 'development'

/** Ambiente del deployment (Vercel). Fuera de Vercel = development. */
export function ambienteActual(env: Record<string, string | undefined> = process.env): Ambiente {
  const v = env.VERCEL_ENV
  return v === 'production' || v === 'preview' ? v : 'development'
}

// ─── Autorización ───────────────────────────────────────────────────────────

export type ResultadoAuth = 'ok' | 'sin_configurar' | 'no_autorizado'

/**
 * `Authorization: Bearer <CONTENIDO_API_KEY>`. Sin la variable el endpoint
 * queda apagado (503), nunca abierto: mismo patrón de kill-switch que Wompi.
 * Cada ambiente lleva su propia clave (Production ≠ Preview), así una clave
 * de pruebas nunca lee producción.
 */
export function autorizarContenido(
  authorization: string | null,
  clave: string | undefined = process.env.CONTENIDO_API_KEY,
): ResultadoAuth {
  const esperada = clave?.trim()
  // Menos de 24 caracteres no es una clave: mejor apagado que débil.
  if (!esperada || esperada.length < 24) return 'sin_configurar'
  const recibida = Buffer.from(authorization ?? '')
  const correcta = Buffer.from(`Bearer ${esperada}`)
  if (recibida.length !== correcta.length) return 'no_autorizado'
  return timingSafeEqual(recibida, correcta) ? 'ok' : 'no_autorizado'
}

// ─── Catálogo público ───────────────────────────────────────────────────────

/**
 * Datos públicos que contenido cita en las piezas. Sale de las MISMAS
 * constantes que cobra /solicitar, así una pieza nunca publica un precio
 * distinto al de la app. Nada de aquí es privado: todo está en el sitio.
 */
export function construirCatalogo() {
  return {
    contrato: CONTRATO_VERSION,
    moneda: 'COP',
    iva_incluido: true,
    precios: {
      diagnostico: TARIFA_DIAGNOSTICO,
      // Reparación: el cliente paga la visita de diagnóstico; la reparación la
      // cotiza el técnico después. No hay precio publicado de reparación.
      reparacion_visita: TARIFA_DIAGNOSTICO,
      cambio_filtro: TARIFA_CAMBIO_FILTRO,
      mantenimiento: { ...TARIFAS_MANTENIMIENTO },
      mantenimiento_desde: Math.min(...Object.values(TARIFAS_MANTENIMIENTO)),
      mantenimiento_hasta: Math.max(...Object.values(TARIFAS_MANTENIMIENTO)),
      anticipo_porcentaje: ANTICIPO_PORCENTAJE,
      anticipo_diagnostico: Math.round(TARIFA_DIAGNOSTICO * ANTICIPO_PORCENTAJE),
      recargo_fin_de_semana_o_festivo: RECARGO_FIN_DE_SEMANA_PARTICULAR_CLIENTE,
    },
    condiciones: {
      cancelar_sin_costo_horas_antes: CANCELACION_CUTOFF_HORAS,
      // El anticipo se pide cuando un técnico acepta, no al enviar el formulario.
      anticipo_se_cobra: 'al_asignar_tecnico',
      garantia_sin_costo_marcas: MARCAS_LANDING.filter(m => m.garantia).map(m => m.marca),
      terminos_version: TYC_VERSION,
    },
    equipos: [...TIPOS_EQUIPO],
    tipos_solicitud: [...TIPOS_SOLICITUD],
    cobertura: [...COBERTURA_SEO],
    urls: {
      home: `${BASE_URL}/`,
      solicitar: `${BASE_URL}/solicitar`,
      registro_tecnicos: `${BASE_URL}/registro`,
      servicios: `${BASE_URL}/servicios`,
      tienda: TIENDA_URL,
      landings: [
        ...SERVICIOS_SEO.map(s => ({ tipo: 'equipo', nombre: s.equipo, url: `${BASE_URL}/servicios/${s.slug}` })),
        ...MARCAS_LANDING.map(m => ({ tipo: 'marca', nombre: m.marca, url: `${BASE_URL}/servicios/${m.slug}` })),
      ],
    },
    utm: {
      // Parámetros que la app conserva y guarda con la solicitud. Cualquier
      // otro parámetro en la URL hace que esa visita se mida sin etiquetas.
      parametros_aceptados: [...PARAMS_CAMPANA],
      // Llave que une una pieza con sus solicitudes en /resultados.
      llave_de_pieza: 'utm_campaign',
      largo_maximo: 200,
    },
  }
}

export type Catalogo = ReturnType<typeof construirCatalogo>

// ─── Resultados por pieza ───────────────────────────────────────────────────

/** Lo mínimo que se lee de cada solicitud. Nada de esto identifica al cliente. */
export interface FilaSolicitud {
  created_at: string
  estado: string
  es_garantia: boolean | null
  tecnico_asignado_id: string | null
  origen: { ultima?: Toque | null; canal?: string | null } | null
}

/** Estados terminales en los que el servicio NO se prestó. */
const ESTADOS_PERDIDOS: ReadonlySet<string> = new Set([
  'cancelada',
  'sin_agendar',
  'no_show_cliente',
  'cotizacion_rechazada',
  'reparacion_rechazada',
])

export interface ResultadoCampana {
  utm_campaign: string
  utm_source: string | null
  utm_medium: string | null
  canal: Canal
  solicitudes: number
  particulares: number
  garantias: number
  /** Un técnico aceptó (lead que sí se pudo atender). */
  con_tecnico: number
  /** Estado `completada`: servicio prestado y confirmado por el cliente. */
  completadas: number
  /** Terminó sin servicio (cancelada, sin agendar, no-show, rechazos). */
  perdidas: number
  /** Ni completada ni perdida todavía. */
  en_curso: number
  primera_solicitud: string
  ultima_solicitud: string
}

export interface Resultados {
  contrato: string
  ambiente: Ambiente
  generado_at: string
  rango: { desde: string; hasta: string }
  atribucion: 'ultimo_toque_no_directo'
  totales: { solicitudes: number; con_campana: number; sin_campana: number }
  campanas: ResultadoCampana[]
  /** Solicitudes sin utm_campaign, por canal clasificado (directo, orgánico…). */
  sin_campana: Partial<Record<Canal, number>>
}

/**
 * Agrupa las solicitudes por pieza. Se acredita al ÚLTIMO toque no directo
 * (`origen.ultima`), el mismo modelo de GA4 y Ads. Solo conteos: ni nombres,
 * ni teléfonos, ni direcciones, ni valores por solicitud.
 */
export function resumirResultados(
  filas: readonly FilaSolicitud[],
  meta: { desde: string; hasta: string; ambiente: Ambiente; generadoAt: Date },
): Resultados {
  const porCampana = new Map<string, ResultadoCampana>()
  const sinCampana: Partial<Record<Canal, number>> = {}
  let conCampana = 0

  for (const f of filas) {
    const toque = f.origen?.ultima ?? null
    const canal = clasificarCanal(toque)
    const campana = toque?.utm_campaign?.trim()
    if (!campana) {
      sinCampana[canal] = (sinCampana[canal] ?? 0) + 1
      continue
    }
    conCampana++
    const fuente = toque?.utm_source?.trim().toLowerCase() || null
    const medio = toque?.utm_medium?.trim().toLowerCase() || null
    const llave = `${campana}\u0000${fuente ?? ''}\u0000${medio ?? ''}`
    let r = porCampana.get(llave)
    if (!r) {
      r = {
        utm_campaign: campana,
        utm_source: fuente,
        utm_medium: medio,
        canal,
        solicitudes: 0,
        particulares: 0,
        garantias: 0,
        con_tecnico: 0,
        completadas: 0,
        perdidas: 0,
        en_curso: 0,
        primera_solicitud: f.created_at,
        ultima_solicitud: f.created_at,
      }
      porCampana.set(llave, r)
    }
    r.solicitudes++
    if (f.es_garantia) r.garantias++
    else r.particulares++
    if (f.tecnico_asignado_id) r.con_tecnico++
    if (f.estado === 'completada') r.completadas++
    else if (ESTADOS_PERDIDOS.has(f.estado)) r.perdidas++
    else r.en_curso++
    if (f.created_at < r.primera_solicitud) r.primera_solicitud = f.created_at
    if (f.created_at > r.ultima_solicitud) r.ultima_solicitud = f.created_at
  }

  const campanas = [...porCampana.values()].sort(
    (a, b) =>
      b.solicitudes - a.solicitudes ||
      a.utm_campaign.localeCompare(b.utm_campaign) ||
      (a.utm_source ?? '').localeCompare(b.utm_source ?? ''),
  )

  return {
    contrato: CONTRATO_VERSION,
    ambiente: meta.ambiente,
    generado_at: meta.generadoAt.toISOString(),
    rango: { desde: meta.desde, hasta: meta.hasta },
    atribucion: 'ultimo_toque_no_directo',
    totales: { solicitudes: filas.length, con_campana: conCampana, sin_campana: filas.length - conCampana },
    campanas,
    sin_campana: sinCampana,
  }
}

// ─── Rango de fechas ────────────────────────────────────────────────────────

const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/
export const RANGO_DEFAULT_DIAS = 90
export const RANGO_MAXIMO_DIAS = 366
const DIA_MS = 24 * 60 * 60 * 1000
// Bogotá es UTC-5 todo el año (sin horario de verano).
const OFFSET_BOGOTA = '-05:00'

function fechaBogota(d: Date): string {
  return new Date(d.getTime() - 5 * 60 * 60 * 1000).toISOString().slice(0, 10)
}

export type Rango =
  | { ok: true; desde: string; hasta: string; desdeIso: string; hastaIso: string }
  | { ok: false; error: string }

/**
 * `desde` y `hasta` son días calendario de Bogotá (YYYY-MM-DD), ambos
 * incluidos. Sin parámetros: los últimos 90 días.
 */
export function parsearRango(desde: string | null, hasta: string | null, ahora: Date): Rango {
  const h = hasta ?? fechaBogota(ahora)
  const d = desde ?? fechaBogota(new Date(new Date(`${h}T12:00:00${OFFSET_BOGOTA}`).getTime() - (RANGO_DEFAULT_DIAS - 1) * DIA_MS))
  for (const [nombre, v] of [['desde', d], ['hasta', h]] as const) {
    if (!FECHA_RE.test(v) || Number.isNaN(new Date(`${v}T00:00:00${OFFSET_BOGOTA}`).getTime())) {
      return { ok: false, error: `Parámetro "${nombre}" inválido: se espera YYYY-MM-DD.` }
    }
  }
  const inicio = new Date(`${d}T00:00:00${OFFSET_BOGOTA}`)
  const finExclusivo = new Date(new Date(`${h}T00:00:00${OFFSET_BOGOTA}`).getTime() + DIA_MS)
  if (inicio >= finExclusivo) return { ok: false, error: '"desde" no puede ser posterior a "hasta".' }
  if ((finExclusivo.getTime() - inicio.getTime()) / DIA_MS > RANGO_MAXIMO_DIAS) {
    return { ok: false, error: `El rango máximo es de ${RANGO_MAXIMO_DIAS} días.` }
  }
  return { ok: true, desde: d, hasta: h, desdeIso: inicio.toISOString(), hastaIso: finExclusivo.toISOString() }
}
