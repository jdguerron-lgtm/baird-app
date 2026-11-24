import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { NextRequest } from 'next/server'
import { FakeDb, type Fila } from '../services/agente-wa/fake-supabase'

// Receptor de WhatsApp + agente fase 0.
//
// Lo más importante que fija este archivo: con AGENTE_WA_ENABLED apagado el
// receptor hace EXACTAMENTE lo de antes (una alerta por mensaje, nada más), y
// con el agente encendido un fallo de base o de envío nunca rompe el receptor
// ni impide esa alerta.

const estado = vi.hoisted(() => ({
  db: null as unknown as { from: (t: string) => unknown },
  fromEspia: vi.fn(),
  enviar: vi.fn(),
  firma: vi.fn(),
  permitido: vi.fn(),
  after: vi.fn(),
  tareas: [] as (() => Promise<void> | void)[],
}))

vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: {
    from: (tabla: string) => {
      estado.fromEspia(tabla)
      return estado.db.from(tabla)
    },
  },
}))
vi.mock('@/lib/services/whatsapp.service', () => ({
  enviarMensajeTexto: estado.enviar,
  verificarFirmaWebhook: estado.firma,
  isPhoneAllowed: estado.permitido,
}))
vi.mock('next/server', async (importOriginal) => {
  const real = await importOriginal<typeof import('next/server')>()
  return { ...real, after: estado.after }
})

import { POST } from '@/app/api/whatsapp/webhook/route'

const ALERTAS = '573153019192'
const CLIENTE = '573001112233'
const SUPERVISOR = '573201234567'

let db: FakeDb

function usarDb(semilla: Record<string, Fila[]> = {}): FakeDb {
  db = new FakeDb({ supervisores: [], tecnicos: [], solicitudes_servicio: [], ...semilla })
  estado.db = db
  return db
}

type Msg = Record<string, unknown>

function texto(id: string, from = CLIENTE, body = 'Hola, mi lavadora no centrifuga', extra: Msg = {}): Msg {
  return { id, from, timestamp: '1795000000', type: 'text', text: { body }, ...extra }
}

function evento(messages: Msg[], statuses: Msg[] = [], nombre = 'Ana Gómez') {
  return {
    object: 'whatsapp_business_account',
    entry: [{
      id: 'waba',
      changes: [{
        field: 'messages',
        value: {
          messaging_product: 'whatsapp',
          metadata: { display_phone_number: '573134951164', phone_number_id: 'test-phone-id' },
          contacts: messages.map(m => ({ wa_id: m.from, profile: { name: nombre } })),
          messages,
          statuses,
        },
      }],
    }],
  }
}

