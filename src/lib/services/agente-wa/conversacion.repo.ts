/**
 * Agente de WhatsApp — lectura y escritura de `wa_conversaciones` y
 * `wa_mensajes` (fase 0, 2026-11-24).
 *
 * Único archivo que toca esas dos tablas. Son solo-servidor: RLS habilitado
 * sin policies (migración `20261124_agente_wa_conversaciones.sql`), así que
 * todo pasa por `supabaseAdmin` (service_role).
 *
 * Tres garantías que dependen de la base, no del código:
 *   - Una conversación abierta por teléfono: índice único parcial sobre
 *     `telefono` donde `estado <> 'cerrada'`.
 *   - Un `wamid` se procesa una sola vez: índice único en `wa_mensajes.wamid`.
 *     Meta reintenta el webhook; el segundo INSERT choca (23505) y el turno
 *     termina sin responder.
 *   - La respuesta fija sale una sola vez: `reclamarRespuesta` es un UPDATE
 *     condicionado al valor previo de `ultimo_saliente_at` (compare-and-swap,
 *     mismo patrón que `procesarAceptacion`). De dos turnos simultáneos solo
 *     uno obtiene la fila.
 *
 * Las funciones LANZAN ante un error de base salvo las marcadas best-effort.
 * Quien las llama (`turno-fijo.ts`) decide; el receptor nunca se rompe.
 */
import { supabaseAdmin as supabase } from '@/lib/supabase-admin'
import type { AnuncioGuardado } from './anuncio'
import type { TipoContacto } from './enrutador'

export interface Conversacion {
  id: string
  telefono: string
  tipo_contacto: TipoContacto
  estado: string
  modo: string
  anuncio: AnuncioGuardado | null
  ultimo_entrante_at: string | null
  ultimo_saliente_at: string | null
}

const COLUMNAS = 'id, telefono, tipo_contacto, estado, modo, anuncio, ultimo_entrante_at, ultimo_saliente_at'

/** Código de Postgres para violación de índice único. */
const UNIQUE_VIOLATION = '23505'

async function buscarAbierta(telefono: string): Promise<Conversacion | null> {
  const { data, error } = await supabase
    .from('wa_conversaciones')
    .select(COLUMNAS)
    .eq('telefono', telefono)
    .neq('estado', 'cerrada')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`[agente-wa] no se pudo leer wa_conversaciones: ${error.message}`)
  return (data as Conversacion | null) ?? null
}

/**
 * Devuelve la conversación abierta del teléfono o crea una. Si dos mensajes
 * del mismo número llegan a la vez, el segundo INSERT choca con el índice
 * único parcial y se reutiliza la que ganó.
 */
export async function abrirOReutilizarConversacion(telefono: string, tipo: TipoContacto): Promise<Conversacion> {
  const existente = await buscarAbierta(telefono)
  if (existente) return existente

  const { data, error } = await supabase
    .from('wa_conversaciones')
    .insert({ telefono, tipo_contacto: tipo, estado: 'abierta', modo: 'fijo' })
    .select(COLUMNAS)
    .single()

  if (!error && data) return data as Conversacion

  if (error?.code === UNIQUE_VIOLATION) {
    const ganadora = await buscarAbierta(telefono)
    if (ganadora) return ganadora
  }
  throw new Error(`[agente-wa] no se pudo crear la conversación: ${error?.message ?? 'sin datos'}`)
}

export interface EntranteGuardado {
  /** true si el `wamid` ya existía: Meta reintentó, no hay nada que hacer. */
  duplicado: boolean
  /** id de la fila creada (null si fue duplicado). */
  id: string | null
}

export async function guardarMensajeEntrante(m: {
  conversacionId: string
  wamid: string | null
  tipo: string
  texto: string
}): Promise<EntranteGuardado> {
  const { data, error } = await supabase
    .from('wa_mensajes')
    .insert({
      conversacion_id: m.conversacionId,
      wamid: m.wamid,
      direccion: 'entrante',
      autor: 'cliente',
      tipo: m.tipo,
      texto: m.texto,
    })
    .select('id')
    .single()

  if (error?.code === UNIQUE_VIOLATION) return { duplicado: true, id: null }
  if (error || !data) {
    throw new Error(`[agente-wa] no se pudo guardar el mensaje entrante: ${error?.message ?? 'sin datos'}`)
  }
  return { duplicado: false, id: String(data.id) }
}

