/**
 * Agente de WhatsApp — de qué anuncio vino el chat (fase 0, 2026-11-24).
 *
 * Cuando una conversación empieza desde un anuncio de clic a WhatsApp, Meta
 * incluye un objeto `referral` dentro del mensaje entrante
 * (`entry[].changes[].value.messages[].referral`). Helpers PUROS para
 * validarlo y guardarlo en `wa_conversaciones.anuncio`.
 *
 * Fuente de los nombres de campo (documentación oficial de la Cloud API,
 * leída el 2026-11-24):
 *   - https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/text
 *     (tabla de parámetros + ejemplo "Click to WhatsApp ad": source_url,
 *     source_id, source_type, body, headline, media_type, image_url,
 *     video_url, thumbnail_url, ctwa_clid, welcome_message.text)
 *   - https://developers.facebook.com/documentation/business-messaging/whatsapp/ctwa/welcome-message-sequences
 *     (source_type "ad or post"; campo adicional `ref`)
 * Según esa referencia el objeto "solo se incluye si el mensaje se envió
 * desde un anuncio de clic a WhatsApp" y `ctwa_clid` se omite en anuncios
 * ubicados en Estados de WhatsApp. Por eso todos los campos son opcionales.
 */

/** Objeto `referral` tal como lo manda Meta. Todo opcional: no se confía en la forma. */
export interface ReferralMeta {
  source_url?: string
  source_id?: string
  source_type?: string
  headline?: string
  body?: string
  media_type?: string
  image_url?: string
  video_url?: string
  thumbnail_url?: string
  ctwa_clid?: string
  ref?: string
  welcome_message?: { text?: string }
}

/** Lo que se guarda en `wa_conversaciones.anuncio`. */
export interface AnuncioGuardado {
  source_type?: string
  source_id?: string
  source_url?: string
  headline?: string
  body?: string
  media_type?: string
  ctwa_clid?: string
  ref?: string
  /** ISO 8601 del momento en que llegó el mensaje con el referral. */
  recibido_at: string
  /** wamid del mensaje que lo trajo. */
  wamid?: string
}

/**
 * Horas durante las que un anuncio guardado se sigue usando para etiquetar el
 * enlace a /solicitar. Decisión propia de la fase 0: pasado ese tiempo el
 * cliente que vuelve a escribir se cuenta como canal `whatsapp`, no como pauta.
 */
export const VIGENCIA_ANUNCIO_HORAS = 72

const CAMPOS_TEXTO = [
  'source_type',
  'source_id',
  'source_url',
  'headline',
  'body',
  'media_type',
  'ctwa_clid',
  'ref',
] as const

const MAX_LARGO = 500

/**
 * Convierte el `referral` crudo en lo que se guarda. Devuelve null si no hay
 * referral o no trae ningún campo reconocible. No se guardan las URLs de
 * imagen/video del anuncio (son enlaces largos del CDN de Meta que vencen).
 */
export function extraerAnuncio(referral: unknown, wamid: string | null, ahora: Date): AnuncioGuardado | null {
  if (!referral || typeof referral !== 'object' || Array.isArray(referral)) return null
  const crudo = referral as Record<string, unknown>
  const anuncio: AnuncioGuardado = { recibido_at: ahora.toISOString() }
  let campos = 0
  for (const campo of CAMPOS_TEXTO) {
    const v = crudo[campo]
    if (typeof v === 'string' && v.trim()) {
      anuncio[campo] = v.trim().slice(0, MAX_LARGO)
      campos++
    }
  }
  if (campos === 0) return null
  if (wamid) anuncio.wamid = wamid
  return anuncio
}

/** true si el chat vino de un ANUNCIO (pauta), no de una publicación. */
export function esDeAnuncio(anuncio: AnuncioGuardado | null | undefined): boolean {
  return (anuncio?.source_type ?? '').toLowerCase() === 'ad'
}

/** Identificador del anuncio, apto para ir en una URL. '' si no hay o es raro. */
export function idAnuncio(anuncio: AnuncioGuardado | null | undefined): string {
  const id = (anuncio?.source_id ?? '').trim()
  return /^[A-Za-z0-9_-]{1,64}$/.test(id) ? id : ''
}

/** Un anuncio guardado antes sigue contando para el enlace si es reciente. */
export function anuncioVigente(anuncio: AnuncioGuardado | null | undefined, ahora: Date): boolean {
  if (!anuncio?.recibido_at) return false
  const ms = ahora.getTime() - new Date(anuncio.recibido_at).getTime()
  return Number.isFinite(ms) && ms >= 0 && ms <= VIGENCIA_ANUNCIO_HORAS * 60 * 60 * 1000
}
