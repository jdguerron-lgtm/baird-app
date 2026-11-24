import { describe, it, expect, afterEach } from 'vitest'
import {
  TEXTOS_FIJOS,
  APP_URL_CANONICA,
  baseUrlPublica,
  construirRespuestaFija,
  enlacePortalTecnico,
  enlaceServicio,
  enlaceSolicitar,
} from '@/lib/services/agente-wa/respuestas-fijas'
import {
  VIGENCIA_ANUNCIO_HORAS,
  anuncioVigente,
  esDeAnuncio,
  extraerAnuncio,
  idAnuncio,
  type AnuncioGuardado,
} from '@/lib/services/agente-wa/anuncio'
import { clasificarCanal, construirToque } from '@/lib/analytics/atribucion'
import type { Clasificacion } from '@/lib/services/agente-wa/enrutador'

const AHORA = new Date('2026-11-24T15:00:00.000Z')
const APP_URL_TEST = 'https://test.baird.app' // src/__tests__/setup.ts

/** Canal que le asignaría la atribución real de la app a quien abre ese enlace. */
function canalDe(enlace: string) {
  const url = new URL(enlace)
  return clasificarCanal(construirToque(url, '', AHORA, url.hostname))
}

// Ejemplo de la referencia oficial de Meta (mensaje desde anuncio de clic a WhatsApp).
const REFERRAL_META = {
  source_url: 'https://fb.me/3cr4Wqqkv',
  source_id: '120226305854810726',
  source_type: 'ad',
  body: 'Summer Succulents are here!',
  headline: 'Chat with us',
  media_type: 'image',
  image_url: 'https://scontent.xx.fbcdn.net/v/t45.1/imagen.jpg',
  ctwa_clid: 'Aff-n8ZTODiE79d22KtAwQKj9e_mIEOOj27vDVwFjN80dp4',
  welcome_message: { text: 'Hi there! Let us know how we can help!' },
}

afterEach(() => {
  process.env.NEXT_PUBLIC_APP_URL = APP_URL_TEST
})

describe('extraerAnuncio (bloque referral de Meta)', () => {
  it('guarda los campos de texto documentados + cuándo llegó y con qué mensaje', () => {
    const a = extraerAnuncio(REFERRAL_META, 'wamid.ABC', AHORA)
    expect(a).toEqual({
      source_type: 'ad',
      source_id: '120226305854810726',
      source_url: 'https://fb.me/3cr4Wqqkv',
      headline: 'Chat with us',
      body: 'Summer Succulents are here!',
      media_type: 'image',
      ctwa_clid: 'Aff-n8ZTODiE79d22KtAwQKj9e_mIEOOj27vDVwFjN80dp4',
      recibido_at: AHORA.toISOString(),
      wamid: 'wamid.ABC',
    })
  })

  it('no guarda las URLs de imagen o video del anuncio', () => {
    const a = extraerAnuncio({ ...REFERRAL_META, video_url: 'https://x/v.mp4', thumbnail_url: 'https://x/t.jpg' }, null, AHORA)
    expect(a).not.toHaveProperty('image_url')
    expect(a).not.toHaveProperty('video_url')
    expect(a).not.toHaveProperty('thumbnail_url')
  })

  it('sin referral, con forma rara o sin campos reconocibles devuelve null', () => {
    expect(extraerAnuncio(undefined, 'w', AHORA)).toBeNull()
    expect(extraerAnuncio(null, 'w', AHORA)).toBeNull()
    expect(extraerAnuncio('ad', 'w', AHORA)).toBeNull()
    expect(extraerAnuncio([], 'w', AHORA)).toBeNull()
    expect(extraerAnuncio({ source_id: 123, otro: 'x' }, 'w', AHORA)).toBeNull()
  })

  it('recorta valores larguísimos', () => {
    const a = extraerAnuncio({ source_type: 'ad', body: 'x'.repeat(5000) }, null, AHORA)
    expect(a?.body).toHaveLength(500)
  })

  it('esDeAnuncio solo con source_type "ad"; idAnuncio solo si es apto para URL', () => {
    expect(esDeAnuncio({ source_type: 'ad', recibido_at: '' })).toBe(true)
    expect(esDeAnuncio({ source_type: 'AD', recibido_at: '' })).toBe(true)
    expect(esDeAnuncio({ source_type: 'post', recibido_at: '' })).toBe(false)
    expect(esDeAnuncio(null)).toBe(false)
    expect(idAnuncio({ source_id: '120226305854810726', recibido_at: '' })).toBe('120226305854810726')
    expect(idAnuncio({ source_id: 'a&b=c d', recibido_at: '' })).toBe('')
    expect(idAnuncio(null)).toBe('')
  })

  it('anuncioVigente: cuenta durante 72 horas', () => {
    const hace = (h: number): AnuncioGuardado => ({
      source_type: 'ad',
      recibido_at: new Date(AHORA.getTime() - h * 3600_000).toISOString(),
    })
    expect(VIGENCIA_ANUNCIO_HORAS).toBe(72)
    expect(anuncioVigente(hace(1), AHORA)).toBe(true)
    expect(anuncioVigente(hace(71), AHORA)).toBe(true)
    expect(anuncioVigente(hace(73), AHORA)).toBe(false)
    expect(anuncioVigente(null, AHORA)).toBe(false)
    expect(anuncioVigente({ recibido_at: 'no-es-fecha' }, AHORA)).toBe(false)
  })
})

