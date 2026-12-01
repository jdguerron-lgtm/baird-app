import type { Metadata } from 'next'
import { OG_IMAGEN } from '@/lib/constants/seo'

/**
 * Metadata propia de /registro. La página es 'use client' y no puede exportar
 * metadata, así que heredaba título y descripción de la home (título duplicado
 * para Google). Mismo patrón que src/app/solicitar/layout.tsx.
 */
const URL = 'https://lineablanca.bairdservice.com/registro'
const TITULO = 'Trabaja como Técnico de Electrodomésticos | Baird Service'
const DESCRIPCION =
  'Únete a la red de técnicos verificados de Baird Service en Bogotá y la Sabana. Recibe solicitudes por WhatsApp, elige cuándo trabajar y cobra a través de Baird.'

export const metadata: Metadata = {
  title: TITULO,
  description: DESCRIPCION,
  alternates: { canonical: URL },
  openGraph: {
    title: TITULO,
    description: DESCRIPCION,
    url: URL,
    siteName: 'Baird Service',
    locale: 'es_CO',
    type: 'website',
    images: [OG_IMAGEN],
  },
}

export default function RegistroLayout({ children }: { children: React.ReactNode }) {
  return children
}
