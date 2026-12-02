import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import {
  agenteAtiende,
  agenteHabilitado,
  alertarTodo,
  enListaBlancaAgente,
  modoAgente,
  telefonosInternos,
} from '@/lib/services/agente-wa/config'

const VARIABLES = [
  'AGENTE_WA_ENABLED',
  'AGENTE_WA_MODO',
  'AGENTE_WA_WHITELIST',
  'AGENTE_WA_ALERTAR_TODO',
  'AGENTE_WA_INTERNOS',
  'WHATSAPP_ALERT_PHONE',
]

function limpiar() {
  for (const v of VARIABLES) delete process.env[v]
}

beforeEach(limpiar)
afterEach(limpiar)

describe('AGENTE_WA_ENABLED', () => {
  it('apagado por defecto y con cualquier valor que no sea "true"', () => {
    expect(agenteHabilitado()).toBe(false)
    for (const valor of ['false', '', '0', '1', 'si', 'yes', 'on', 'verdadero']) {
      process.env.AGENTE_WA_ENABLED = valor
      expect(agenteHabilitado()).toBe(false)
    }
  })

  it('solo "true" lo enciende (sin importar mayúsculas ni espacios)', () => {
    for (const valor of ['true', 'TRUE', ' true ']) {
      process.env.AGENTE_WA_ENABLED = valor
      expect(agenteHabilitado()).toBe(true)
    }
  })
})

describe('AGENTE_WA_MODO', () => {
  it('"fijo" por defecto y sin avisos', () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(modoAgente()).toBe('fijo')
    process.env.AGENTE_WA_MODO = 'fijo'
    expect(modoAgente()).toBe('fijo')
    expect(aviso).not.toHaveBeenCalled()
    aviso.mockRestore()
  })

  it('un modo que no existe cae a "fijo" y lo avisa', () => {
    const aviso = vi.spyOn(console, 'warn').mockImplementation(() => {})
    process.env.AGENTE_WA_MODO = 'ia'
    expect(modoAgente()).toBe('fijo')
    expect(aviso).toHaveBeenCalledTimes(1)
    aviso.mockRestore()
  })
})

describe('AGENTE_WA_WHITELIST', () => {
  it('vacía o sin definir: todos', () => {
    expect(enListaBlancaAgente('573001112233')).toBe(true)
    process.env.AGENTE_WA_WHITELIST = '  '
    expect(enListaBlancaAgente('573001112233')).toBe(true)
    process.env.AGENTE_WA_WHITELIST = ' , ,'
    expect(enListaBlancaAgente('573001112233')).toBe(true)
  })

  it('con valor: solo esos números, en cualquier formato', () => {
    process.env.AGENTE_WA_WHITELIST = '+57 300 111 2233, 3004445566'
    expect(enListaBlancaAgente('573001112233')).toBe(true)
    expect(enListaBlancaAgente('573004445566')).toBe(true)
    expect(enListaBlancaAgente('573009998877')).toBe(false)
  })
})

describe('agenteAtiende', () => {
  it('apagado: nunca, aunque el número esté en la lista', () => {
    process.env.AGENTE_WA_WHITELIST = '573001112233'
    expect(agenteAtiende('573001112233')).toBe(false)
  })

  it('encendido: sí, salvo que la lista blanca lo excluya', () => {
    process.env.AGENTE_WA_ENABLED = 'true'
    expect(agenteAtiende('573001112233')).toBe(true)
    process.env.AGENTE_WA_WHITELIST = '573004445566'
    expect(agenteAtiende('573001112233')).toBe(false)
    expect(agenteAtiende('573004445566')).toBe(true)
  })

  it('un remitente que no es un teléfono en texto devuelve false sin lanzar', () => {
    process.env.AGENTE_WA_ENABLED = 'true'
    for (const raro of [undefined, null, '', 'sin-digitos', 573001112233, {}, []]) {
      expect(agenteAtiende(raro)).toBe(false)
    }
  })
})

describe('AGENTE_WA_ALERTAR_TODO', () => {
  it('encendido por defecto; solo "false" lo reduce', () => {
    expect(alertarTodo()).toBe(true)
    for (const valor of ['true', '', '0', 'no']) {
      process.env.AGENTE_WA_ALERTAR_TODO = valor
      expect(alertarTodo()).toBe(true)
    }
    process.env.AGENTE_WA_ALERTAR_TODO = ' FALSE '
    expect(alertarTodo()).toBe(false)
  })
})

describe('telefonosInternos', () => {
  it('por defecto: el teléfono de alertas, que es también la línea de atención', () => {
    expect([...telefonosInternos()]).toEqual(['573153019192'])
  })

  it('suma WHATSAPP_ALERT_PHONE y AGENTE_WA_INTERNOS sin perder la línea de atención', () => {
    process.env.WHATSAPP_ALERT_PHONE = '573009990000'
    process.env.AGENTE_WA_INTERNOS = '3008880000,, +57 300 777 0000'
    expect(telefonosInternos()).toEqual(new Set(['573009990000', '573153019192', '573008880000', '573007770000']))
  })
})
