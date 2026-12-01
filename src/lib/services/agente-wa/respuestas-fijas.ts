/**
 * Agente de WhatsApp — textos de la respuesta fija (fase 0, 2026-11-24).
 *
 * Archivo PURO (sin base ni red). Los textos los aprueba Juan: para cambiar
 * uno basta editar `TEXTOS_FIJOS`. `{enlace}` se reemplaza al enviar.
 *
 * Reglas de estos textos (docs/mejoras-futuras/agente-whatsapp/README.md § 6.4
 * y § 8; hay un test que las vigila):
 *   - De tú, frases cortas.
 *   - Sin el signo de punto medio, sin flechas.
 *   - Nunca "gratis" ni "$0" (reservados para garantía Mabe).
 *   - Enlaces solo del dominio propio; jamás un `*.vercel.app`.
 *   - El enlace va solo en su renglón, sin punto pegado, para que WhatsApp
 *     no meta la puntuación dentro de la URL.
 *   - El enlace a /solicitar no lleva nombre ni teléfono.
 *
 * Son texto libre (no plantilla): solo llegan dentro de las 24 h siguientes
 * al último mensaje de quien escribe, que es justo cuando se envían.
 */
import { anuncioVigente, esDeAnuncio, idAnuncio, type AnuncioGuardado } from './anuncio'
import type { Clasificacion } from './enrutador'

/**
 * PENDIENTES DE APROBACIÓN DE JUAN (2026-11-30): los cinco textos son una
 * propuesta del asistente, todavía sin su visto bueno. No encender el agente
 * para todos los números hasta que los apruebe.
 */
export const TEXTOS_FIJOS = {
  /** Cliente nuevo. */
  cliente_nuevo:
    'Hola, soy el asistente virtual de Baird Service. Para agendar tu técnico cuéntame tres cosas: ' +
    'qué equipo es, qué le pasa y en qué ciudad y barrio estás. ' +
    'Si prefieres agendar de una vez, hazlo aquí:\n' +
    '{enlace}\n\n' +
    'Pides sin pagar. El anticipo se paga cuando un técnico acepta tu visita. ' +
    'Una persona del equipo también va a ver tu mensaje.',

  /** Cliente con servicio en curso, a quien ya le llega el enlace de su servicio. */
  cliente_con_servicio:
    'Hola, soy el asistente virtual de Baird Service. ' +
    'Aquí puedes ver cómo va tu servicio, reagendar o cancelar:\n' +
    '{enlace}\n\n' +
    'Una persona del equipo también va a ver tu mensaje.',

  /** Receptor del servicio que aún no aceptó en su enlace: sin enlace. */
  cliente_con_servicio_sin_enlace:
    'Hola, soy el asistente virtual de Baird Service. ' +
    'Ya tenemos registrado el servicio. Una persona del equipo va a ver tu mensaje.',

  /** Técnico con portal. */
  tecnico:
    'Hola, soy el asistente virtual de Baird Service. Este número envía avisos automáticos. ' +
    'Tus servicios, el diagnóstico y tu agenda están en tu portal:\n' +
    '{enlace}\n\n' +
    'Una persona del equipo también va a ver tu mensaje.',

  /** Técnico que todavía no tiene portal (aún no acepta su primer servicio). */
  tecnico_sin_enlace:
    'Hola, soy el asistente virtual de Baird Service. Este número envía avisos automáticos. ' +
    'Una persona del equipo va a ver tu mensaje.',
} as const

export type ClaveTextoFijo = keyof typeof TEXTOS_FIJOS

/** Dominio de respaldo si la variable falta o apunta a un alias de Vercel. */
export const APP_URL_CANONICA = 'https://lineablanca.bairdservice.com'

/**
 * Base de los enlaces: `NEXT_PUBLIC_APP_URL` sin barra final. Si falta, no es
 * una URL http(s) o es un dominio `vercel.app`, se usa el dominio propio.
 */
export function baseUrlPublica(): string {
  const raw = (process.env.NEXT_PUBLIC_APP_URL ?? '').trim().replace(/\/+$/, '')
  if (!/^https?:\/\//i.test(raw)) return APP_URL_CANONICA
  if (/vercel\.app/i.test(raw)) return APP_URL_CANONICA
  return raw
}

/**
 * Enlace a /solicitar con la campaña que le corresponde:
 *   - chat que vino de un anuncio: utm_source=meta, utm_medium=paid_social,
 *     utm_campaign=ctwa y utm_content=<id del anuncio>. `clasificarCanal`
 *     (src/lib/analytics/atribucion.ts) lo clasifica como `meta_ads`.
 *   - cualquier otro chat: utm_source=whatsapp, utm_medium=chat,
 *     utm_campaign=asistente. `clasificarCanal` lo clasifica como `whatsapp`.
 * Sin datos personales.
 */
export function enlaceSolicitar(anuncio: AnuncioGuardado | null | undefined): string {
  const url = new URL(`${baseUrlPublica()}/solicitar`)
  if (esDeAnuncio(anuncio)) {
    url.searchParams.set('utm_source', 'meta')
    url.searchParams.set('utm_medium', 'paid_social')
    url.searchParams.set('utm_campaign', 'ctwa')
    const id = idAnuncio(anuncio)
    if (id) url.searchParams.set('utm_content', id)
  } else {
    url.searchParams.set('utm_source', 'whatsapp')
    url.searchParams.set('utm_medium', 'chat')
    url.searchParams.set('utm_campaign', 'asistente')
  }
  return url.toString()
}

/** Página del cliente para ver, reagendar o cancelar su servicio. */
export function enlaceServicio(clienteToken: string): string {
  return `${baseUrlPublica()}/servicio/${encodeURIComponent(clienteToken)}`
}

/** Portal del técnico (src/app/tecnico/[token]). */
export function enlacePortalTecnico(portalToken: string): string {
  return `${baseUrlPublica()}/tecnico/${encodeURIComponent(portalToken)}`
}

export interface RespuestaFija {
  clave: ClaveTextoFijo
  texto: string
}

function armar(clave: ClaveTextoFijo, enlace?: string): RespuestaFija {
  const plantilla: string = TEXTOS_FIJOS[clave]
  return { clave, texto: enlace ? plantilla.replace('{enlace}', enlace) : plantilla }
}

/**
 * Respuesta que le corresponde al remitente en modo `fijo`, o null si a ese
 * tipo de contacto no se le responde (supervisores e internos).
 *
 * `anuncioDelMensaje` es el referral que trajo ESTE mensaje; `anuncioGuardado`
 * el de la conversación, que solo cuenta si es reciente.
 */
export function construirRespuestaFija(
  c: Clasificacion,
  opts: { anuncioDelMensaje?: AnuncioGuardado | null; anuncioGuardado?: AnuncioGuardado | null; ahora: Date },
): RespuestaFija | null {
  switch (c.tipo) {
    case 'interno':
    case 'supervisor':
      return null
    case 'tecnico':
      return c.tecnico?.portalToken
        ? armar('tecnico', enlacePortalTecnico(c.tecnico.portalToken))
        : armar('tecnico_sin_enlace')
    case 'cliente_con_servicio':
      return c.servicio?.tokenEnlace
        ? armar('cliente_con_servicio', enlaceServicio(c.servicio.tokenEnlace))
        : armar('cliente_con_servicio_sin_enlace')
    case 'cliente_nuevo': {
      const anuncio = opts.anuncioDelMensaje
        ?? (anuncioVigente(opts.anuncioGuardado, opts.ahora) ? opts.anuncioGuardado : null)
      return armar('cliente_nuevo', enlaceSolicitar(anuncio))
    }
  }
}