/** Marca la hora del último entrante, el tipo de contacto vigente y, si llegó, el anuncio. */
export async function registrarEntrante(
  conversacionId: string,
  cambios: { tipo: TipoContacto; ahora: Date; anuncio?: AnuncioGuardado | null },
): Promise<void> {
  const iso = cambios.ahora.toISOString()
  const update: Record<string, unknown> = {
    tipo_contacto: cambios.tipo,
    ultimo_entrante_at: iso,
    updated_at: iso,
  }
  if (cambios.anuncio) update.anuncio = cambios.anuncio
  const { error } = await supabase.from('wa_conversaciones').update(update).eq('id', conversacionId)
  if (error) throw new Error(`[agente-wa] no se pudo actualizar la conversación: ${error.message}`)
}

/**
 * Reclama el derecho a enviar la respuesta fija: escribe `ultimo_saliente_at`
 * SOLO si sigue teniendo el valor que leímos (NULL o el timestamp viejo).
 * Devuelve true si este turno ganó; false si otro turno respondió primero.
 */
export async function reclamarRespuesta(conv: Conversacion, ahora: Date): Promise<boolean> {
  const iso = ahora.toISOString()
  const base = supabase
    .from('wa_conversaciones')
    .update({ ultimo_saliente_at: iso, updated_at: iso })
    .eq('id', conv.id)
  const condicionado = conv.ultimo_saliente_at === null
    ? base.is('ultimo_saliente_at', null)
    : base.eq('ultimo_saliente_at', conv.ultimo_saliente_at)
  const { data, error } = await condicionado.select('id')
  if (error) throw new Error(`[agente-wa] no se pudo reclamar la respuesta: ${error.message}`)
  return Array.isArray(data) && data.length > 0
}

/**
 * Deshace `reclamarRespuesta` cuando el envío a Meta falló, para que el
 * siguiente mensaje del cliente lo vuelva a intentar. Best-effort: nunca lanza.
 */
export async function liberarRespuesta(conv: Conversacion): Promise<void> {
  try {
    const { error } = await supabase
      .from('wa_conversaciones')
      .update({ ultimo_saliente_at: conv.ultimo_saliente_at })
      .eq('id', conv.id)
    if (error) console.error('[agente-wa] no se pudo liberar la respuesta:', error.message)
  } catch (err) {
    console.error('[agente-wa] no se pudo liberar la respuesta:', err instanceof Error ? err.message : String(err))
  }
}

/**
 * Guarda la respuesta fija que ya salió. Best-effort: el mensaje ya se envió,
 * un fallo aquí solo deja el registro incompleto. `wamid` queda NULL porque
 * `enviarMensajeTexto` no lo devuelve (la fase 1 usará un envío propio).
 */
export async function guardarMensajeSaliente(m: {
  conversacionId: string
  texto: string
  detalle: Record<string, unknown>
  ahora: Date
}): Promise<void> {
  try {
    const { error } = await supabase.from('wa_mensajes').insert({
      conversacion_id: m.conversacionId,
      wamid: null,
      direccion: 'saliente',
      autor: 'sistema',
      tipo: 'text',
      texto: m.texto,
      detalle: m.detalle,
      procesado_at: m.ahora.toISOString(),
    })
    if (error) console.error('[agente-wa] no se pudo guardar el mensaje saliente:', error.message)
  } catch (err) {
    console.error('[agente-wa] no se pudo guardar el mensaje saliente:', err instanceof Error ? err.message : String(err))
  }
}

/** Deja en el entrante qué se decidió con él. Best-effort: nunca lanza. */
export async function marcarEntranteProcesado(
  mensajeId: string,
  detalle: Record<string, unknown>,
  ahora: Date,
): Promise<void> {
  try {
    const { error } = await supabase
      .from('wa_mensajes')
      .update({ procesado_at: ahora.toISOString(), detalle })
      .eq('id', mensajeId)
    if (error) console.error('[agente-wa] no se pudo marcar el mensaje como procesado:', error.message)
  } catch (err) {
    console.error('[agente-wa] no se pudo marcar el mensaje como procesado:', err instanceof Error ? err.message : String(err))
  }
}
