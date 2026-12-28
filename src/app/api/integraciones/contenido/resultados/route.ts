import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import {
  ambienteActual,
  autorizarContenido,
  parsearRango,
  resumirResultados,
  type FilaSolicitud,
} from '@/lib/integraciones/contenido'

/**
 * GET /api/integraciones/contenido/resultados?desde=YYYY-MM-DD&hasta=YYYY-MM-DD
 *
 * Solicitudes por pieza de contenido (`utm_campaign` del último toque no
 * directo), para el analista de rendimiento de `baird-contenido`. SOLO
 * conteos agregados: no devuelve ids, nombres, teléfonos, direcciones ni
 * valores. Requiere `Authorization: Bearer <CONTENIDO_API_KEY>`.
 * Contrato: docs/integraciones/CONTENIDO.md.
 */
export const dynamic = 'force-dynamic'

const SIN_CACHE = { 'Cache-Control': 'no-store' }
const PAGINA = 1000
// Tope de seguridad: con el volumen actual (decenas de solicitudes al mes) no
// se alcanza; si se alcanza, se avisa en vez de devolver un total incompleto.
const MAX_FILAS = 20_000

export async function GET(req: Request) {
  const auth = autorizarContenido(req.headers.get('authorization'))
  if (auth === 'sin_configurar') {
    return NextResponse.json({ error: 'Integración de contenido no configurada en este ambiente.' }, { status: 503, headers: SIN_CACHE })
  }
  if (auth !== 'ok') {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401, headers: SIN_CACHE })
  }

  const url = new URL(req.url)
  const ahora = new Date()
  const rango = parsearRango(url.searchParams.get('desde'), url.searchParams.get('hasta'), ahora)
  if (!rango.ok) return NextResponse.json({ error: rango.error }, { status: 400, headers: SIN_CACHE })

  const filas: FilaSolicitud[] = []
  for (let desde = 0; desde < MAX_FILAS; desde += PAGINA) {
    const { data, error } = await supabaseAdmin
      .from('solicitudes_servicio')
      .select('created_at, estado, es_garantia, tecnico_asignado_id, origen')
      .not('origen', 'is', null)
      .gte('created_at', rango.desdeIso)
      .lt('created_at', rango.hastaIso)
      .order('created_at', { ascending: true })
      .range(desde, desde + PAGINA - 1)
    if (error) {
      console.error('[contenido/resultados] error leyendo solicitudes:', error.message)
      return NextResponse.json({ error: 'No se pudieron leer los resultados.' }, { status: 500, headers: SIN_CACHE })
    }
    filas.push(...((data ?? []) as FilaSolicitud[]))
    if (!data || data.length < PAGINA) break
    if (filas.length >= MAX_FILAS) {
      return NextResponse.json({ error: 'Rango demasiado grande: acorta las fechas.' }, { status: 400, headers: SIN_CACHE })
    }
  }

  return NextResponse.json(
    resumirResultados(filas, { desde: rango.desde, hasta: rango.hasta, ambiente: ambienteActual(), generadoAt: ahora }),
    { headers: SIN_CACHE },
  )
}