describe('enlaceSolicitar', () => {
  it('sin anuncio: parámetros que la atribución clasifica como canal whatsapp', () => {
    const enlace = enlaceSolicitar(null)
    expect(enlace).toBe(`${APP_URL_TEST}/solicitar?utm_source=whatsapp&utm_medium=chat&utm_campaign=asistente`)
    expect(canalDe(enlace)).toBe('whatsapp')
  })

  it('con anuncio: utm de pauta de Meta con el id del anuncio, clasificado como meta_ads', () => {
    const anuncio = extraerAnuncio(REFERRAL_META, 'wamid.ABC', AHORA)
    const enlace = enlaceSolicitar(anuncio)
    const url = new URL(enlace)
    expect(url.pathname).toBe('/solicitar')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      utm_source: 'meta',
      utm_medium: 'paid_social',
      utm_campaign: 'ctwa',
      utm_content: '120226305854810726',
    })
    expect(canalDe(enlace)).toBe('meta_ads')
  })

  it('anuncio sin id utilizable: pauta sin utm_content', () => {
    const enlace = enlaceSolicitar({ source_type: 'ad', source_id: 'raro id&x=1', recibido_at: AHORA.toISOString() })
    expect(new URL(enlace).searchParams.has('utm_content')).toBe(false)
    expect(canalDe(enlace)).toBe('meta_ads')
  })

  it('una publicación (source_type "post") no es pauta: sale como whatsapp', () => {
    const enlace = enlaceSolicitar({ source_type: 'post', source_id: '999', recibido_at: AHORA.toISOString() })
    expect(canalDe(enlace)).toBe('whatsapp')
  })

  it('el enlace no lleva nombre, teléfono ni el identificador de clic', () => {
    const enlace = enlaceSolicitar(extraerAnuncio(REFERRAL_META, 'wamid.ABC', AHORA))
    const claves = [...new URL(enlace).searchParams.keys()]
    expect(claves.every(k => k.startsWith('utm_'))).toBe(true)
    expect(enlace).not.toContain('Aff-n8ZTODiE79d22KtAwQKj9e')
    expect(enlace).not.toMatch(/57\d{10}/)
  })
})

describe('baseUrlPublica — nunca un dominio vercel.app', () => {
  it('usa NEXT_PUBLIC_APP_URL sin barra final', () => {
    process.env.NEXT_PUBLIC_APP_URL = 'https://lineablanca.bairdservice.com/'
    expect(baseUrlPublica()).toBe('https://lineablanca.bairdservice.com')
  })

  it.each([
    ['https://baird-app.vercel.app'],
    ['https://baird-app-git-rama-equipo.vercel.app/'],
    [''],
    ['lineablanca.bairdservice.com'],
  ])('con NEXT_PUBLIC_APP_URL=%j cae al dominio propio', (valor) => {
    process.env.NEXT_PUBLIC_APP_URL = valor
    expect(baseUrlPublica()).toBe(APP_URL_CANONICA)
    expect(enlaceSolicitar(null)).not.toContain('vercel.app')
    expect(enlaceServicio('tok')).not.toContain('vercel.app')
    expect(enlacePortalTecnico('tok')).not.toContain('vercel.app')
  })

  it('sin la variable cae al dominio propio', () => {
    delete process.env.NEXT_PUBLIC_APP_URL
    expect(baseUrlPublica()).toBe(APP_URL_CANONICA)
  })
})

describe('TEXTOS_FIJOS — reglas de Juan para lo que lee el cliente', () => {
  const textos = Object.entries(TEXTOS_FIJOS)

  it.each(textos)('%s: sin punto medio, sin flechas, sin "gratis", sin "$0", sin vercel.app', (_clave, texto) => {
    expect(texto).not.toContain('·')
    expect(texto).not.toMatch(/[←-⇿➡]|->|=>/)
    expect(texto.toLowerCase()).not.toContain('gratis')
    expect(texto).not.toMatch(/\$\s?0(?!\d)/)
    expect(texto.toLowerCase()).not.toContain('vercel.app')
  })

  it.each(textos)('%s: trata de tú (sin "usted") y dice que es un asistente virtual', (_clave, texto) => {
    expect(texto.toLowerCase()).not.toMatch(/\busted(es)?\b/)
    expect(texto).toContain('asistente virtual de Baird Service')
  })

  it.each(textos)('%s: el enlace va solo en su renglón (sin puntuación pegada)', (_clave, texto) => {
    if (!texto.includes('{enlace}')) return
    expect(texto).toMatch(/\n\{enlace\}\n/)
  })

  it('el texto de cliente nuevo conserva las frases aprobadas', () => {
    const t = TEXTOS_FIJOS.cliente_nuevo
    expect(t).toContain('Para agendar tu técnico cuéntame tres cosas: qué equipo es, qué le pasa y en qué ciudad y barrio estás.')
    expect(t).toContain('Pides sin pagar. El anticipo se paga cuando un técnico acepta tu visita.')
    expect(t).toContain('Una persona del equipo también va a ver tu mensaje.')
  })
})

