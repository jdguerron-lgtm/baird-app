'use client'

import { useMemo, useState } from 'react'
import { supabase } from '@/lib/supabase'
import { formatCOP } from '@/lib/utils/format'
import { ESTADOS_TERMINALES } from '@/lib/constants/estados'
import ServiciosAdicionalesForm, { type EntradaAdicionalForm } from '@/components/servicios/ServiciosAdicionalesForm'
import { leerAdicionales, totalesAdicionales, type ServicioAdicional } from '@/lib/utils/servicios-adicionales'

/**
 * Bloque "➕ Servicios adicionales" de la ficha admin (2026-12-18).
 *
 * Lista lo que el cliente pidió de más en el mismo caso y deja agregar o
 * quitar. Solo particular con cotización. Guardar llama a
 * POST /api/admin/servicios-adicionales, que recalcula el total, ajusta el
 * pago del técnico y, si el total cambió, le pide al cliente que lo apruebe.
 */

interface Props {
  solicitudId: string
  estado: string
  esGarantia: boolean
  cotizacion: unknown
  creadaEn: string | null | undefined
  soloLectura: boolean
  onGuardado: (cambios: { cotizacion: unknown; estado: string; pago_tecnico: number }) => void
}

export default function ServiciosAdicionalesAdmin({
  solicitudId, estado, esGarantia, cotizacion, creadaEn, soloLectura, onGuardado,
}: Props) {
  const guardadas = useMemo(() => leerAdicionales(cotizacion), [cotizacion])
  const [quitar, setQuitar] = useState<Set<string>>(new Set())
  const [nuevas, setNuevas] = useState<EntradaAdicionalForm[]>([])
  const [guardando, setGuardando] = useState(false)
  const [resultado, setResultado] = useState<{ ok: boolean; mensaje: string } | null>(null)

  const cot = cotizacion as { token?: string; pendiente_precio?: boolean; total?: number } | null
  if (esGarantia || !cot?.token) return null
  const cerrado = ESTADOS_TERMINALES.has(estado)
  if (cerrado && guardadas.length === 0) return null

  const editable = !soloLectura && !cerrado
  const hayCambios = quitar.size > 0 || nuevas.length > 0
  const sinPrecio = cot.pendiente_precio === true
  // Lo que queda del caso sin las líneas nuevas: total actual menos lo que se marcó para quitar.
  const totalQueQueda = (typeof cot.total === 'number' ? cot.total : 0)
    - totalesAdicionales(guardadas.filter(a => quitar.has(a.id))).totalCliente

  const guardar = async () => {
    if (!hayCambios) return
    if (!sinPrecio && !window.confirm(
      'Al guardar cambia el total del servicio.\n\n' +
      'Se le envía un WhatsApp al cliente con el nuevo valor para que lo apruebe (estado → Cotización enviada).',
    )) return
    setGuardando(true)
    setResultado(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setResultado({ ok: false, mensaje: 'Sesión expirada — vuelve a iniciar sesión.' })
        return
      }
      const lista = [
        ...guardadas.filter(a => !quitar.has(a.id)).map(a => ({ id: a.id, tipo: a.tipo })),
        ...nuevas.map(({ id: _id, ...resto }) => resto),
      ]
      const res = await fetch('/api/admin/servicios-adicionales', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ id: solicitudId, adicionales: lista }),
      })
      const data = await res.json()
      if (!res.ok) {
        setResultado({ ok: false, mensaje: data.error || 'No se pudo guardar.' })
        return
      }
      onGuardado({ cotizacion: data.cotizacion, estado: data.estado, pago_tecnico: data.pago_tecnico })
      setQuitar(new Set())
      setNuevas([])
      setResultado({
        ok: true,
        mensaje: data.pendiente_precio
          ? 'Guardado. Se sumará al total cuando fijes los precios de la cotización.'
          : data.whatsapp_enviado
            ? 'Guardado. El cliente recibió el nuevo valor por WhatsApp para aprobarlo.'
            : `Guardado, pero el WhatsApp al cliente no salió${data.whatsapp_error ? ` (${data.whatsapp_error})` : ''}.`,
      })
    } catch (e) {
      setResultado({ ok: false, mensaje: e instanceof Error ? e.message : 'Error de conexión.' })
    } finally {
      setGuardando(false)
    }
  }

  const fila = (a: ServicioAdicional) => {
    const marcada = quitar.has(a.id)
    return (
      <li key={a.id} className={`flex items-start justify-between gap-3 rounded-lg border px-3 py-2 ${marcada ? 'bg-red-50 border-red-200' : 'bg-gray-50 border-gray-200'}`}>
        <div className="min-w-0">
          <p className={`text-sm font-semibold text-slate-900 ${marcada ? 'line-through' : ''}`}>{a.descripcion}</p>
          <p className="text-xs text-gray-600">
            Cliente ${formatCOP(a.total_cliente)} · Técnico ${formatCOP(a.costo_tecnico)} · Baird ${formatCOP(a.margen_baird)}
            {a.precio_tabla ? ` · tabla $${formatCOP(a.precio_tabla)}` : ''}
          </p>
          <p className="text-[11px] text-gray-400">
            Agregado por {a.agregado_por === 'tecnico' ? 'el técnico' : a.agregado_por}
          </p>
        </div>
        {editable && (
          <button
            type="button"
            onClick={() => setQuitar(prev => {
              const s = new Set(prev)
              if (s.has(a.id)) s.delete(a.id); else s.add(a.id)
              return s
            })}
            className="shrink-0 text-xs font-semibold text-red-600 hover:text-red-700 py-1 px-2"
          >
            {marcada ? 'Deshacer' : 'Quitar'}
          </button>
        )}
      </li>
    )
  }

  return (
    <div className="mt-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
      <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
        ➕ Servicios adicionales en este caso
      </h2>
      <p className="text-xs text-gray-500 mb-3">
        Lo que el cliente pidió de más (otro mantenimiento, cambio de filtro, un trabajo extra). Queda en el
        mismo caso: se suma al total del cliente y al pago del técnico.
        {sinPrecio && ' Esta cotización aún no tiene precio: lo que agregues se suma cuando lo fijes.'}
      </p>

      {guardadas.length > 0 ? (
        <ul className="space-y-2 mb-3">{guardadas.map(fila)}</ul>
      ) : (
        <p className="text-sm text-gray-400 mb-3">Este caso no tiene servicios adicionales.</p>
      )}

      {editable && (
        <>
          <ServiciosAdicionalesForm
            value={nuevas}
            onChange={setNuevas}
            creadaEn={creadaEn}
            modo="admin"
            disabled={guardando}
            principal={sinPrecio ? null : { etiqueta: 'Lo que ya tiene el caso', totalCliente: Math.max(0, totalQueQueda) }}
            notaSinPrincipal="Esta cotización aún no tiene precio: el total sale cuando lo fijes."
          />
          {hayCambios && (
            <button
              type="button"
              onClick={guardar}
              disabled={guardando}
              className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50"
            >
              {guardando ? 'Guardando...' : sinPrecio ? 'Guardar' : 'Guardar y avisar al cliente'}
            </button>
          )}
        </>
      )}

      {resultado && (
        <div className={`mt-3 rounded-lg p-3 text-sm ${resultado.ok ? 'bg-green-50 border border-green-200 text-green-900' : 'bg-amber-50 border border-amber-200 text-amber-900'}`}>
          {resultado.ok ? '✅ ' : '⚠️ '}{resultado.mensaje}
        </div>
      )}
    </div>
  )
}
