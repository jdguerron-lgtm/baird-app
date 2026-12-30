'use client'

import { useMemo, useState } from 'react'
import { TIPOS_EQUIPO } from '@/types/solicitud'
import { formatCOP } from '@/lib/utils/format'
import {
  construirAdicional,
  precioTablaAdicional,
  MAX_ADICIONALES,
  type EntradaAdicional,
  type TipoAdicional,
} from '@/lib/utils/servicios-adicionales'

/**
 * Bloque "¿El cliente pidió algo más?" (2026-12-18).
 *
 * Lo usan el formulario de diagnóstico del técnico y la ficha del admin.
 * Cerrado por defecto: un botón. Cada servicio se agrega en dos toques
 * (tipo + equipo) o, si es un trabajo libre, con descripción y valor.
 *
 * Los precios que se ven aquí son una VISTA PREVIA calculada con la misma
 * regla del servidor (`construirAdicional`); el servidor siempre recalcula.
 */

export interface EntradaAdicionalForm extends EntradaAdicional {
  id: string
}

interface Props {
  value: EntradaAdicionalForm[]
  onChange: (v: EntradaAdicionalForm[]) => void
  /** `created_at` del caso (versión de la tabla de precios). */
  creadaEn: string | null | undefined
  /** Quién agrega: cambia los textos ("tu pago" vs "pago al técnico"). */
  modo: 'tecnico' | 'admin'
  disabled?: boolean
  /**
   * Lo que ya suma el caso sin estas líneas (servicio principal). Con esto el
   * bloque muestra el TOTAL de todo. `costoTecnico` es opcional.
   */
  principal?: { etiqueta: string; totalCliente: number; costoTecnico?: number } | null
  /** Texto cuando aún no se conoce el valor del servicio principal. */
  notaSinPrincipal?: string
}

const OPCIONES: { tipo: TipoAdicional; emoji: string; titulo: string }[] = [
  { tipo: 'mantenimiento', emoji: '🧼', titulo: 'Mantenimiento' },
  { tipo: 'cambio_filtro', emoji: '💧', titulo: 'Cambio de filtro' },
  { tipo: 'otro', emoji: '🔧', titulo: 'Otro trabajo' },
]

function nuevoId(): string {
  return typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : `ad-${Date.now()}`
}

