import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { FakeDb } from './fake-supabase'

// El enrutador decide con consultas a la base, nunca con IA. Estas pruebas
// fijan los cinco tipos de remitente y el orden de precedencia.

const estado = vi.hoisted(() => ({ db: null as unknown as { from: (t: string) => unknown } }))

vi.mock('@/lib/supabase-admin', () => ({
  supabaseAdmin: { from: (tabla: string) => estado.db.from(tabla) },
}))

import { clasificarRemitente } from '@/lib/services/agente-wa/enrutador'

const CLIENTE = '573001112233'
const RECEPTOR = '573004445566'
const TECNICO = '573107778899'
const SUPERVISOR = '573201234567'
const ALERTAS = '573153019192'

function solicitud(extra: Record<string, unknown> = {}) {
  return {
    id: 'sol-1',
    estado: 'asignada',
    created_at: '2026-11-20T10:00:00.000Z',
    cliente_telefono: CLIENTE,
    cliente_token: 'tok-cliente',
    receptor_nombre: null,
    receptor_telefono: null,
    receptor_acepto_at: null,
    ...extra,
  }
}

function usarDb(semilla: Record<string, Record<string, unknown>[]> = {}): FakeDb {
  const db = new FakeDb({ supervisores: [], tecnicos: [], solicitudes_servicio: [], ...semilla })
  estado.db = db
  return db
}

describe('clasificarRemitente — los cinco tipos', () => {
  beforeEach(() => {
    delete process.env.WHATSAPP_ALERT_PHONE
    delete process.env.AGENTE_WA_INTERNOS
  })
  afterEach(() => {
    delete process.env.WHATSAPP_ALERT_PHONE
    delete process.env.AGENTE_WA_INTERNOS
  })

  it('interno: el teléfono de alertas, sin consultar la base', async () => {
    const db = usarDb()
    const c = await clasificarRemitente(ALERTAS)
    expect(c.tipo).toBe('interno')
    expect(db.operaciones).toEqual([])
  })

  it('interno: WHATSAPP_ALERT_PHONE y la lista AGENTE_WA_INTERNOS', async () => {
    usarDb()
    process.env.WHATSAPP_ALERT_PHONE = '573009990000'
    process.env.AGENTE_WA_INTERNOS = '+57 300 888 0000, 573007770000'
    expect((await clasificarRemitente('573009990000')).tipo).toBe('interno')
    expect((await clasificarRemitente('573008880000')).tipo).toBe('interno')
    expect((await clasificarRemitente('573007770000')).tipo).toBe('interno')
    // La línea de atención humana sigue siendo interna aunque cambie la de alertas.
    expect((await clasificarRemitente(ALERTAS)).tipo).toBe('interno')
  })

  it('supervisor: su teléfono está en supervisores.whatsapp', async () => {
    usarDb({ supervisores: [{ id: 'sup-1', whatsapp: SUPERVISOR, activo: true }] })
    expect((await clasificarRemitente(SUPERVISOR)).tipo).toBe('supervisor')
  })

  it('supervisor inactivo también cuenta (lo conservador es no responderle)', async () => {
    usarDb({ supervisores: [{ id: 'sup-1', whatsapp: SUPERVISOR, activo: false }] })
    expect((await clasificarRemitente(SUPERVISOR)).tipo).toBe('supervisor')
  })

  it('técnico: su teléfono está en tecnicos.whatsapp, con su portal', async () => {
    usarDb({ tecnicos: [{ id: 'tec-1', whatsapp: TECNICO, portal_token: 'portal-abc' }] })
    const c = await clasificarRemitente(TECNICO)
    expect(c.tipo).toBe('tecnico')
    expect(c.tecnico).toEqual({ id: 'tec-1', portalToken: 'portal-abc' })
  })

  it('técnico sin portal todavía: portalToken null', async () => {
    usarDb({ tecnicos: [{ id: 'tec-2', whatsapp: TECNICO, portal_token: null }] })
    const c = await clasificarRemitente(TECNICO)
    expect(c.tipo).toBe('tecnico')
    expect(c.tecnico?.portalToken).toBeNull()
  })

  it('cliente con servicio en curso: titular de una solicitud no terminal, con enlace', async () => {
    usarDb({ solicitudes_servicio: [solicitud()] })
    const c = await clasificarRemitente(CLIENTE)
    expect(c.tipo).toBe('cliente_con_servicio')
    expect(c.servicio).toEqual({ solicitudId: 'sol-1', estado: 'asignada', rol: 'titular', tokenEnlace: 'tok-cliente' })
  })

  it('cliente con servicio en curso: receptor que YA aceptó recibe el enlace (se le espejan plantillas con ese botón)', async () => {
    usarDb({
      solicitudes_servicio: [solicitud({
        receptor_nombre: 'Rosa Pérez',
        receptor_telefono: RECEPTOR,
        receptor_acepto_at: '2026-11-21T15:00:00.000Z',
      })],
    })
    const c = await clasificarRemitente(RECEPTOR)
    expect(c.tipo).toBe('cliente_con_servicio')
    expect(c.servicio?.rol).toBe('receptor')
    expect(c.servicio?.tokenEnlace).toBe('tok-cliente')
  })

  it('cliente con servicio en curso: receptor que NO ha aceptado va sin enlace', async () => {
    usarDb({
      solicitudes_servicio: [solicitud({
        receptor_nombre: 'Rosa Pérez',
        receptor_telefono: RECEPTOR,
        receptor_acepto_at: null,
      })],
    })
    const c = await clasificarRemitente(RECEPTOR)
    expect(c.tipo).toBe('cliente_con_servicio')
    expect(c.servicio?.rol).toBe('receptor')
    expect(c.servicio?.tokenEnlace).toBeNull()
  })

  it('cliente nuevo: no aparece en ninguna tabla', async () => {
    usarDb()
    expect(await clasificarRemitente('573019998877')).toEqual({ tipo: 'cliente_nuevo', telefono: '573019998877' })
  })

  it('cliente nuevo: sus solicitudes ya están en estado terminal', async () => {
    usarDb({
      solicitudes_servicio: [
        solicitud({ id: 'sol-a', estado: 'completada' }),
        solicitud({ id: 'sol-b', estado: 'cancelada' }),
        solicitud({ id: 'sol-c', estado: 'sin_agendar' }),
      ],
    })
    expect((await clasificarRemitente(CLIENTE)).tipo).toBe('cliente_nuevo')
  })

  it('con varias solicitudes abiertas toma la más reciente', async () => {
    usarDb({
      solicitudes_servicio: [
        solicitud({ id: 'vieja', created_at: '2026-10-01T10:00:00.000Z', cliente_token: 'tok-viejo' }),
        solicitud({ id: 'nueva', created_at: '2026-11-22T10:00:00.000Z', cliente_token: 'tok-nuevo' }),
      ],
    })
    const c = await clasificarRemitente(CLIENTE)
    expect(c.servicio?.solicitudId).toBe('nueva')
    expect(c.servicio?.tokenEnlace).toBe('tok-nuevo')
  })
})

