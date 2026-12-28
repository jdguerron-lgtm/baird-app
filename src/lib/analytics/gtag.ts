/**
 * Arranque de gtag.js (Google Ads + las dos propiedades GA4) desde el
 * navegador (2026-10-24).
 *
 * Antes se cargaba con dos <Script> en el root layout, en TODAS las rutas.
 * Ahora lo inicia `AnaliticaCliente` tras hidratar (mismo momento que
 * `afterInteractive`) y decide con la URL real:
 *
 * - Portal interno (`rutaSinMedicion`): no carga nada.
 * - URL con token o query no permitida (`urlNecesitaSaneo`): configura los
 *   destinos con `send_page_view: false` y manda el page_view a mano con la
 *   URL saneada como parámetro DEL EVENTO (no con `gtag('set')`, que quedaría
 *   pegado a las vistas siguientes de la navegación interna).
 * - URL pública limpia: medición estándar, igual que antes. Las vistas de la
 *   navegación interna las sigue mandando la "Medición mejorada" de GA4
 *   (cambios de historial).
 *
 * En la navegación interna hacia un portal interno se apaga el envío con el
 * opt-out oficial `window['ga-disable-<ID>'] = true` (ver `actualizarRutaGtag`).
 */

import { GOOGLE_ADS_ID } from './googleAds'
import { GA_LINEABLANCA_ID, GA_MEASUREMENT_ID } from './googleAnalytics'
import { hostMedido, rutaSinMedicion, sanitizarUrl, urlNecesitaSaneo } from './rutas'

type GtagWindow = Window & {
  dataLayer?: unknown[]
  gtag?: (...args: unknown[]) => void
  __bairdGtagIniciado?: boolean
  __bairdAdsConfigurado?: boolean
  /** La pestaña arrancó con la URL saneada fijada en el config de GA4. */
  __bairdUrlFijada?: boolean
  /** GA4 en pausa: se llegó por navegación interna a una URL con token. */
  __bairdGaPausado?: boolean
  /** Falta mandar el page_view saneado de la página en pausa. */
  __bairdVistaPendiente?: boolean
} & Record<string, unknown>

const DESTINOS = [GOOGLE_ADS_ID, GA_MEASUREMENT_ID, GA_LINEABLANCA_ID]
const DESTINOS_GA = [GA_MEASUREMENT_ID, GA_LINEABLANCA_ID]

/**
 * Inicia gtag una sola vez por pestaña. No-op en portales internos (se
 * reintenta en la siguiente navegación, por si el usuario pasa a una página
 * pública sin recargar).
 */
export function iniciarGtag(): void {
  if (typeof window === 'undefined') return
  const w = window as unknown as GtagWindow
  if (w.__bairdGtagIniciado) return
  if (!hostMedido(window.location.hostname)) return
  if (rutaSinMedicion(window.location.pathname)) return
  w.__bairdGtagIniciado = true

  w.dataLayer = w.dataLayer || []
  // gtag exige el objeto `arguments`, no un array: así lo define el snippet oficial.
  w.gtag = function gtag() {
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer!.push(arguments)
  }
  const gtag = w.gtag

  const href = window.location.href
  const referrer = document.referrer
  const referrerPropio = (() => {
    try {
      return Boolean(referrer) && new URL(referrer).origin === window.location.origin
    } catch {
      return false
    }
  })()
  // Referrer-Policy deja pasar la ruta completa en la navegación del mismo
  // sitio: si se viene de una página con token, el referrer también se sanea.
  const referrerSucio = referrerPropio && urlNecesitaSaneo(referrer)
  const manual = urlNecesitaSaneo(href) || referrerSucio

  gtag('js', new Date())
  if (manual) {
    // GA4: sin page_view automático; se manda abajo con la URL saneada.
    // `page_location` va TAMBIÉN en el config: los eventos automáticos de la
    // "Medición mejorada" (scroll, clics salientes) y cualquier evento sin
    // page_location propio leen la URL real del navegador, token incluido
    // (verificado 2026-12-02: `scroll` llegaba con /servicio/<uuid>). Al
    // Solo vale para esta primera página: la navegación interna la cubre
    // `vigilarHistorial`.
    for (const id of DESTINOS_GA) {
      gtag('config', id, { send_page_view: false, page_location: sanitizarUrl(href) })
    }
    w.__bairdUrlFijada = true
    // Ads NO se configura aquí: aun con send_page_view:false y page_location
    // el Google tag manda un hit de aterrizaje (ccm/collect) con la ruta real,
    // token incluido (verificado 2026-10-24). En estas páginas no hay
    // conversiones de Ads; se configura al pasar a una página pública
    // (ver `actualizarRutaGtag`).
  } else {
    for (const id of DESTINOS) gtag('config', id)
    w.__bairdAdsConfigurado = true
  }

  if (manual) {
    gtag('event', 'page_view', {
      send_to: DESTINOS_GA,
      page_location: sanitizarUrl(href),
      ...(referrer ? { page_referrer: referrerSucio ? sanitizarUrl(referrer) : referrer } : {}),
    })
  }

  vigilarHistorial(w)

  // El loader sirve para todos los destinos configurados; se pide con el ID
  // de un destino que sí se configuró en esta carga.
  const script = document.createElement('script')
  script.async = true
  script.src = `https://www.googletagmanager.com/gtag/js?id=${manual ? GA_MEASUREMENT_ID : GOOGLE_ADS_ID}`
  document.head.appendChild(script)
}

