import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { FakeDb, type Fila } from './fake-supabase'

// Turno en modo fijo: guardar, clasificar y responder UNA sola vez por
// conversación. Sin llamadas reales a Meta ni a Supabase.

const estado = vi.hoisted(() => ({
  db: null as unknown as { from: (t: string) => unknown },
  enviar: vi.fn(),
  permitido: vi.fn(),
}))

vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { from: (tabla: string) => estado.db.from(tabla) },
}))
vi.mock('@/lib/services/whatsapp.service', () => ({
  enviarMensajeTexto: estado.enviar,
  isPhoneAllowed: estado.permitido,
}))

import {
  HORAS_ENTRE_RESPUESTAS_FIJAS,
  alertaPrescindible,
  atenderMensajeEntrante,
  respuestaFijaPendiente,
  type MensajeEntrante,
} from '@/lib/services/agente-wa/turno-fijo'

const CLIENTE = '573001112233'
const TECNICO = '573107778899'
const SUPERVISOR = '573201234567'
const ALERTAS = '573153019192'
const T0 = new Date('2026-11-24T15:00:00.000Z')
const masHoras = (h: number) => new Date(T0.getTime() + h * 3600_000)

let db: FakeDb

function usarDb(semilla: Record<string, Fila[]> = {}): FakeDb {
  db = new FakeDb({ supervisores: [], tecnicos: [], solicitudes_servicio: [], ...semilla })
  estado.db = db
  return db
}

function mensaje(extra: Partial<MensajeEntrante> = {}): MensajeEntrante {
  return { wamid: 'wamid.1', from: CLIENTE, tipo: 'text', texto: 'Hola, mi nevera no enfría', ...extra }
}

const salientes = () => db.filas('wa_mensajes').filter(m => m.direccion === 'saliente')
const entrantes = () => db.filas('wa_mensajes').filter(m => m.direccion === 'entrante')

beforeEach(() => {
  vi.clearAllMocks()
  estado.enviar.mockResolvedValue(undefined)
  estado.permitido.mockReturnValue(true)
  delete process.env.AGENTE_WA_MODO
  usarDb()
})

afterEach(() => {
  delete process.env.AGENTE_WA_MODO
})