export default function ServiciosAdicionalesForm({
  value, onChange, creadaEn, modo, disabled, principal, notaSinPrincipal,
}: Props) {
  const [abierto, setAbierto] = useState(false)
  const [tipo, setTipo] = useState<TipoAdicional | null>(null)
  const [equipo, setEquipo] = useState<string>('')
  const [descripcion, setDescripcion] = useState('')
  const [valor, setValor] = useState('')
  const [precio, setPrecio] = useState('')

  const ctx = useMemo(() => ({ creadaEn, agregadoPor: modo, ahora: '' }), [creadaEn, modo])
  const lineas = useMemo(
    () => value.map(e => ({ entrada: e, calc: construirAdicional(e, { ...ctx, id: e.id }) })),
    [value, ctx],
  )
  const totalCliente = lineas.reduce((s, l) => s + (l.calc.ok ? l.calc.adicional.total_cliente : 0), 0)
  const totalTecnico = lineas.reduce((s, l) => s + (l.calc.ok ? l.calc.adicional.costo_tecnico : 0), 0)

  const valorNum = parseInt(valor.replace(/[^0-9]/g, ''), 10) || 0
  const precioNum = parseInt(precio.replace(/[^0-9]/g, ''), 10) || 0
  const precioTabla = tipo && tipo !== 'otro' && equipo ? precioTablaAdicional(tipo, equipo, creadaEn) : 0
  const elegirEquipo = (eq: string) => {
    setEquipo(eq)
    const t = tipo && tipo !== 'otro' ? precioTablaAdicional(tipo, eq, creadaEn) : 0
    setPrecio(t > 0 ? t.toLocaleString('es-CO') : '')
  }
  const borrador: EntradaAdicional | null = tipo
    ? tipo === 'otro'
      ? { tipo, descripcion, costo_tecnico: valorNum }
      : { tipo, tipo_equipo: equipo, ...(precioNum > 0 ? { precio_cliente: precioNum } : {}) }
    : null
  const vista = borrador ? construirAdicional(borrador, { ...ctx, id: 'vista' }) : null
  const lleno = value.length >= MAX_ADICIONALES

  const limpiar = () => {
    setTipo(null)
    setEquipo('')
    setDescripcion('')
    setValor('')
    setPrecio('')
  }
  const agregar = () => {
    if (!borrador || !vista?.ok) return
    onChange([...value, { ...borrador, id: nuevoId() }])
    limpiar()
    setAbierto(false)
  }

  const etiquetaPago = modo === 'tecnico' ? 'Tu pago' : 'Pago al técnico'

  return (
    <div className="bg-white rounded-2xl shadow-sm border border-gray-200 p-5 mb-4">
      <h2 className="text-base font-bold text-slate-900">¿El cliente pidió algo más?</h2>
      <p className="text-xs text-gray-500 mt-0.5">
        Agrégalo aquí y queda en el mismo caso y en la misma cotización. Opcional.
      </p>

      {lineas.length > 0 && (
        <ul className="mt-3 space-y-2">
          {lineas.map(({ entrada, calc }) => (
            <li key={entrada.id} className="flex items-start justify-between gap-3 rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-semibold text-slate-900 truncate">
                  {calc.ok ? calc.adicional.descripcion : 'Servicio incompleto'}
                </p>
                {calc.ok ? (
                  <p className="text-xs text-gray-600">
                    Cliente paga ${formatCOP(calc.adicional.total_cliente)} · {etiquetaPago} ${formatCOP(calc.adicional.costo_tecnico)}
                  </p>
                ) : (
                  <p className="text-xs text-red-600">{calc.error}</p>
                )}
              </div>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(value.filter(v => v.id !== entrada.id))}
                className="shrink-0 text-xs font-semibold text-red-600 hover:text-red-700 py-1 px-2"
                aria-label="Quitar servicio adicional"
              >
                Quitar
              </button>
            </li>
          ))}
        </ul>
      )}

      {lineas.length > 0 && (
        <div className="mt-3 rounded-xl bg-slate-900 text-white px-4 py-3 text-sm">
          {principal && principal.totalCliente > 0 && (
            <div className="flex justify-between text-slate-300 text-xs mb-1">
              <span>{principal.etiqueta}</span>
              <span>${formatCOP(principal.totalCliente)}</span>
            </div>
          )}
          <div className="flex justify-between text-slate-300 text-xs">
            <span>Adicionales ({lineas.length})</span>
            <span>${formatCOP(totalCliente)}</span>
          </div>
          <div className="flex justify-between font-bold border-t border-slate-700 mt-2 pt-2">
            <span>{principal && principal.totalCliente > 0 ? 'Total de todo el caso' : 'Total de adicionales'}</span>
            <span>${formatCOP((principal?.totalCliente ?? 0) + totalCliente)}</span>
          </div>
          {(!principal || principal.costoTecnico != null) && (
            <div className="flex justify-between text-emerald-300 text-xs mt-1">
              <span>{etiquetaPago}{principal?.costoTecnico != null ? ' por todo' : ' por adicionales'}</span>
              <span>${formatCOP((principal?.costoTecnico ?? 0) + totalTecnico)}</span>
            </div>
          )}
          {(!principal || principal.totalCliente <= 0) && notaSinPrincipal && (
            <p className="text-[11px] text-slate-400 mt-1.5">{notaSinPrincipal}</p>
          )}
        </div>
      )}

      {!abierto ? (
        <button
          type="button"
          disabled={disabled || lleno}
          onClick={() => setAbierto(true)}
          className="mt-3 w-full border-2 border-dashed border-emerald-300 text-emerald-700 hover:bg-emerald-50 disabled:opacity-50 font-semibold text-sm py-3 rounded-xl"
        >
          {lleno ? `Máximo ${MAX_ADICIONALES} servicios adicionales` : '➕ Agregar servicio'}
        </button>
      ) : (
        <div className="mt-3 rounded-xl border border-emerald-200 p-3">
          <div className="grid grid-cols-3 gap-2">
            {OPCIONES.map(o => (
              <button
                key={o.tipo}
                type="button"
                onClick={() => { setTipo(o.tipo); setEquipo(''); setPrecio('') }}
                className={`rounded-xl border-2 px-2 py-3 text-xs font-semibold ${
                  tipo === o.tipo ? 'border-emerald-500 bg-emerald-50 text-emerald-800' : 'border-gray-200 text-slate-700'
                }`}
              >
                <span className="block text-lg">{o.emoji}</span>
                {o.titulo}
              </button>
            ))}
          </div>

          {(tipo === 'mantenimiento' || tipo === 'cambio_filtro') && (
            <div className="mt-3">
              <p className="text-xs font-semibold text-slate-700 mb-1.5">¿De qué equipo?</p>
              <div className="flex flex-wrap gap-1.5">
                {TIPOS_EQUIPO.map(eq => (
                  <button
                    key={eq}
                    type="button"
                    onClick={() => elegirEquipo(eq)}
                    className={`rounded-full border px-3 py-1.5 text-xs font-medium ${
                      equipo === eq ? 'border-emerald-500 bg-emerald-600 text-white' : 'border-gray-300 text-slate-700'
                    }`}
                  >
                    {eq}
                  </button>
                ))}
              </div>
              {equipo && (
                <div className="mt-3">
                  <p className="text-xs font-semibold text-slate-700 mb-1.5">
                    Precio al cliente (IVA incluido)
                    {precioTabla > 0 && (
                      <span className="font-normal text-gray-500"> · tabla ${formatCOP(precioTabla)}, puedes cambiarlo</span>
                    )}
                  </p>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm">$</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={precio}
                      onChange={e => {
                        const v = e.target.value.replace(/[^0-9]/g, '')
                        setPrecio(v ? parseInt(v, 10).toLocaleString('es-CO') : '')
                      }}
                      placeholder="Precio al cliente"
                      className="w-full border border-gray-200 rounded-xl py-2.5 pl-7 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                    />
                  </div>
                  {vista && !vista.ok && precio !== '' && (
                    <p className="text-xs text-red-600 mt-1">{vista.error}</p>
                  )}
                </div>
              )}
            </div>
          )}

          {tipo === 'otro' && (
            <div className="mt-3 space-y-2">
              <input
                type="text"
                value={descripcion}
                maxLength={140}
                onChange={e => setDescripcion(e.target.value)}
                placeholder="¿Qué trabajo es? Ej: cambio de manguera de desagüe"
                className="w-full border border-gray-200 rounded-xl py-2.5 px-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
              />
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm">$</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={valor}
                  onChange={e => {
                    const v = e.target.value.replace(/[^0-9]/g, '')
                    setValor(v ? parseInt(v, 10).toLocaleString('es-CO') : '')
                  }}
                  placeholder={modo === 'tecnico' ? '¿Cuánto quieres ganar?' : 'Pago al técnico por este trabajo'}
                  className="w-full border border-gray-200 rounded-xl py-2.5 pl-7 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500"
                />
              </div>
            </div>
          )}

          {vista?.ok && (
            <div className="mt-3 rounded-lg bg-emerald-50 px-3 py-2 text-xs text-slate-700 flex justify-between">
              <span>Cliente paga <strong>${formatCOP(vista.adicional.total_cliente)}</strong> (IVA incluido)</span>
              <span>{etiquetaPago} <strong>${formatCOP(vista.adicional.costo_tecnico)}</strong></span>
            </div>
          )}

          <div className="mt-3 flex gap-2">
            <button
              type="button"
              onClick={() => { limpiar(); setAbierto(false) }}
              className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-700 font-medium py-2.5 rounded-xl text-sm"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={!vista?.ok}
              onClick={agregar}
              className="flex-1 bg-emerald-600 hover:bg-emerald-700 disabled:bg-gray-300 text-white font-bold py-2.5 rounded-xl text-sm"
            >
              Agregar
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
