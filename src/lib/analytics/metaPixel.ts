/**
 * Meta Pixel (Facebook / Instagram Ads) — 2026-12-02.
 *
 * APAGADO por defecto: sin `NEXT_PUBLIC_META_PIXEL_ID` todo este módulo es
 * no-op y no se descarga nada de Meta (mismo patrón de kill-switch que Wompi
 * y Dapta). Antes de encenderlo hay que actualizar la política de privacidad
 * (§ Cookies dice que no hay cookies publicitarias de terceros) — ver
 * docs/mejoras-futuras/seo-conversion-analitica/PREPARACION-CAMPANAS-2026-12-02.md.
 *
 * Reglas (las mismas de gtag, ver rutas.ts), más estrictas porque el pixel
 * manda la URL real del navegador y no deja sanearla:
 * - Solo en el host medido y en páginas PÚBLICAS con URL limpia.
 * - Nunca en portales internos ni en páginas con token (/servicio/{token},
 *   /pago/…): ahí no se inicia y no se manda ningún evento.
 * - El PageView automático por cambio de historial se desactiva
 *   (`disablePushState`): si quedara encendido, navegar desde la home a una
 *   página con token le mandaría el token a Meta. Las vistas las manda
 *   `actualizarRutaPixel` solo en rutas permitidas.
 *
 * Eventos estándar que manda el sitio:
 * | Evento     | Cuándo                                   |
 * |------------|------------------------------------------|
 * | `PageView` | Cada página pública                      |
 * | `Lead`     | /solicitar enviado (junto a Ads y GA4)   |
 * | `Contact`  | Clic en WhatsApp o en un link `tel:`     |
 *
 * `Lead` lleva `eventID` = id de la solicitud: es la llave para deduplicar
 * contra la API de Conversiones cuando se monte el envío desde el servidor.
 */

import { hostMedido, rutaSinMedicion, urlNecesitaSaneo } from './rutas'

export const META_PIXEL_ID = (process.env.NEXT_PUBLIC_META_PIXEL_ID ?? '').trim()

type Fbq = ((...args: unknown[]) => void) & {
  callMethod?: (...args: unknown[]) => void
  queue: unknown[][]
  push: Fbq
  loaded: boolean
  version: string
  disablePushState?: boolean
  allowDuplicatePageViews?: boolean
}

type PixelWindow = Window & { fbq?: Fbq; _fbq?: Fbq; __bairdPixelIniciado?: boolean }

/**
 * true si en esta URL se puede cargar el pixel y mandarle eventos. Función
 * pura (sin window) para poder probarla.
 */
export function pixelPermitido(url: string, pixelId: string = META_PIXEL_ID): boolean {
  if (!/^\d{5,20}$/.test(pixelId)) return false
  let u: URL
  try {
    u = new URL(url)
  } catch {
    return false
  }
  if (!hostMedido(u.hostname)) return false
  if (rutaSinMedicion(u.pathname)) return false
  // Ruta con token, segmento tipo token o query desconocida: el pixel no deja
  // sanear la URL, así que ahí simplemente no mide.
  return !urlNecesitaSaneo(url)
}

function iniciar(w: PixelWindow): Fbq {
  if (w.fbq) return w.fbq
  // Snippet oficial de Meta, desminificado: cola de llamadas hasta que carga
  // fbevents.js.
  const fbq = function (...args: unknown[]) {
    if (fbq.callMethod) fbq.callMethod(...args)
    else fbq.queue.push(args)
  } as Fbq
  fbq.push = fbq
  fbq.loaded = true
  fbq.version = '2.0'
  fbq.queue = []
  // Sin PageView automático en cambios de historial (ver cabecera).
  fbq.disablePushState = true
  // Sin esto el pixel descarta el segundo PageView manual de la misma carga
  // (verificado 2026-12-02): la navegación interna no se contaría.
  fbq.allowDuplicatePageViews = true
  w.fbq = fbq
  if (!w._fbq) w._fbq = fbq

  const script = document.createElement('script')
  script.async = true
  script.src = 'https://connect.facebook.net/en_US/fbevents.js'
  document.head.appendChild(script)
  return fbq
}

/**
 * Llamar en cada cambio de ruta (lo hace AnaliticaCliente). Inicia el pixel
 * la primera vez que la pestaña pisa una página permitida y manda el PageView
 * de cada página permitida.
 */
export function actualizarRutaPixel(): void {
  if (typeof window === 'undefined') return
  if (!pixelPermitido(window.location.href)) return
  const w = window as unknown as PixelWindow
  const fbq = iniciar(w)
  if (!w.__bairdPixelIniciado) {
    w.__bairdPixelIniciado = true
    fbq('init', META_PIXEL_ID)
  }
  fbq('track', 'PageView')
}

function enviar(evento: string, params: Record<string, unknown>, eventId?: string): void {
  if (typeof window === 'undefined') return
  if (!pixelPermitido(window.location.href)) return
  const w = window as unknown as PixelWindow
  if (!w.__bairdPixelIniciado || typeof w.fbq !== 'function') return
  if (eventId) w.fbq('track', evento, params, { eventID: eventId })
  else w.fbq('track', evento, params)
}

/**
 * Lead de /solicitar. Llamar UNA vez, junto a `trackLeadConversion` (Ads) y
 * `trackGaLead` (GA4). Sin datos personales: solo valor y tipo de servicio.
 */
export function trackPixelLead(datos: {
  /** id de la solicitud (eventID para deduplicar con la API de Conversiones). */
  eventId?: string
  /** Precio de catálogo al cliente en COP. Garantía no lleva valor. */
  valor?: number
  tipoSolicitud?: string
  tipoEquipo?: string
  esGarantia?: boolean
}): void {
  enviar(
    'Lead',
    {
      ...(typeof datos.valor === 'number' && datos.valor > 0 ? { value: datos.valor, currency: 'COP' } : {}),
      ...(datos.tipoSolicitud ? { content_name: datos.tipoSolicitud } : {}),
      ...(datos.tipoEquipo ? { content_category: datos.tipoEquipo } : {}),
      ...(typeof datos.esGarantia === 'boolean' ? { flujo: datos.esGarantia ? 'garantia' : 'particular' } : {}),
    },
    datos.eventId,
  )
}

/** Contacto fuera del formulario: clic en WhatsApp o en un teléfono. */
export function trackPixelContacto(medio: 'whatsapp' | 'telefono'): void {
  enviar('Contact', { medio })
}