describe('atenderMensajeEntrante — cliente nuevo', () => {
  it('primer mensaje: guarda la conversación y el mensaje, y envía la respuesta fija', async () => {
    const r = await atenderMensajeEntrante(mensaje(), T0)

    expect(r).toEqual({ tipoContacto: 'cliente_nuevo', duplicado: false, respondio: true, motivo: 'respondida' })
    expect(estado.enviar).toHaveBeenCalledTimes(1)
    const [para, texto] = estado.enviar.mock.calls[0]
    expect(para).toBe(CLIENTE)
    expect(texto).toContain('Hola, soy el asistente virtual de Baird Service.')
    expect(texto).toContain('/solicitar?utm_source=whatsapp&utm_medium=chat&utm_campaign=asistente')

    const [conv] = db.filas('wa_conversaciones')
    expect(conv).toMatchObject({
      telefono: CLIENTE,
      tipo_contacto: 'cliente_nuevo',
      estado: 'abierta',
      modo: 'fijo',
      anuncio: null,
      ultimo_entrante_at: T0.toISOString(),
      ultimo_saliente_at: T0.toISOString(),
    })
    expect(entrantes()).toHaveLength(1)
    expect(entrantes()[0]).toMatchObject({
      wamid: 'wamid.1',
      autor: 'cliente',
      tipo: 'text',
      texto: 'Hola, mi nevera no enfría',
      procesado_at: T0.toISOString(),
      detalle: { modo: 'fijo', tipo_contacto: 'cliente_nuevo', respondio: true, motivo: 'respondida', respuesta: 'cliente_nuevo' },
    })
    expect(salientes()).toHaveLength(1)
    expect(salientes()[0]).toMatchObject({ autor: 'sistema', tipo: 'text', wamid: null, texto })
  })

  it('la respuesta fija sale UNA sola vez: el segundo y tercer mensaje no la repiten', async () => {
    await atenderMensajeEntrante(mensaje({ wamid: 'w1' }), T0)
    const r2 = await atenderMensajeEntrante(mensaje({ wamid: 'w2', texto: 'Es una Mabe' }), masHoras(0.1))
    const r3 = await atenderMensajeEntrante(mensaje({ wamid: 'w3', texto: 'Estoy en Bogotá' }), masHoras(23))

    expect(r2).toMatchObject({ respondio: false, motivo: 'ya_respondida' })
    expect(r3).toMatchObject({ respondio: false, motivo: 'ya_respondida' })
    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(db.filas('wa_conversaciones')).toHaveLength(1)
    expect(entrantes()).toHaveLength(3)
    expect(salientes()).toHaveLength(1)
  })

  it('vuelve a responder si el último saliente tiene más de 24 horas', async () => {
    await atenderMensajeEntrante(mensaje({ wamid: 'w1' }), T0)
    const r = await atenderMensajeEntrante(mensaje({ wamid: 'w2' }), masHoras(HORAS_ENTRE_RESPUESTAS_FIJAS + 1))

    expect(r).toMatchObject({ respondio: true, motivo: 'respondida' })
    expect(estado.enviar).toHaveBeenCalledTimes(2)
    expect(db.filas('wa_conversaciones')).toHaveLength(1)
    expect(db.filas('wa_conversaciones')[0].ultimo_saliente_at).toBe(masHoras(25).toISOString())
  })

  it('un wamid repetido (reintento de Meta) no genera segunda respuesta ni segundo registro', async () => {
    const r1 = await atenderMensajeEntrante(mensaje({ wamid: 'w-igual' }), T0)
    const r2 = await atenderMensajeEntrante(mensaje({ wamid: 'w-igual' }), masHoras(0.01))

    expect(r1.respondio).toBe(true)
    expect(r2).toEqual({ tipoContacto: 'cliente_nuevo', duplicado: true, respondio: false, motivo: 'wamid_repetido' })
    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(entrantes()).toHaveLength(1)
  })

  it('un wamid repetido tampoco responde aunque hayan pasado más de 24 horas', async () => {
    await atenderMensajeEntrante(mensaje({ wamid: 'w-igual' }), T0)
    const r = await atenderMensajeEntrante(mensaje({ wamid: 'w-igual' }), masHoras(30))
    expect(r.duplicado).toBe(true)
    expect(estado.enviar).toHaveBeenCalledTimes(1)
  })

  it('dos mensajes simultáneos del mismo número: una conversación y una sola respuesta', async () => {
    const [a, b] = await Promise.all([
      atenderMensajeEntrante(mensaje({ wamid: 'w-a' }), T0),
      atenderMensajeEntrante(mensaje({ wamid: 'w-b' }), T0),
    ])

    expect([a.respondio, b.respondio].filter(Boolean)).toHaveLength(1)
    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(db.filas('wa_conversaciones')).toHaveLength(1)
    expect(entrantes()).toHaveLength(2)
  })

  it('el mismo wamid entregado dos veces a la vez: una sola respuesta', async () => {
    const [a, b] = await Promise.all([
      atenderMensajeEntrante(mensaje({ wamid: 'w-x' }), T0),
      atenderMensajeEntrante(mensaje({ wamid: 'w-x' }), T0),
    ])
    expect([a.duplicado, b.duplicado].filter(Boolean)).toHaveLength(1)
    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(entrantes()).toHaveLength(1)
  })
})

describe('atenderMensajeEntrante — anuncio de origen', () => {
  const referral = {
    source_url: 'https://fb.me/abc',
    source_id: '120226305854810726',
    source_type: 'ad',
    headline: 'Arreglamos tu nevera',
    ctwa_clid: 'CLICK-123',
  }

  it('guarda el referral en la conversación y el enlace lleva la campaña de pauta', async () => {
    await atenderMensajeEntrante(mensaje({ referral }), T0)

    expect(db.filas('wa_conversaciones')[0].anuncio).toEqual({
      source_type: 'ad',
      source_id: '120226305854810726',
      source_url: 'https://fb.me/abc',
      headline: 'Arreglamos tu nevera',
      ctwa_clid: 'CLICK-123',
      recibido_at: T0.toISOString(),
      wamid: 'wamid.1',
    })
    const texto = estado.enviar.mock.calls[0][1] as string
    expect(texto).toContain('utm_source=meta&utm_medium=paid_social&utm_campaign=ctwa&utm_content=120226305854810726')
    expect(texto).not.toContain('CLICK-123')
  })

  it('un mensaje posterior sin referral no borra el anuncio guardado', async () => {
    await atenderMensajeEntrante(mensaje({ wamid: 'w1', referral }), T0)
    await atenderMensajeEntrante(mensaje({ wamid: 'w2' }), masHoras(1))
    expect(db.filas('wa_conversaciones')[0].anuncio).toMatchObject({ source_id: '120226305854810726' })
  })
})

