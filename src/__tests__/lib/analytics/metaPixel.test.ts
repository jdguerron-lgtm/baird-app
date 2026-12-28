import { describe, expect, it } from 'vitest'
import { pixelPermitido } from '@/lib/analytics/metaPixel'

const ID = '123456789012345'
const B = 'https://lineablanca.bairdservice.com'

describe('pixelPermitido', () => {
  it('sin id configurado (o con un id inválido) nunca mide', () => {
    expect(pixelPermitido(`${B}/`, '')).toBe(false)
    expect(pixelPermitido(`${B}/`, 'abc')).toBe(false)
  })

  it('mide las páginas públicas, con parámetros de campaña incluidos', () => {
    expect(pixelPermitido(`${B}/`, ID)).toBe(true)
    expect(pixelPermitido(`${B}/solicitar`, ID)).toBe(true)
    expect(pixelPermitido(`${B}/servicios/reparacion-lavadoras-bogota?utm_source=facebook&fbclid=abc`, ID)).toBe(true)
  })

  it('no mide portales internos ni páginas con token', () => {
    expect(pixelPermitido(`${B}/admin/solicitudes`, ID)).toBe(false)
    expect(pixelPermitido(`${B}/tecnico/0b8f6a52-3c1d-4e7a-9f10-2a3b4c5d6e7f`, ID)).toBe(false)
    expect(pixelPermitido(`${B}/servicio/0b8f6a52-3c1d-4e7a-9f10-2a3b4c5d6e7f`, ID)).toBe(false)
    expect(pixelPermitido(`${B}/pago/anticipo/0b8f6a52-3c1d-4e7a-9f10-2a3b4c5d6e7f?id=1`, ID)).toBe(false)
  })

  it('no mide si la query trae algo que no es de campaña', () => {
    expect(pixelPermitido(`${B}/?token_hash=secreto`, ID)).toBe(false)
  })

  it('no mide fuera del host oficial', () => {
    expect(pixelPermitido('https://baird-app.vercel.app/', ID)).toBe(false)
    expect(pixelPermitido('http://localhost:3000/', ID)).toBe(false)
  })
})
