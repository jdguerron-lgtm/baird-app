/**
 * Agente de WhatsApp — enrutador: quién escribe (fase 0, 2026-11-24).
 *
 * A la línea de la API no solo le escriben clientes nuevos: también técnicos
 * que reciben ofertas, supervisores que contestan el resumen diario y clientes
 * que responden una plantilla. El PRIMER paso de cada mensaje es clasificar el
 * teléfono, y lo hace el código (consultas a la base), nunca una IA.
 *
 * Orden de precedencia (el primero que coincide gana):
 *   1. interno     teléfono de alertas / línea de atención / AGENTE_WA_INTERNOS
 *   2. supervisor  está en `supervisores.whatsapp` (activo o no)
 *   3. tecnico     está en `tecnicos.whatsapp` (verificado o no)
 *   4. cliente_con_servicio  es `cliente_telefono` o `receptor_telefono` de una
 *                  solicitud fuera de ESTADOS_TERMINALES
 *   5. cliente_nuevo  ninguno de los anteriores
 *
 * Los teléfonos de esas tres tablas se guardan como dígitos con 57 (trigger
 * `normalizar_telefono_co`), así que se comparan por igualdad contra
 * `phoneToDigits(from)`.
 *
 * Si una consulta falla, la función LANZA: sin base no se puede distinguir a
 * un supervisor de un cliente, y lo conservador es no responder (la alerta a
 * la persona sale igual desde el receptor).
 *
 * Especificación: docs/mejoras-futuras/agente-whatsapp/README.md § 5.
 */
import { supabaseAdmin as supabase } from '@/lib/supabase-admin'
import { phoneToDigits } from '@/lib/utils/phone'
import { ESTADOS_TERMINALES } from '@/lib/constants/estados'
import { receptorActivo } from '@/lib/utils/receptor'
import { telefonosInternos } from './config'

export type TipoContacto = 'cliente_nuevo' | 'cliente_con_servicio' | 'tecnico' | 'supervisor' | 'interno'

export interface Clasificacion {
  tipo: TipoContacto
  /** Dígitos con país. */
  telefono: string
  /** Solo `tecnico`. `portalToken` null si aún no tiene portal. */
  tecnico?: { id: string; portalToken: string | null }
  /** Solo `cliente_con_servicio`. */
  servicio?: {
    solicitudId: string
    estado: string
    rol: 'titular' | 'receptor'
    /**
     * `cliente_token` para el enlace /servicio/{token}, SOLO si este mismo
     * teléfono ya recibe ese enlace en las plantillas actuales: el titular
     * siempre; el receptor únicamente cuando está activo (aceptó en
     * /receptor/{token}), porque desde ahí `enviarPlantillaCliente` le espeja
     * plantillas con el botón "Ver mi servicio". Si no, null y va sin enlace.
     */
    tokenEnlace: string | null
  }
}

const ESTADOS_TERMINALES_IN = `(${[...ESTADOS_TERMINALES].join(',')})`

function fallo(tabla: string, mensaje: string): Error {
  return new Error(`[agente-wa] no se pudo consultar ${tabla}: ${mensaje}`)
}

export async function clasificarRemitente(telefonoRaw: string): Promise<Clasificacion> {
  const telefono = phoneToDigits(telefonoRaw)
  if (!telefono) throw new Error('[agente-wa] remitente sin teléfono')

  if (telefonosInternos().has(telefono)) return { tipo: 'interno', telefono }

  // `telefono` son solo dígitos (phoneToDigits), así que es seguro interpolarlo
  // en el filtro .or() de PostgREST.
  const [supervisores, tecnicos, solicitudes] = await Promise.all([
    supabase.from('supervisores').select('id').eq('whatsapp', telefono).limit(1),
    supabase.from('tecnicos').select('id, portal_token').eq('whatsapp', telefono).limit(1),
    supabase
      .from('solicitudes_servicio')
      .select('id, estado, cliente_telefono, cliente_token, receptor_nombre, receptor_telefono, receptor_acepto_at')
      .or(`cliente_telefono.eq.${telefono},receptor_telefono.eq.${telefono}`)
      .not('estado', 'in', ESTADOS_TERMINALES_IN)
      .order('created_at', { ascending: false })
      .limit(1),
  ])

  if (supervisores.error) throw fallo('supervisores', supervisores.error.message)
  if (tecnicos.error) throw fallo('tecnicos', tecnicos.error.message)
  if (solicitudes.error) throw fallo('solicitudes_servicio', solicitudes.error.message)

  if (supervisores.data && supervisores.data.length > 0) return { tipo: 'supervisor', telefono }

  const tecnico = tecnicos.data?.[0]
  if (tecnico) {
    return {
      tipo: 'tecnico',
      telefono,
      tecnico: { id: String(tecnico.id), portalToken: (tecnico.portal_token as string | null) ?? null },
    }
  }

  const sol = solicitudes.data?.[0]
  if (sol) {
    const esTitular = phoneToDigits(String(sol.cliente_telefono ?? '')) === telefono
    const clienteToken = (sol.cliente_token as string | null) ?? null
    let tokenEnlace: string | null = null
    if (esTitular) {
      tokenEnlace = clienteToken
    } else if (receptorActivo(sol)?.telefono === telefono) {
      tokenEnlace = clienteToken
    }
    return {
      tipo: 'cliente_con_servicio',
      telefono,
      servicio: {
        solicitudId: String(sol.id),
        estado: String(sol.estado),
        rol: esTitular ? 'titular' : 'receptor',
        tokenEnlace,
      },
    }
  }

  return { tipo: 'cliente_nuevo', telefono }
}