describe('construirRespuestaFija — tabla de la sección 5', () => {
  const base = { ahora: AHORA }
  const c = (extra: Partial<Clasificacion> & Pick<Clasificacion, 'tipo'>): Clasificacion => ({ telefono: '573001112233', ...extra })

  it('supervisor e interno: nada', () => {
    expect(construirRespuestaFija(c({ tipo: 'supervisor' }), base)).toBeNull()
    expect(construirRespuestaFija(c({ tipo: 'interno' }), base)).toBeNull()
  })

  it('técnico con portal: lo manda a /tecnico/{portal_token}', () => {
    const r = construirRespuestaFija(c({ tipo: 'tecnico', tecnico: { id: 't', portalToken: 'portal-abc' } }), base)
    expect(r?.clave).toBe('tecnico')
    expect(r?.texto).toContain(`${APP_URL_TEST}/tecnico/portal-abc`)
    expect(r?.texto).not.toContain('{enlace}')
  })

  it('técnico sin portal: texto sin enlace', () => {
    const r = construirRespuestaFija(c({ tipo: 'tecnico', tecnico: { id: 't', portalToken: null } }), base)
    expect(r?.clave).toBe('tecnico_sin_enlace')
    expect(r?.texto).not.toContain('http')
  })

  it('cliente con servicio y enlace permitido: /servicio/{cliente_token}', () => {
    const r = construirRespuestaFija(c({
      tipo: 'cliente_con_servicio',
      servicio: { solicitudId: 's', estado: 'asignada', rol: 'titular', tokenEnlace: 'tok-cliente' },
    }), base)
    expect(r?.clave).toBe('cliente_con_servicio')
    expect(r?.texto).toContain(`${APP_URL_TEST}/servicio/tok-cliente`)
  })

  it('cliente con servicio sin enlace (receptor que no ha aceptado): sin enlace', () => {
    const r = construirRespuestaFija(c({
      tipo: 'cliente_con_servicio',
      servicio: { solicitudId: 's', estado: 'asignada', rol: 'receptor', tokenEnlace: null },
    }), base)
    expect(r?.clave).toBe('cliente_con_servicio_sin_enlace')
    expect(r?.texto).not.toContain('http')
    expect(r?.texto).not.toContain('{enlace}')
  })

  it('cliente nuevo sin anuncio: enlace de canal whatsapp', () => {
    const r = construirRespuestaFija(c({ tipo: 'cliente_nuevo' }), base)
    expect(r?.clave).toBe('cliente_nuevo')
    expect(r?.texto).toContain(`${APP_URL_TEST}/solicitar?utm_source=whatsapp&utm_medium=chat&utm_campaign=asistente`)
  })

  it('cliente nuevo con anuncio en el mensaje: enlace de pauta', () => {
    const anuncio = extraerAnuncio(REFERRAL_META, 'w', AHORA)
    const r = construirRespuestaFija(c({ tipo: 'cliente_nuevo' }), { ...base, anuncioDelMensaje: anuncio })
    expect(r?.texto).toContain('utm_source=meta&utm_medium=paid_social&utm_campaign=ctwa&utm_content=120226305854810726')
  })

  it('cliente nuevo: el anuncio guardado en la conversación cuenta solo si es reciente', () => {
    const reciente: AnuncioGuardado = { source_type: 'ad', source_id: '111', recibido_at: new Date(AHORA.getTime() - 2 * 3600_000).toISOString() }
    const viejo: AnuncioGuardado = { source_type: 'ad', source_id: '111', recibido_at: new Date(AHORA.getTime() - 200 * 3600_000).toISOString() }
    expect(construirRespuestaFija(c({ tipo: 'cliente_nuevo' }), { ...base, anuncioGuardado: reciente })?.texto).toContain('utm_content=111')
    expect(construirRespuestaFija(c({ tipo: 'cliente_nuevo' }), { ...base, anuncioGuardado: viejo })?.texto).toContain('utm_source=whatsapp')
  })

  it('ningún texto armado supera 600 caracteres ni deja el marcador sin reemplazar', () => {
    const casos: Clasificacion[] = [
      c({ tipo: 'cliente_nuevo' }),
      c({ tipo: 'tecnico', tecnico: { id: 't', portalToken: '3f0929aa-1111-2222-3333-444455556666' } }),
      c({ tipo: 'cliente_con_servicio', servicio: { solicitudId: 's', estado: 'asignada', rol: 'titular', tokenEnlace: '3f0929aa-1111-2222-3333-444455556666' } }),
    ]
    const anuncio = extraerAnuncio(REFERRAL_META, 'w', AHORA)
    for (const caso of casos) {
      const r = construirRespuestaFija(caso, { ...base, anuncioDelMensaje: anuncio })
      expect(r?.texto.length).toBeLessThanOrEqual(600)
      expect(r?.texto).not.toContain('{enlace}')
    }
  })
})