describe('atenderMensajeEntrante — otros remitentes', () => {
  it('supervisor: se guarda pero no recibe nada', async () => {
    usarDb({ supervisores: [{ id: 'sup', whatsapp: SUPERVISOR }] })
    const r = await atenderMensajeEntrante(mensaje({ from: SUPERVISOR, texto: 'ok' }), T0)

    expect(r).toEqual({ tipoContacto: 'supervisor', duplicado: false, respondio: false, motivo: 'contacto_sin_respuesta' })
    expect(estado.enviar).not.toHaveBeenCalled()
    expect(db.filas('wa_conversaciones')[0]).toMatchObject({ tipo_contacto: 'supervisor', ultimo_saliente_at: null })
    expect(entrantes()).toHaveLength(1)
  })

  it('interno (teléfono de alertas): se guarda pero no recibe nada', async () => {
    const r = await atenderMensajeEntrante(mensaje({ from: ALERTAS, texto: 'ok' }), T0)
    expect(r).toMatchObject({ tipoContacto: 'interno', respondio: false, motivo: 'contacto_sin_respuesta' })
    expect(estado.enviar).not.toHaveBeenCalled()
  })

  it('técnico: recibe el texto que lo manda a su portal, una sola vez', async () => {
    usarDb({ tecnicos: [{ id: 'tec', whatsapp: TECNICO, portal_token: 'portal-abc' }] })
    const r1 = await atenderMensajeEntrante(mensaje({ wamid: 'w1', from: TECNICO, texto: 'Ya voy' }), T0)
    const r2 = await atenderMensajeEntrante(mensaje({ wamid: 'w2', from: TECNICO, texto: 'Llegué' }), masHoras(1))

    expect(r1).toMatchObject({ tipoContacto: 'tecnico', respondio: true })
    expect(r2).toMatchObject({ tipoContacto: 'tecnico', respondio: false, motivo: 'ya_respondida' })
    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(estado.enviar.mock.calls[0][0]).toBe(TECNICO)
    expect(estado.enviar.mock.calls[0][1]).toContain('/tecnico/portal-abc')
  })

  it('cliente con servicio en curso: recibe el enlace a su página de servicio', async () => {
    usarDb({
      solicitudes_servicio: [{
        id: 'sol', estado: 'asignada', created_at: '2026-11-20T10:00:00.000Z',
        cliente_telefono: CLIENTE, cliente_token: 'tok-cliente',
        receptor_nombre: null, receptor_telefono: null, receptor_acepto_at: null,
      }],
    })
    const r = await atenderMensajeEntrante(mensaje(), T0)

    expect(r).toMatchObject({ tipoContacto: 'cliente_con_servicio', respondio: true })
    const texto = estado.enviar.mock.calls[0][1] as string
    expect(texto).toContain('/servicio/tok-cliente')
    expect(texto).not.toContain('/solicitar')
  })

  it('el tipo de contacto se recalcula: cliente nuevo que luego agenda pasa a cliente con servicio', async () => {
    await atenderMensajeEntrante(mensaje({ wamid: 'w1' }), T0)
    db.filas('solicitudes_servicio').push({
      id: 'sol', estado: 'notificada', created_at: '2026-11-24T16:00:00.000Z',
      cliente_telefono: CLIENTE, cliente_token: 'tok-nuevo',
      receptor_nombre: null, receptor_telefono: null, receptor_acepto_at: null,
    })
    const r = await atenderMensajeEntrante(mensaje({ wamid: 'w2' }), masHoras(30))

    expect(r).toMatchObject({ tipoContacto: 'cliente_con_servicio', respondio: true })
    expect(db.filas('wa_conversaciones')).toHaveLength(1)
    expect(db.filas('wa_conversaciones')[0].tipo_contacto).toBe('cliente_con_servicio')
    expect(estado.enviar.mock.calls[1][1]).toContain('/servicio/tok-nuevo')
  })
})

