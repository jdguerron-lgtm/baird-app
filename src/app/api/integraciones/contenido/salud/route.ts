import { NextResponse } from 'next/server'
import { supabaseAdmin } from '@/lib/supabase-admin'
import { CONTRATO_VERSION, ambienteActual, autorizarContenido } from '@/lib/integraciones/contenido'

/**
 * GET /api/integraciones/contenido/salud — chequeo de conexión para
 * `baird-contenido`: confirma que la clave sirve en ESTE ambiente, qué
 * ambiente es y que la app llega a su base. Contrato: docs/integraciones/CONTENIDO.md.
 */
export const dynamic = 'force-dynamic'

const SIN_CACHE = { 'Cache-Control': 'no-store' }

export async function GET(req: Request) {
  const auth = autorizarContenido(req.headers.get('authorization'))
  if (auth === 'sin_configurar') {
    return NextResponse.json({ error: 'Integración de contenido no configurada en este ambiente.' }, { status: 503, headers: SIN_CACHE })
  }
  if (auth !== 'ok') {
    return NextResponse.json({ error: 'No autorizado.' }, { status: 401, headers: SIN_CACHE })
  }

  let baseDeDatos: 'ok' | 'error' = 'ok'
  try {
    const { error } = await supabaseAdmin.from('solicitudes_servicio').select('id', { count: 'exact', head: true })
    if (error) baseDeDatos = 'error'
  } catch {
    baseDeDatos = 'error'
  }

  return NextResponse.json(
    {
      contrato: CONTRATO_VERSION,
      ambiente: ambienteActual(),
      base_de_datos: baseDeDatos,
      generado_at: new Date().toISOString(),
    },
    { status: baseDeDatos === 'ok' ? 200 : 503, headers: SIN_CACHE },
  )
}