/**
 * Evita que la navegación interna le mande a GA4 una URL con token.
 *
 * La "Medición mejorada" manda un page_view en cada cambio de historial, y
 * después scroll y clics, siempre con la URL real: el `page_location` del
 * config solo vale para la primera página de la pestaña (verificado en local
 * el 2026-12-02). Si la pestaña entra por navegación interna a una página con
 * token (p. ej. de /solicitar a /servicio/{token}), esos eventos se llevarían
 * el token.
 *
 * Aquí se envuelve pushState/replaceState ANTES de que cargue gtag.js: si la
 * URL de destino necesita saneo, GA4 se pausa con el opt-out oficial
 * (`ga-disable-<ID>`) antes de que procese el cambio, y se reanuda al volver
 * a una URL limpia. Mientras está en pausa, el page_view y los eventos
 * propios salen por `enviarEventoGa`, con la URL saneada.
 */
function vigilarHistorial(w: GtagWindow): void {
  const alCambiar = (destino: string) => {
    const pausar = urlNecesitaSaneo(destino)
    w.__bairdGaPausado = pausar
    w.__bairdVistaPendiente = pausar
    for (const id of DESTINOS_GA) w[`ga-disable-${id}`] = pausar || rutaSinMedicion(new URL(destino).pathname)
  }
  const absoluta = (url: string | URL | null | undefined): string => {
    try {
      return new URL(url == null ? window.location.href : String(url), window.location.href).href
    } catch {
      return window.location.href
    }
  }
  for (const metodo of ['pushState', 'replaceState'] as const) {
    const original = window.history[metodo]
    window.history[metodo] = function (this: History, estado: unknown, titulo: string, url?: string | URL | null) {
      // Solo si cambia la URL: Next llama replaceState con la misma URL a menudo.
      const destino = absoluta(url)
      if (destino !== window.location.href) alCambiar(destino)
      return original.call(this, estado, titulo, url)
    }
  }
  window.addEventListener('popstate', () => alCambiar(window.location.href))
}

/**
 * Manda un evento a las dos propiedades GA4. En una URL que necesita saneo
 * lleva `page_location` saneado; si GA4 está en pausa (ver
 * `vigilarHistorial`) lo reanuda solo para este envío.
 */
export function enviarEventoGa(nombre: string, params: Record<string, unknown> = {}): void {
  if (typeof window === 'undefined') return
  const w = window as unknown as GtagWindow
  if (typeof w.gtag !== 'function') return
  const href = window.location.href
  const pausado = Boolean(w.__bairdGaPausado)
  if (pausado) for (const id of DESTINOS_GA) w[`ga-disable-${id}`] = false
  w.gtag('event', nombre, {
    send_to: DESTINOS_GA,
    ...params,
    ...(urlNecesitaSaneo(href) ? { page_location: sanitizarUrl(href) } : {}),
  })
  if (pausado) for (const id of DESTINOS_GA) w[`ga-disable-${id}`] = true
}

/**
 * Llamar en cada cambio de ruta. En portales internos apaga el envío de todos
 * los destinos; en el resto lo vuelve a encender. Si la pestaña arrancó en una
 * página con token (Ads sin configurar) y pasa a una pública limpia, configura
 * Ads ahí.
 */
export function actualizarRutaGtag(pathname: string): void {
  if (typeof window === 'undefined') return
  const w = window as unknown as GtagWindow
  const apagar = rutaSinMedicion(pathname)
  w[`ga-disable-${GOOGLE_ADS_ID}`] = apagar
  // GA4 además puede estar en pausa por una URL con token (vigilarHistorial).
  for (const id of DESTINOS_GA) w[`ga-disable-${id}`] = apagar || Boolean(w.__bairdGaPausado)

  // Page_view saneado de la página a la que se llegó con GA4 en pausa.
  if (w.__bairdGaPausado && w.__bairdVistaPendiente && !apagar) {
    w.__bairdVistaPendiente = false
    enviarEventoGa('page_view')
  }

  if (
    w.__bairdGtagIniciado &&
    !w.__bairdAdsConfigurado &&
    typeof w.gtag === 'function' &&
    !apagar &&
    !urlNecesitaSaneo(window.location.href)
  ) {
    w.gtag('config', GOOGLE_ADS_ID)
    w.__bairdAdsConfigurado = true
  }
}
