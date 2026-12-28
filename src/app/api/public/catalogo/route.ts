import { NextResponse } from 'next/server'
import { construirCatalogo } from '@/lib/integraciones/contenido'

/**
 * GET /api/public/catalogo — precios, equipos, cobertura y URLs canónicas.
 * Público y sin datos personales: es lo mismo que ya muestra el sitio, en
 * JSON, para que `baird-contenido` no copie precios a mano.
 * Contrato: docs/integraciones/CONTENIDO.md.
 */
export const dynamic = 'force-static'

export function GET() {
  return NextResponse.json(construirCatalogo(), {
    headers: { 'Cache-Control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=3600' },
  })
}