function req(body: unknown, firma: string | null = 'sha256=prueba') {
  return new NextRequest('http://localhost/api/whatsapp/webhook', {
    method: 'POST',
    headers: firma ? { 'x-hub-signature-256': firma, 'Content-Type': 'application/json' } : { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}

/** Ejecuta lo que el receptor dejó programado con after(). */
async function correrAfter() {
  while (estado.tareas.length > 0) await estado.tareas.shift()!()
}

/** Envíos de texto al cliente (todo lo que no va al teléfono de alertas). */
const respuestasAlCliente = () => estado.enviar.mock.calls.filter(c => c[0] !== ALERTAS)
const alertas = () => estado.enviar.mock.calls.filter(c => c[0] === ALERTAS)

const ALERTA_ESPERADA =
  '🔔 Esta persona necesita atención con un servicio.\n\n' +
  '👤 Ana Gómez\n' +
  `📱 +${CLIENTE}\n` +
  '💬 Hola, mi lavadora no centrifuga'

const ENV_AGENTE = ['AGENTE_WA_ENABLED', 'AGENTE_WA_MODO', 'AGENTE_WA_WHITELIST', 'AGENTE_WA_ALERTAR_TODO', 'AGENTE_WA_INTERNOS']

beforeEach(() => {
  vi.clearAllMocks()
  estado.tareas.length = 0
  estado.enviar.mockResolvedValue(undefined)
  estado.firma.mockReturnValue(true)
  estado.permitido.mockReturnValue(true)
  estado.after.mockImplementation((tarea: () => Promise<void>) => { estado.tareas.push(tarea) })
  for (const v of ENV_AGENTE) delete process.env[v]
  usarDb()
  vi.spyOn(console, 'log').mockImplementation(() => {})
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
  for (const v of ENV_AGENTE) delete process.env[v]
  vi.restoreAllMocks()
})

describe('interruptor APAGADO — el receptor se comporta exactamente como antes', () => {
  it.each([
    ['sin definir', undefined],
    ['"false"', 'false'],
    ['vacío', ''],
    ['"1" (solo "true" enciende)', '1'],
  ])('AGENTE_WA_ENABLED %s: una alerta, cero base, cero respuesta, nada programado', async (_caso, valor) => {
    if (valor !== undefined) process.env.AGENTE_WA_ENABLED = valor

    const res = await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
    // Único envío: la alerta de siempre, con el mismo texto de siempre.
    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(estado.enviar).toHaveBeenCalledWith(ALERTAS, ALERTA_ESPERADA)
    // No se toca ninguna tabla ni se programa trabajo posterior.
    expect(estado.fromEspia).not.toHaveBeenCalled()
    expect(estado.after).not.toHaveBeenCalled()
    expect(db.operaciones).toEqual([])
  })

  it('apagado: las demás variables del agente no cambian nada', async () => {
    process.env.AGENTE_WA_MODO = 'fijo'
    process.env.AGENTE_WA_WHITELIST = CLIENTE
    process.env.AGENTE_WA_ALERTAR_TODO = 'false'

    await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(estado.enviar).toHaveBeenCalledWith(ALERTAS, ALERTA_ESPERADA)
    expect(estado.fromEspia).not.toHaveBeenCalled()
    expect(estado.after).not.toHaveBeenCalled()
  })

  it('apagado: un mensaje del propio teléfono de alertas no genera alerta (como antes)', async () => {
    await POST(req(evento([texto('wamid.1', ALERTAS, 'ok')])))
    expect(estado.enviar).not.toHaveBeenCalled()
  })

  it('apagado: el status=failed se sigue registrando en el historial de la solicitud', async () => {
    usarDb({
      solicitudes_servicio: [{ id: 'sol-1', estado: 'asignada', created_at: '2026-11-20T10:00:00.000Z', cliente_telefono: CLIENTE, receptor_telefono: null }],
    })
    const res = await POST(req(evento([], [{ id: 'wamid.out', status: 'failed', recipient_id: CLIENTE, errors: [{ code: 131026, title: 'Message undeliverable' }] }])))

    expect(res.status).toBe(200)
    expect(db.filas('solicitud_eventos')).toHaveLength(1)
    expect(db.filas('solicitud_eventos')[0]).toMatchObject({
      solicitud_id: 'sol-1',
      tipo: 'mensaje_cliente',
      payload: { canal: 'whatsapp', entrega: 'failed', wamid: 'wamid.out' },
    })
  })
})

describe('interruptor ENCENDIDO — modo fijo', () => {
  beforeEach(() => {
    process.env.AGENTE_WA_ENABLED = 'true'
  })

  it('responde 200 de inmediato, manda la alerta de siempre y deja el turno para después', async () => {
    const res = await POST(req(evento([texto('wamid.1')])))

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
    // Antes de correr after(): solo la alerta, sin respuesta al cliente todavía.
    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(estado.enviar).toHaveBeenCalledWith(ALERTAS, ALERTA_ESPERADA)
    expect(estado.after).toHaveBeenCalledTimes(1)
    expect(db.filas('wa_mensajes')).toHaveLength(0)

    await correrAfter()

    expect(respuestasAlCliente()).toHaveLength(1)
    expect(respuestasAlCliente()[0][0]).toBe(CLIENTE)
    expect(respuestasAlCliente()[0][1]).toContain('asistente virtual de Baird Service')
    expect(db.filas('wa_conversaciones')).toHaveLength(1)
    expect(db.filas('wa_mensajes').filter(m => m.direccion === 'entrante')).toHaveLength(1)
    expect(db.filas('wa_mensajes').filter(m => m.direccion === 'entrante')[0]).toMatchObject({
      wamid: 'wamid.1',
      texto: 'Hola, mi lavadora no centrifuga',
    })
  })

  it('un wamid repetido (Meta reintenta el webhook) no genera segunda respuesta', async () => {
    await POST(req(evento([texto('wamid.1')])))
    await correrAfter()
    const res2 = await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(res2.status).toBe(200)
    expect(respuestasAlCliente()).toHaveLength(1)
    expect(db.filas('wa_mensajes').filter(m => m.direccion === 'entrante')).toHaveLength(1)
    // La alerta a la persona no cambia: sale en cada entrega, como antes.
    expect(alertas()).toHaveLength(2)
  })

  it('la respuesta fija sale una sola vez aunque el cliente mande varios mensajes', async () => {
    await POST(req(evento([texto('wamid.1')])))
    await correrAfter()
    await POST(req(evento([texto('wamid.2', CLIENTE, 'Es Mabe'), texto('wamid.3', CLIENTE, 'Estoy en Suba')])))
    await correrAfter()

    expect(respuestasAlCliente()).toHaveLength(1)
    expect(alertas()).toHaveLength(3)
    expect(db.filas('wa_mensajes').filter(m => m.direccion === 'entrante')).toHaveLength(3)
  })

  it('varios mensajes en un mismo webhook: una sola tarea programada y una sola respuesta', async () => {
    await POST(req(evento([texto('wamid.1'), texto('wamid.2', CLIENTE, 'Hola?')])))
    expect(estado.after).toHaveBeenCalledTimes(1)
    await correrAfter()

    expect(respuestasAlCliente()).toHaveLength(1)
    expect(alertas()).toHaveLength(2)
  })

  it('guarda el anuncio de origen y el enlace lleva la campaña', async () => {
    const referral = { source_url: 'https://fb.me/x', source_id: '120226305854810726', source_type: 'ad', headline: 'Técnico a domicilio', ctwa_clid: 'CLICK-9' }
    await POST(req(evento([texto('wamid.1', CLIENTE, 'Hola', { referral })])))
    await correrAfter()

    expect(db.filas('wa_conversaciones')[0].anuncio).toMatchObject({ source_type: 'ad', source_id: '120226305854810726', ctwa_clid: 'CLICK-9' })
    expect(respuestasAlCliente()[0][1]).toContain('utm_source=meta&utm_medium=paid_social&utm_campaign=ctwa&utm_content=120226305854810726')
  })

  it('supervisor: recibe la alerta la persona, pero el agente no le contesta', async () => {
    usarDb({ supervisores: [{ id: 'sup', whatsapp: SUPERVISOR }] })
    await POST(req(evento([texto('wamid.1', SUPERVISOR, 'ok')])))
    await correrAfter()

    expect(respuestasAlCliente()).toHaveLength(0)
    expect(alertas()).toHaveLength(1)
    expect(db.filas('wa_conversaciones')[0].tipo_contacto).toBe('supervisor')
  })

  it('el status=failed se sigue registrando igual con el agente encendido', async () => {
    usarDb({
      solicitudes_servicio: [{ id: 'sol-1', estado: 'asignada', created_at: '2026-11-20T10:00:00.000Z', cliente_telefono: '573009998877', receptor_telefono: null }],
    })
    await POST(req(evento([texto('wamid.1')], [{ id: 'wamid.out', status: 'failed', recipient_id: '573009998877', errors: [{ code: 131026, title: 'Message undeliverable' }] }])))
    await correrAfter()

    expect(db.filas('solicitud_eventos')).toHaveLength(1)
    expect(respuestasAlCliente()).toHaveLength(1)
  })

  it('la firma se sigue verificando: sin firma válida responde 401 y no hace nada', async () => {
    estado.firma.mockReturnValue(false)
    const res = await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(res.status).toBe(401)
    expect(estado.enviar).not.toHaveBeenCalled()
    expect(estado.after).not.toHaveBeenCalled()
    expect(estado.fromEspia).not.toHaveBeenCalled()

    const sinCabecera = await POST(req(evento([texto('wamid.1')]), null))
    expect(sinCabecera.status).toBe(401)
  })
})

describe('interruptor ENCENDIDO — los fallos no rompen el receptor ni la alerta', () => {
  beforeEach(() => {
    process.env.AGENTE_WA_ENABLED = 'true'
  })

  it('tablas del agente sin migrar: 200, alerta enviada, sin respuesta al cliente', async () => {
    db.tablasConError.add('wa_conversaciones')
    db.tablasConError.add('wa_mensajes')

    const res = await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(estado.enviar).toHaveBeenCalledWith(ALERTAS, ALERTA_ESPERADA)
    expect(respuestasAlCliente()).toHaveLength(0)
  })

  it('base caída (el cliente lanza): 200, alerta enviada, sin respuesta al cliente', async () => {
    db.lanzarEnFrom = true

    const res = await POST(req(evento([texto('wamid.1')])))
    await expect(correrAfter()).resolves.toBeUndefined()

    expect(res.status).toBe(200)
    expect(alertas()).toHaveLength(1)
    expect(respuestasAlCliente()).toHaveLength(0)
  })

  it('un fallo con el primer mensaje no impide atender el siguiente del mismo webhook', async () => {
    usarDb({ tecnicos: [] })
    const original = db.from
    let primera = true
    db.from = ((tabla: string) => {
      if (primera && tabla === 'supervisores') {
        primera = false
        throw new Error('corte momentáneo')
      }
      return original(tabla)
    }) as typeof db.from

    await POST(req(evento([texto('wamid.1', '573005550001', 'uno'), texto('wamid.2', '573005550002', 'dos')])))
    await correrAfter()

    expect(alertas()).toHaveLength(2)
    expect(respuestasAlCliente().map(c => c[0])).toEqual(['573005550002'])
  })

  it('Meta rechaza la respuesta fija: 200 y la alerta ya había salido', async () => {
    estado.enviar.mockImplementation(async (para: string) => {
      if (para !== ALERTAS) throw new Error('WhatsApp API error 400')
    })

    const res = await POST(req(evento([texto('wamid.1')])))
    await expect(correrAfter()).resolves.toBeUndefined()

    expect(res.status).toBe(200)
    expect(alertas()).toHaveLength(1)
    expect(db.filas('wa_conversaciones')[0].ultimo_saliente_at).toBeNull()
  })

  it('falla la alerta (ventana de 24 h cerrada con la persona): el agente responde igual', async () => {
    estado.enviar.mockImplementation(async (para: string) => {
      if (para === ALERTAS) throw new Error('131047 Re-engagement message')
    })

    const res = await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(res.status).toBe(200)
    expect(respuestasAlCliente()).toHaveLength(1)
  })

  it('si after() no está disponible, el turno corre en línea y el receptor responde 200', async () => {
    estado.after.mockImplementation(() => { throw new Error('`after` was called outside a request scope') })

    const res = await POST(req(evento([texto('wamid.1')])))

    expect(res.status).toBe(200)
    expect(alertas()).toHaveLength(1)
    expect(respuestasAlCliente()).toHaveLength(1)
  })
})

describe('AGENTE_WA_WHITELIST — prueba con lista blanca', () => {
  beforeEach(() => {
    process.env.AGENTE_WA_ENABLED = 'true'
    process.env.AGENTE_WA_WHITELIST = '+57 300 111 2233, 573004440000'
  })

  it('un teléfono fuera de la lista sigue por el camino de siempre: alerta y nada más', async () => {
    await POST(req(evento([texto('wamid.1', '573019990000', 'Hola')], [], 'Otro Cliente')))
    await correrAfter()

    expect(estado.enviar).toHaveBeenCalledTimes(1)
    expect(estado.enviar.mock.calls[0][0]).toBe(ALERTAS)
    expect(estado.fromEspia).not.toHaveBeenCalled()
    expect(estado.after).not.toHaveBeenCalled()
  })

  it('un teléfono de la lista sí recibe la respuesta fija', async () => {
    await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(alertas()).toHaveLength(1)
    expect(respuestasAlCliente()).toHaveLength(1)
    expect(respuestasAlCliente()[0][0]).toBe(CLIENTE)
  })

  it('además respeta BAIRD_TEST_PHONE_WHITELIST: si isPhoneAllowed dice no, guarda pero no envía', async () => {
    estado.permitido.mockReturnValue(false)
    await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(respuestasAlCliente()).toHaveLength(0)
    expect(db.filas('wa_mensajes').filter(m => m.direccion === 'entrante')).toHaveLength(1)
  })
})

describe('AGENTE_WA_ALERTAR_TODO=false — en modo fijo solo calla lo que no necesita a nadie', () => {
  beforeEach(() => {
    process.env.AGENTE_WA_ENABLED = 'true'
    process.env.AGENTE_WA_ALERTAR_TODO = 'false'
  })

  it('cliente nuevo: la alerta sale igual (después del turno)', async () => {
    await POST(req(evento([texto('wamid.1')])))
    expect(estado.enviar).not.toHaveBeenCalled()
    await correrAfter()

    expect(alertas()).toHaveLength(1)
    expect(alertas()[0][1]).toBe(ALERTA_ESPERADA)
    expect(respuestasAlCliente()).toHaveLength(1)
  })

  it('supervisor: sin alerta y sin respuesta', async () => {
    usarDb({ supervisores: [{ id: 'sup', whatsapp: SUPERVISOR }] })
    await POST(req(evento([texto('wamid.1', SUPERVISOR, 'ok')])))
    await correrAfter()

    expect(estado.enviar).not.toHaveBeenCalled()
  })

  it('reintento de Meta del mismo wamid: sin segunda alerta', async () => {
    await POST(req(evento([texto('wamid.1')])))
    await correrAfter()
    await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(alertas()).toHaveLength(1)
    expect(respuestasAlCliente()).toHaveLength(1)
  })

  it('si el turno falla (base caída) la alerta sale de todas formas', async () => {
    db.lanzarEnFrom = true
    const res = await POST(req(evento([texto('wamid.1')])))
    await correrAfter()

    expect(res.status).toBe(200)
    expect(alertas()).toHaveLength(1)
    expect(respuestasAlCliente()).toHaveLength(0)
  })
})