describe('clasificarRemitente — precedencia y normalización', () => {
  it('supervisor gana sobre técnico y sobre cliente con servicio', async () => {
    usarDb({
      supervisores: [{ id: 'sup-1', whatsapp: CLIENTE }],
      tecnicos: [{ id: 'tec-1', whatsapp: CLIENTE, portal_token: 'p' }],
      solicitudes_servicio: [solicitud()],
    })
    expect((await clasificarRemitente(CLIENTE)).tipo).toBe('supervisor')
  })

  it('técnico gana sobre cliente con servicio', async () => {
    usarDb({
      tecnicos: [{ id: 'tec-1', whatsapp: CLIENTE, portal_token: 'p' }],
      solicitudes_servicio: [solicitud()],
    })
    expect((await clasificarRemitente(CLIENTE)).tipo).toBe('tecnico')
  })

  it('normaliza el teléfono con phoneToDigits antes de comparar', async () => {
    usarDb({ tecnicos: [{ id: 'tec-1', whatsapp: TECNICO, portal_token: 'p' }] })
    expect((await clasificarRemitente('+57 310 777 8899')).tipo).toBe('tecnico')
    expect((await clasificarRemitente('3107778899')).telefono).toBe(TECNICO)
  })

  it('sin teléfono lanza', async () => {
    usarDb()
    await expect(clasificarRemitente('')).rejects.toThrow('sin teléfono')
  })
})

describe('clasificarRemitente — fallo de base', () => {
  it.each(['supervisores', 'tecnicos', 'solicitudes_servicio'])(
    'si falla la consulta a %s lanza (no adivina el tipo)',
    async (tabla) => {
      const db = usarDb({ solicitudes_servicio: [solicitud()] })
      db.tablasConError.add(tabla)
      await expect(clasificarRemitente(CLIENTE)).rejects.toThrow(tabla)
    },
  )
})
