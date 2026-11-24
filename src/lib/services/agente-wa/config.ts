/**
 * Agente de WhatsApp — interruptores (fase 0, 2026-11-24).
 *
 * Todo se lee de variables de entorno EN CADA LLAMADA (no al cargar el
 * módulo), para que apagar el agente en Vercel + redeploy sea la reversa
 * completa. Con `AGENTE_WA_ENABLED` distinto de 'true' el receptor
 * (`/api/whatsapp/webhook`) se comporta exactamente como antes de este
 * módulo: no clasifica, no guarda y no responde.
 *
 * Especificación: docs/mejoras-futuras/agente-whatsapp/README.md § 13.
 */
import { phoneToDigits } from '@/lib/utils/phone'
import { WHATSAPP_ATENCION } from '@/lib/constants/contacto'

/** Mismo default que `ALERTA_ENTRANTES_PHONE` del receptor. */
const ALERTA_PHONE_DEFAULT = '573153019192'

function csvTelefonos(raw: string | undefined): string[] {
  return (raw ?? '')
    .split(',')
    .map(s => phoneToDigits(s.trim()))
    .filter(Boolean)
}

/** Interruptor general. Solo el valor literal 'true' lo enciende. */
export function agenteHabilitado(): boolean {
  return process.env.AGENTE_WA_ENABLED?.trim().toLowerCase() === 'true'
}

export type ModoAgente = 'fijo'

/**
 * Modo de respuesta. Hoy solo existe `fijo` (respuesta fija sin IA). Cualquier
 * otro valor (p.ej. `ia`, reservado para la fase 1) cae a `fijo`: la respuesta
 * fija es el respaldo permanente.
 */
export function modoAgente(): ModoAgente {
  const raw = process.env.AGENTE_WA_MODO?.trim().toLowerCase()
  if (raw && raw !== 'fijo') {
    console.warn(`[agente-wa] AGENTE_WA_MODO="${raw}" no está implementado: se usa "fijo".`)
  }
  return 'fijo'
}

/**
 * Lista blanca de la prueba. Vacía o sin definir = todos los teléfonos.
 * Con valor, el agente SOLO atiende (guarda + responde) a esos números; el
 * resto sigue por el camino de siempre, sin tocar la base.
 */
export function enListaBlancaAgente(telefono: string): boolean {
  const lista = csvTelefonos(process.env.AGENTE_WA_WHITELIST)
  if (lista.length === 0) return true
  return lista.includes(phoneToDigits(telefono))
}

/**
 * true si el agente debe ocuparse de este remitente. Recibe `messages[].from`
 * tal como llega de Meta (sin tipar): cualquier cosa que no sea un teléfono
 * en texto devuelve false, nunca lanza.
 */
export function agenteAtiende(telefono: unknown): boolean {
  if (!agenteHabilitado()) return false
  if (typeof telefono !== 'string' || !phoneToDigits(telefono)) return false
  return enListaBlancaAgente(telefono)
}

/**
 * Mantener la alerta a la persona por cada mensaje, como antes del agente.
 * Default encendido: solo el valor literal 'false' la reduce. En modo `fijo`
 * "reducir" significa quitar únicamente las alertas de supervisores, números
 * internos y reintentos de Meta — clientes y técnicos siguen alertando porque
 * la fase 0 no tiene escalamiento ni bandeja (ver `alertaPrescindible`).
 */
export function alertarTodo(): boolean {
  return process.env.AGENTE_WA_ALERTAR_TODO?.trim().toLowerCase() !== 'false'
}

/**
 * Números del propio equipo: nunca reciben respuesta del agente (evita bucles
 * con la línea que recibe las alertas). Incluye el teléfono de alertas, la
 * línea de atención humana y, opcional, `AGENTE_WA_INTERNOS` (CSV).
 */
export function telefonosInternos(): Set<string> {
  return new Set([
    phoneToDigits(process.env.WHATSAPP_ALERT_PHONE ?? ALERTA_PHONE_DEFAULT),
    phoneToDigits(WHATSAPP_ATENCION),
    ...csvTelefonos(process.env.AGENTE_WA_INTERNOS),
  ].filter(Boolean))
}
