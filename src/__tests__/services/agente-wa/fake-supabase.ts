/**
 * Supabase falso EN MEMORIA para las pruebas del agente de WhatsApp.
 *
 * Imita lo justo del query builder de supabase-js que usan
 * `src/lib/services/agente-wa/*` y el receptor: select / insert / update con
 * eq, neq, is, not(in), or(eq), order, limit, single y maybeSingle. Además
 * aplica los DOS índices únicos de la migración
 * `20261124_agente_wa_conversaciones.sql`, que es de lo que dependen la
 * deduplicación por `wamid` y la conversación única por teléfono:
 *   - wa_mensajes.wamid (los NULL no chocan)
 *   - wa_conversaciones.telefono donde estado <> 'cerrada'
 *
 * Cada consulta se resuelve en un microtask posterior, así dos turnos
 * lanzados con Promise.all se intercalan como lo harían contra la base real.
 *
 * No es un archivo de test (no termina en .test.ts): vitest no lo ejecuta.
 */

export type Fila = Record<string, unknown>

interface Resultado {
  data: unknown
  error: { code?: string; message: string } | null
}

const UNIQUE_VIOLATION = '23505'

export class FakeDb {
  tablas: Record<string, Fila[]> = {}
  /** Tablas que responden con error (simula base caída o migración sin aplicar). */
  tablasConError = new Set<string>()
  /** Si es true, `from()` lanza: simula un fallo de red del cliente. */
  lanzarEnFrom = false
  /** Bitácora de operaciones: `tabla:op`. */
  operaciones: string[] = []
  private secuencia = 0

  constructor(semilla: Record<string, Fila[]> = {}) {
    for (const [tabla, filas] of Object.entries(semilla)) this.tablas[tabla] = filas.map(f => ({ ...f }))
  }

  filas(tabla: string): Fila[] {
    return (this.tablas[tabla] ??= [])
  }

  nuevoId(): string {
    this.secuencia += 1
    return `id-${this.secuencia}`
  }

  /** Reloj monótono para `created_at`: conserva el orden de inserción. */
  nuevaMarca(): string {
    this.secuencia += 1
    return new Date(Date.UTC(2026, 0, 1) + this.secuencia * 1000).toISOString()
  }

  from = (tabla: string): Consulta => {
    if (this.lanzarEnFrom) throw new Error('fallo de red simulado')
    return new Consulta(this, tabla)
  }
}

type Filtro = (fila: Fila) => boolean

class Consulta implements PromiseLike<Resultado> {
  private op: 'select' | 'insert' | 'update' = 'select'
  private filtros: Filtro[] = []
  private carga: Fila | null = null
  private limite: number | null = null
  private orden: { columna: string; ascendente: boolean } | null = null
  private modo: 'lista' | 'single' | 'maybeSingle' = 'lista'

  constructor(private db: FakeDb, private tabla: string) {}

  select(_columnas?: string): this {
    void _columnas
    return this
  }

  insert(fila: Fila): this {
    this.op = 'insert'
    this.carga = fila
    return this
  }

  update(cambios: Fila): this {
    this.op = 'update'
    this.carga = cambios
    return this
  }

  eq(columna: string, valor: unknown): this {
    this.filtros.push(f => f[columna] === valor)
    return this
  }

  neq(columna: string, valor: unknown): this {
    this.filtros.push(f => f[columna] !== valor)
    return this
  }

  is(columna: string, valor: unknown): this {
    this.filtros.push(f => (f[columna] ?? null) === valor)
    return this
  }

  /** Solo `.not(col, 'in', '(a,b,c)')`, que es lo que usa el código. */
  not(columna: string, operador: string, valor: string): this {
    if (operador !== 'in') throw new Error(`FakeDb: not(${operador}) no soportado`)
    const lista = valor.replace(/^\(|\)$/g, '').split(',')
    this.filtros.push(f => !lista.includes(String(f[columna])))
    return this
  }

  /** Solo `col.eq.valor,col2.eq.valor2`. */
  or(expresion: string): this {
    const partes = expresion.split(',').map(p => {
      const [columna, operador, ...resto] = p.split('.')
      if (operador !== 'eq') throw new Error(`FakeDb: or(${operador}) no soportado`)
      return { columna, valor: resto.join('.') }
    })
    this.filtros.push(f => partes.some(p => String(f[p.columna] ?? '') === p.valor))
    return this
  }

  order(columna: string, opts?: { ascending?: boolean }): this {
    this.orden = { columna, ascendente: opts?.ascending ?? true }
    return this
  }

  limit(n: number): this {
    this.limite = n
    return this
  }

  single(): PromiseLike<Resultado> {
    this.modo = 'single'
    return this
  }

  maybeSingle(): PromiseLike<Resultado> {
    this.modo = 'maybeSingle'
    return this
  }

  then<A = Resultado, B = never>(
    alResolver?: ((valor: Resultado) => A | PromiseLike<A>) | null,
    alRechazar?: ((motivo: unknown) => B | PromiseLike<B>) | null,
  ): PromiseLike<A | B> {
    return Promise.resolve().then(() => this.ejecutar()).then(alResolver, alRechazar)
  }

  private ejecutar(): Resultado {
    this.db.operaciones.push(`${this.tabla}:${this.op}`)
    if (this.db.tablasConError.has(this.tabla)) {
      return { data: null, error: { code: '42P01', message: `relation "${this.tabla}" does not exist` } }
    }
    const filas = this.db.filas(this.tabla)

    if (this.op === 'insert') {
      const nueva: Fila = { id: this.db.nuevoId(), created_at: this.db.nuevaMarca(), ...this.carga }
      if (this.tabla === 'wa_mensajes') {
        if (nueva.wamid != null && filas.some(f => f.wamid === nueva.wamid)) {
          return { data: null, error: { code: UNIQUE_VIOLATION, message: 'duplicate key value violates unique constraint "idx_wa_mensajes_wamid"' } }
        }
      }
      if (this.tabla === 'wa_conversaciones') {
        const abierta = (nueva.estado ?? 'abierta') !== 'cerrada'
        if (abierta && filas.some(f => f.telefono === nueva.telefono && f.estado !== 'cerrada')) {
          return { data: null, error: { code: UNIQUE_VIOLATION, message: 'duplicate key value violates unique constraint "idx_wa_conversaciones_telefono_abierta"' } }
        }
        nueva.anuncio ??= null
        nueva.ultimo_entrante_at ??= null
        nueva.ultimo_saliente_at ??= null
      }
      filas.push(nueva)
      return this.formatear([{ ...nueva }])
    }

    let coinciden = filas.filter(f => this.filtros.every(filtro => filtro(f)))

    if (this.op === 'update') {
      for (const f of coinciden) Object.assign(f, this.carga)
      return this.formatear(coinciden.map(f => ({ ...f })))
    }

    if (this.orden) {
      const { columna, ascendente } = this.orden
      coinciden = [...coinciden].sort((a, b) => {
        const x = String(a[columna] ?? '')
        const y = String(b[columna] ?? '')
        return ascendente ? x.localeCompare(y) : y.localeCompare(x)
      })
    }
    if (this.limite != null) coinciden = coinciden.slice(0, this.limite)
    return this.formatear(coinciden.map(f => ({ ...f })))
  }

  private formatear(filas: Fila[]): Resultado {
    if (this.modo === 'lista') return { data: filas, error: null }
    if (filas.length === 0) {
      return this.modo === 'single'
        ? { data: null, error: { code: 'PGRST116', message: 'no rows' } }
        : { data: null, error: null }
    }
    return { data: filas[0], error: null }
  }
}