describe('atenderMensajeEntrante — casos que no responden', () => {
  it.each(['reaction', 'system'])('un mensaje de tipo %s se guarda pero no dispara la respuesta', async (tipo) => {
    const r = await atenderMensajeEntrante(mensaje({ tipo, texto: `[${tipo}]` }), T0)
    expect(r).toMatchObject({ respondio: false, motivo: 'tipo_de_mensaje_sin_respuesta' })
    expect(estado.enviar).not.toHaveBeenCalled()
    expect(entrantes()).toHaveLength(1)
    // No gastó la respuesta: el siguiente mensaje de texto sí la recibe.
    const r2 = await atenderMensajeEntrante(mensaje({ wamid: 'w2' }), masHoras(0.1))
    expect(r2.respondio).toBe(true)
  })

  it.each(['audio', 'image', 'location', 'interactive', 'button'])('un mensaje de tipo %s sí recibe la respuesta', async (tipo) => {
    const r = await atenderMensajeEntrante(mensaje({ tipo, texto: `[${tipo}]` }), T0)
    expect(r.respondio).toBe(true)
  })

  it('respeta BAIRD_TEST_PHONE_WHITELIST (isPhoneAllowed): guarda, no envía y no gasta la respuesta', async () => {
    estado.permitido.mockReturnValue(false)
    const r = await atenderMensajeEntrante(mensaje(), T0)

    expect(r).toMatchObject({ respondio: false, motivo: 'filtrado_whitelist_pruebas' })
    expect(estado.enviar).not.toHaveBeenCalled()
    expect(db.filas('wa_conversaciones')[0].ultimo_saliente_at).toBeNull()
    expect(salientes()).toHaveLength(0)
  })

  it('si Meta rechaza el envío: no queda como respondida y el siguiente mensaje lo reintenta', async () => {
    estado.enviar.mockRejectedValueOnce(new Error('WhatsApp API error 500'))
    const r1 = await atenderMensajeEntrante(mensaje({ wamid: 'w1' }), T0)

    expect(r1).toMatchObject({ respondio: false, motivo: 'envio_fallido' })
    expect(db.filas('wa_conversaciones')[0].ultimo_saliente_at).toBeNull()
    expect(salientes()).toHaveLength(0)
    expect(entrantes()[0].detalle).toMatchObject({ motivo: 'envio_fallido', error: 'WhatsApp API error 500' })

    const r2 = await atenderMensajeEntrante(mensaje({ wamid: 'w2' }), masHoras(0.1))
    expect(r2.respondio).toBe(true)
    expect(estado.enviar).toHaveBeenCalledTimes(2)
  })

  it('AGENTE_WA_MODO distinto de "fijo" cae a la respuesta fija', async () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
    process.env.AGENTE_WA_MODO = 'ia'
    const r = await atenderMensajeEntrante(mensaje(), T0)
    expect(r.respondio).toBe(true)
    expect(entrantes()[0].detalle).toMatchObject({ modo: 'fijo' })
    aviso.mockRestore()
  })
})

describe('atenderMensajeEntrante — fallo de base', () => {
  it.each(['solicitudes_servicio', 'wa_conversaciones', 'wa_mensajes'])(
    'si falla %s lanza y NO responde',
    async (tabla) => {
      db.tablasConError.add(tabla)
      await expect(atenderMensajeEntrante(mensaje(), T0)).rejects.toThrow('[agente-wa]')
      expect(estado.enviar).not.toHaveBeenCalled()
    },
  )

  it('si el cliente de base lanza (fallo de red) también lanza y no responde', async () => {
    db.lanzarEnFrom = true
    await expect(atenderMensajeEntrante(mensaje(), T0)).rejects.toThrow()
    expect(estado.enviar).not.toHaveBeenCalled()
  })
})

describe('helpers puros', () => {
  it('respuestaFijaPendiente: nunca respondida, o hace más de 24 horas', () => {
    expect(respuestaFijaPendiente(null, T0)).toBe(true)
    expect(respuestaFijaPendiente(T0.toISOString(), masHoras(1))).toBe(false)
    expect(respuestaFijaPendiente(T0.toISOString(), masHoras(24))).toBe(false)
    expect(respuestaFijaPendiente(T0.toISOString(), masHoras(24.1))).toBe(true)
    expect(respuestaFijaPendiente('no-es-fecha', T0)).toBe(true)
  })

  it('alertaPrescindible: solo reintentos de Meta, supervisores e internos; un turno fallido siempre alerta', () => {
    const r = (tipoContacto: 'cliente_nuevo' | 'cliente_con_servicio' | 'tecnico' | 'supervisor' | 'interno', duplicado = false) =>
      ({ tipoContacto, duplicado, respondio: false, motivo: 'ya_respondida' as const })
    expect(alertaPrescindible(null)).toBe(false)
    expect(alertaPrescindible(r('cliente_nuevo'))).toBe(false)
    expect(alertaPrescindible(r('cliente_con_servicio'))).toBe(false)
    expect(alertaPrescindible(r('tecnico'))).toBe(false)
    expect(alertaPrescindible(r('supervisor'))).toBe(true)
    expect(alertaPrescindible(r('interno'))).toBe(true)
    expect(alertaPrescindible(r('cliente_nuevo', true))).toBe(true)
  })
})
