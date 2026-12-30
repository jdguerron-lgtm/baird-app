'use client'

import { useEffect, useState, useCallback } from 'react'
import { useParams } from 'next/navigation'
import Link from 'next/link'
import Image from 'next/image'
import { supabase } from '@/lib/supabase'
import { TIPO_A_ESPECIALIDAD } from '@/lib/constants/especialidades'
import { ESTADO_ESTILOS, ESTADO_LABELS, NOTIF_ESTILOS, ESTADOS_VALIDOS } from '@/lib/constants/estados'
import { formatCOP } from '@/lib/utils/format'
import { phoneToDigits, isMobileColombiano } from '@/lib/utils/phone'
import { PAGO_MINIMO_TECNICO_GARANTIA, calcularTarifaMABE, type ComplejidadServicio } from '@/lib/constants/tarifas/mabe'
import { cityTokenForMatch, normalizeForMatch } from '@/lib/utils/format'
import { TIPOS_EQUIPO, precioClienteServicio, type ChecklistServicio } from '@/types/solicitud'
import { FRANJAS_HORARIO } from '@/lib/constants/franjas'
import { rangoFechaVisita, validarFechaVisita } from '@/lib/utils/fecha-visita'
import { useFranjasLlenas } from '@/hooks/useFranjasLlenas'
import BadgePagoCliente, { ProgresoPagoCliente } from '@/components/ui/BadgePagoCliente'
import { etapaPagoCliente, descuentoClienteParaCobro, faltanteCobroCliente, type SolicitudParaEtapaPago } from '@/lib/constants/pago-cliente'
import { descuentoDeSolicitud, describirDescuento } from '@/lib/constants/descuentos'
import { codigoServicio } from '@/lib/utils/facturacion'
import { labelRelacionReceptor } from '@/lib/utils/receptor'
import { ESTADO_AUXILIAR_LABELS, type AuxiliarRow, type EstadoVerificacionAuxiliar } from '@/lib/utils/equipo'
import { useRolAdmin } from '@/components/admin/RolAdminContext'
import MediaEvidencia from '@/components/ui/MediaEvidencia'
import EvidenciaAdminSeccion from '@/components/admin/EvidenciaAdminSeccion'
import PagoExternoForm from '@/components/admin/PagoExternoForm'
import { esEventoEvidenciaAdmin, archivosDeEvento, contarArchivosEvidenciaAdmin } from '@/lib/utils/evidencia-admin'
import FacturacionSolicitud from '@/components/admin/FacturacionSolicitud'
import BonoGarantiaResumen from '@/components/admin/BonoGarantiaResumen'
import CambiarTecnicoAdmin from '@/components/admin/CambiarTecnicoAdmin'
import AvisoDuplicadosCliente from '@/components/admin/AvisoDuplicadosCliente'
import CotizacionClienteResumen from '@/components/admin/CotizacionClienteResumen'
import ServiciosAdicionalesAdmin from '@/components/admin/ServiciosAdicionalesAdmin'
import { puedeCambiarTecnico } from '@/lib/utils/cambiar-tecnico'
import { ESTADOS_PAUSA_REPUESTO, resumenBonoGarantia, type SolicitudBono } from '@/lib/utils/bono-garantia'
import type { FacturacionEstado } from '@/types/solicitud'

interface Solicitud {
  id: string
  cliente_nombre: string
  cliente_telefono: string
  direccion: string
  ciudad_pueblo: string
  zona_servicio: string
  tipo_equipo: string
  marca_equipo: string
  tipo_solicitud: string
  novedades_equipo: string
  es_garantia: boolean
  numero_serie_factura: string
  pago_tecnico: number
  horario_visita_1: string
  horario_visita_2: string
  horario_confirmado: string | null
  estado: string
  tecnico_asignado_id: string | null
  // Técnico de preferencia elegido por el cliente en /solicitar (2026-10-15).
  // La primera oferta fue solo a él; los reenvíos van a todos.
  tecnico_preferido_id?: string | null
  created_at: string
  cliente_token: string | null
  horario_confirmado_at: string | null
  reagendamientos_count: number | null
  ultimo_reagendado_at: string | null
  // Capa paralela de pago (solo particular) — ver lib/constants/pago-cliente.ts
  anticipo_pagado_at: string | null
  abono_pagado_at: string | null
  saldo_pagado_at: string | null
  monto_pagado_online: number | null
  ultimo_pago_at: string | null
  // Receptor del servicio (2026-10-13) — persona distinta del titular que
  // recibe al técnico y sigue el flujo en paralelo tras aceptar T&C.
  receptor_nombre?: string | null
  receptor_telefono?: string | null
  receptor_relacion?: string | null
  receptor_registrado_at?: string | null
  receptor_acepto_at?: string | null
  // Equipo que visita (2026-10-13): ids de tecnico_auxiliares que acompañan
  // al técnico en este servicio. Se resuelven vía GET /api/admin/auxiliares.
  auxiliares_ids?: string[] | null
  // Confirmación de visita por el técnico (2026-10-22, mig 20261022).
  fecha_visita_at?: string | null
  visita_confirmada_at?: string | null
  visita_confirmada_por?: 'tecnico' | 'aceptacion' | 'admin' | null
  tecnico_liberado_count?: number | null
  // Seguimiento de facturación (2026-10-22, mig 20261022_facturacion_estado).
  facturacion_estado?: FacturacionEstado | null
  factura_numero?: string | null
  facturada_at?: string | null
  facturada_por?: string | null
  facturacion_nota?: string | null
}

interface Tecnico {
  id: string
  nombre_completo: string
  whatsapp: string
  ciudad_pueblo: string
  ciudades_cobertura?: string[] | null
  estado_verificacion: string
  especialidades: string[]
}

/**
 * Cobertura efectiva de un técnico — espejo exacto de `notificarTecnicos`
 * (whatsapp.service.ts): `ciudades_cobertura` si tiene, si no `ciudad_pueblo`.
 */
function coberturaTecnico(t: { ciudad_pueblo?: string | null; ciudades_cobertura?: string[] | null }): string[] {
  return Array.isArray(t.ciudades_cobertura) && t.ciudades_cobertura.length > 0
    ? t.ciudades_cobertura
    : [t.ciudad_pueblo ?? '']
}

/**
 * ¿El técnico cubre la ciudad de la solicitud? Mismo criterio que el motor
 * real: token de ciudad sin tildes/mayúsculas a ambos lados, `includes`
 * bidireccional. Antes el panel hacía `ilike` sobre `ciudad_pueblo`, que es
 * sensible a tildes ("BOGOTA" ≠ "Bogotá") e ignoraba `ciudades_cobertura` —
 * mostraba como "no habilitados" a técnicos que SÍ habían sido notificados.
 */
function tecnicoCubreCiudad(
  t: { ciudad_pueblo?: string | null; ciudades_cobertura?: string[] | null },
  ciudadSolicitud: string | null | undefined,
): boolean {
  const ciudadNorm = cityTokenForMatch(ciudadSolicitud ?? '')
  if (!ciudadNorm) return true
  const tokens = coberturaTecnico(t).map(c => cityTokenForMatch(c ?? '')).filter(Boolean)
  if (tokens.length === 0) return false
  return tokens.some(tc => tc.includes(ciudadNorm) || ciudadNorm.includes(tc))
}

interface Notificacion {
  id: string
  tecnico_id: string
  estado: string
  enviado_at: string
  respondido_at: string | null
  tecnico_nombre?: string
}

interface Evidencia {
  id: string
  fotos: string[]
  checklist: ChecklistServicio
  firma_url: string | null
  gps_lat: number | null
  gps_lng: number | null
  completado_at: string
  confirmado: boolean | null
  confirmado_at: string | null
  cliente_comentario: string | null
  oath_firma: string | null
  oath_firmado_at: string | null
}

interface MatchDiagnostic {
  step: string
  status: 'pass' | 'fail' | 'warn'
  detail: string
}

// Fila de solicitud_eventos (audit log append-only). Se parte en dos vistas:
//   - Notas (tipo='nota_admin'): payload.origen='nota_manual' → nota escrita
//     por el admin; payload.campos_modificados → audit de edición de campos;
//     actor='sistema' → avisos automáticos (p.ej. 0 técnicos notificados).
//   - Historial de estados (resto de tipos con estado_previo ≠ estado_nuevo):
//     'cambio_estado' (flujo, actor inferido), 'cambio_estado_admin' (manual),
//     'cancelacion', 'reagendamiento*', etc.
interface EventoSolicitud {
  id: number
  tipo: string
  estado_previo: string | null
  estado_nuevo: string | null
  actor: string | null
  motivo: string | null
  payload: Record<string, unknown> | null
  ocurrido_at: string
}

// Badge de actor para el historial de estados. Valores fuera del mapa
// (p.ej. el email del admin en notas) se muestran como admin con ese texto.
const ACTOR_BADGES: Record<string, { label: string; clase: string }> = {
  cliente: { label: '👤 Cliente', clase: 'bg-blue-50 text-blue-700 border-blue-200' },
  tecnico: { label: '🔧 Técnico', clase: 'bg-green-50 text-green-700 border-green-200' },
  admin: { label: '🛡️ Admin', clase: 'bg-purple-50 text-purple-700 border-purple-200' },
  supervisor: { label: '👁️ Supervisor', clase: 'bg-sky-50 text-sky-700 border-sky-200' },
  sistema: { label: '⚙️ Sistema', clase: 'bg-gray-100 text-gray-600 border-gray-200' },
}

function actorBadge(actor: string | null): { label: string; clase: string } {
  if (!actor) return ACTOR_BADGES.sistema
  return ACTOR_BADGES[actor] ?? { label: `🛡️ ${actor}`, clase: ACTOR_BADGES.admin.clase }
}

/** "lunes, 6 de mayo" para preview del calendario (YYYY-MM-DD). Solo display. */
function formatFechaLargaLocal(ymd: string): string {
  if (!ymd) return ''
  const d = new Date(ymd + 'T12:00:00')
  return d.toLocaleDateString('es-CO', { weekday: 'long', day: 'numeric', month: 'long' })
}

export default function SolicitudDetalle() {
  const params = useParams()
  const id = params.id as string
  // Rol lectura (logística): se ocultan los controles de edición. El bloqueo
  // real lo hacen el server (verificarAdmin) y el guard de soloLectura.ts.
  const { soloLectura } = useRolAdmin()

  const [solicitud, setSolicitud] = useState<Solicitud | null>(null)
  const [tecnicoAsignado, setTecnicoAsignado] = useState<Tecnico | null>(null)
  // Confirmación de visita (2026-10-22): "Confirmada por llamada" / "Liberar técnico y reofertar".
  const [procesandoVisita, setProcesandoVisita] = useState(false)
  const [resultadoVisita, setResultadoVisita] = useState<{ ok: boolean; mensaje: string } | null>(null)
  // Nombre del técnico de preferencia elegido por el cliente (si lo hubo)
  const [tecnicoPreferidoNombre, setTecnicoPreferidoNombre] = useState<string | null>(null)
  // Auxiliares del técnico asignado (equipo que visita, 2026-10-13).
  const [auxiliaresTecnico, setAuxiliaresTecnico] = useState<AuxiliarRow[]>([])
  const [notificaciones, setNotificaciones] = useState<Notificacion[]>([])
  const [diagnostics, setDiagnostics] = useState<MatchDiagnostic[]>([])
  const [candidatos, setCandidatos] = useState<Tecnico[]>([])
  const [evidencia, setEvidencia] = useState<Evidencia | null>(null)
  const [cargando, setCargando] = useState(true)
  const [reenvioResult, setReenvioResult] = useState<Record<string, unknown> | null>(null)
  const [reenviando, setReenviando] = useState(false)
  // Invitación dirigida (2026-10-22): candidatos a los que el admin puede
  // mandar la oferta solo a uno. '' = todos los candidatos (comportamiento
  // histórico). Se cargan de GET /api/admin/candidatos-oferta (incluye los
  // perfiles ocultos al cliente).
  const [candidatosOferta, setCandidatosOferta] = useState<Array<{ id: string; nombre: string; especialidades: string[] }>>([])
  const [destinoOferta, setDestinoOferta] = useState<string>('')
  const [editando, setEditando] = useState(false)
  const [edicionDireccion, setEdicionDireccion] = useState('')
  const [edicionCiudad, setEdicionCiudad] = useState('')
  const [edicionZona, setEdicionZona] = useState('')
  const [edicionTipoEquipo, setEdicionTipoEquipo] = useState('')
  const [edicionMarca, setEdicionMarca] = useState('')
  const [edicionTelefono, setEdicionTelefono] = useState('')
  const [edicionMotivo, setEdicionMotivo] = useState('')
  const [guardandoEdicion, setGuardandoEdicion] = useState(false)
  const [errorEdicion, setErrorEdicion] = useState<string | null>(null)
  const [exportando, setExportando] = useState(false)
  const [errorExport, setErrorExport] = useState<string | null>(null)
  const [reenviandoUltimo, setReenviandoUltimo] = useState(false)
  const [ultimoResult, setUltimoResult] = useState<Record<string, unknown> | null>(null)
  const [estadoSeleccionado, setEstadoSeleccionado] = useState('')
  const [motivoEstado, setMotivoEstado] = useState('')
  const [cambiandoEstado, setCambiandoEstado] = useState(false)
  const [resultadoEstado, setResultadoEstado] = useState<{ ok: boolean; mensaje: string } | null>(null)
  const [nuevoValorInput, setNuevoValorInput] = useState('')
  const [motivoValor, setMotivoValor] = useState('')
  const [actualizandoValor, setActualizandoValor] = useState(false)
  const [descargandoFicha, setDescargandoFicha] = useState(false)
  const [errorFicha, setErrorFicha] = useState<string | null>(null)
  // Repuestos ESPECIFICADOS (con SKU, no cancelados) de esta solicitud. Sin
  // ninguno, el pedido a supervisores queda bloqueado (regla 2026-10-08).
  const [repuestosRegistrados, setRepuestosRegistrados] = useState<
    Array<{ sku: string; descripcion: string | null; cantidad: number | null; estado: string | null }>
  >([])

  useEffect(() => {
    let activo = true
    supabase
      .from('repuestos_pendientes')
      .select('sku, descripcion, cantidad, estado')
      .eq('solicitud_id', id)
      .neq('estado', 'cancelado')
      .order('solicitado_at', { ascending: true })
      .then(({ data }) => {
        if (!activo) return
        setRepuestosRegistrados(
          (data ?? []).filter((r: { sku: string | null }) => typeof r.sku === 'string' && r.sku.trim().length > 0),
        )
      })
    return () => { activo = false }
  }, [id])

  // Ficha de facturación por servicio (docs/FACTURACION.md § 3): la venta al
  // cliente es un registro independiente por servicio — mismo Excel del
  // paquete Siigo pero acotado a esta solicitud.
  // "🔄 Verificar pagos en Wompi" (2026-10-11): registra AHORA los pagos de
  // este servicio sin esperar el cron. Con el número de transacción del panel
  // de Wompi (#1510245-…) funciona aun sin WOMPI_PRIVATE_KEY.
  const [verificandoPagos, setVerificandoPagos] = useState(false)
  const [txManual, setTxManual] = useState('')
  const [resultadoVerificacion, setResultadoVerificacion] = useState<{ ok: boolean; texto: string } | null>(null)

  const verificarPagosWompi = async () => {
    setVerificandoPagos(true)
    setResultadoVerificacion(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setResultadoVerificacion({ ok: false, texto: 'Sesión expirada — vuelve a iniciar sesión.' })
        return
      }
      const res = await fetch('/api/admin/pagos/verificar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ solicitudId: id, transaccionId: txManual.trim() || undefined }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setResultadoVerificacion({ ok: false, texto: body?.error ?? `Error ${res.status}` })
        return
      }
      if (body.modo === 'transaccion') {
        setResultadoVerificacion({
          ok: body.estadoWompi === 'APPROVED',
          texto: body.estadoWompi !== 'APPROVED'
            ? `Wompi reporta la transacción como ${body.estadoWompi} — no se confirma nada.`
            : body.yaEstaba
              ? `Ese ${body.tipo} ($${formatCOP(body.monto)}) ya estaba registrado.`
              : `✅ ${body.tipo} de $${formatCOP(body.monto)} registrado y notificado.`,
        })
        setTxManual('')
      } else if (!body.habilitada) {
        setResultadoVerificacion({
          ok: false,
          texto: 'La búsqueda automática necesita WOMPI_PRIVATE_KEY en Vercel. Mientras tanto, pega el número de transacción de Wompi (#1510245-…).',
        })
      } else {
        setResultadoVerificacion({
          ok: (body.errores ?? []).length === 0,
          texto: body.registrados > 0
            ? `✅ ${body.registrados} pago(s) nuevo(s) registrado(s).`
            : `Sin pagos nuevos en Wompi (${body.consultas} referencias consultadas).` +
              ((body.errores ?? []).length ? ` Errores: ${body.errores.join('; ')}` : ''),
        })
      }
      // Trae los datos de pago y el historial frescos.
      const { data: fresca } = await supabase
        .from('solicitudes_servicio')
        .select('anticipo_pagado_at, abono_pagado_at, saldo_pagado_at, monto_pagado_online, ultimo_pago_at')
        .eq('id', id)
        .single()
      if (fresca) setSolicitud(prev => (prev ? { ...prev, ...fresca } : prev))
      await recargarEventos()
    } catch (err) {
      setResultadoVerificacion({ ok: false, texto: err instanceof Error ? err.message : 'Error de red' })
    } finally {
      setVerificandoPagos(false)
    }
  }

  // "💬 Cobrar faltante por WhatsApp" (2026-11-03): reenvía al cliente el link
  // Wompi de lo que le falta (abono de repuestos o saldo). No cambia montos.
  const [cobrandoFaltante, setCobrandoFaltante] = useState(false)
  const [resultadoFaltante, setResultadoFaltante] = useState<{ ok: boolean; texto: string } | null>(null)

  const cobrarFaltanteWhatsapp = async (montoEstimado: number) => {
    if (!window.confirm(
      `¿Enviar al cliente por WhatsApp el link de pago del faltante ($${formatCOP(montoEstimado)} COP)?`,
    )) return
    setCobrandoFaltante(true)
    setResultadoFaltante(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setResultadoFaltante({ ok: false, texto: 'Sesión expirada — vuelve a iniciar sesión.' })
        return
      }
      const res = await fetch('/api/admin/cobrar-faltante', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ id }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setResultadoFaltante({ ok: false, texto: body?.error ?? `Error ${res.status}` })
        return
      }
      setResultadoFaltante({
        ok: true,
        texto: `✅ Link de pago enviado por WhatsApp (${body.tipo === 'abono' ? 'abono de repuestos' : body.tipo === 'anticipo' ? 'anticipo' : 'saldo'}: $${formatCOP(body.monto)}).`,
      })
      await recargarEventos()
    } catch (err) {
      setResultadoFaltante({ ok: false, texto: err instanceof Error ? err.message : 'Error de red' })
    } finally {
      setCobrandoFaltante(false)
    }
  }

  const renderCobroFaltante = () => {
    if (soloLectura || !solicitud) return null
    // Siempre visible (pedido del user 2026-11-03): si hoy no se debe nada,
    // el botón sigue ahí y al pulsarlo explica por qué no envía.
    const f = faltanteCobroCliente(solicitud as unknown as SolicitudParaEtapaPago)
    const QUE = { anticipo: 'anticipo', abono: 'abono de repuestos', saldo: 'saldo' } as const
    const alPulsar = () => {
      if (f) { void cobrarFaltanteWhatsapp(f.monto); return }
      setResultadoFaltante({
        ok: false,
        texto: 'Hoy el cliente no tiene nada por pagar: ya pagó todo, el servicio está cancelado, aún no tiene técnico asignado o la cotización no está aprobada.',
      })
    }
    return (
      <div className="pt-1 space-y-1">
        <button
          type="button"
          onClick={alPulsar}
          disabled={cobrandoFaltante}
          className="w-full sm:w-auto text-sm font-semibold px-4 py-2 rounded-lg bg-green-600 text-white hover:bg-green-700 disabled:opacity-50"
          title={f ? `Le manda al cliente por WhatsApp el link de pago Wompi del ${QUE[f.tipo]}` : 'Hoy no hay nada por cobrar'}
        >
          {cobrandoFaltante
            ? 'Enviando…'
            : f
              ? `💰 Cobrar faltante por WhatsApp ($${formatCOP(f.monto)} · ${QUE[f.tipo]})`
              : '💰 Cobrar faltante por WhatsApp'}
        </button>
        {resultadoFaltante && (
          <p className={`text-[11px] ${resultadoFaltante.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
            {resultadoFaltante.texto}
          </p>
        )}
      </div>
    )
  }

  // Ledger de pagos online + "↩️ Devolver" (2026-10-21). La tabla `pagos`
  // está cerrada al anon, así que se lee por /api/admin/pagos. La devolución
  // va por /api/admin/pagos/devolver: modo 'wompi' (reembolso por API) o
  // 'manual' (constancia de una devolución hecha desde el panel de Wompi).
  type PagoLedgerUI = {
    id: string
    tipo: 'anticipo' | 'abono' | 'saldo'
    estado: string
    monto: number
    metodo: string | null
    transaccion_id: string | null
    pagado_at: string | null
    created_at: string
    pasarela?: string
    externo?: { referencia_externa: string | null; nota: string | null; actor: string | null; evidencias: Array<{ url: string; mime: string | null; nombre: string | null }> } | null
    devolucion: { via: string; at: string; actor: string; nota: string | null; referencia_wompi: string | null } | null
  }
  const [pagosLedger, setPagosLedger] = useState<PagoLedgerUI[]>([])
  const [devolviendoId, setDevolviendoId] = useState<string | null>(null)
  const [resultadoDevolucion, setResultadoDevolucion] = useState<{ ok: boolean; texto: string; pagoId?: string; ofrecerManual?: boolean } | null>(null)

  const cargarPagosLedger = useCallback(async () => {
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) return
      const res = await fetch(`/api/admin/pagos?solicitudId=${encodeURIComponent(id)}`, {
        headers: { Authorization: `Bearer ${session.access_token}` },
      })
      if (!res.ok) return
      const body = await res.json().catch(() => ({}))
      setPagosLedger(Array.isArray(body?.pagos) ? body.pagos : [])
    } catch {
      /* best-effort: la ficha sigue mostrando la etapa por las columnas derivadas */
    }
  }, [id])

  useEffect(() => { void cargarPagosLedger() }, [cargarPagosLedger])

  const refrescarPagoSolicitud = async () => {
    const { data: fresca } = await supabase
      .from('solicitudes_servicio')
      .select('anticipo_pagado_at, abono_pagado_at, saldo_pagado_at, monto_pagado_online, ultimo_pago_at')
      .eq('id', id)
      .single()
    if (fresca) setSolicitud(prev => (prev ? { ...prev, ...fresca } : prev))
  }

  const devolverPago = async (pago: PagoLedgerUI, modo: 'wompi' | 'manual') => {
    const etiqueta = pago.tipo === 'abono' ? 'abono de repuestos' : pago.tipo
    let nota: string | undefined
    if (modo === 'wompi') {
      const ok = window.confirm(
        `¿Devolver $${formatCOP(pago.monto)} del ${etiqueta} a través de Wompi?\n\n` +
        `El dinero regresa al medio de pago original (${pago.metodo ?? 'Wompi'}). ` +
        'Esta acción no se puede deshacer desde la app.',
      )
      if (!ok) return
    } else {
      const respuesta = window.prompt(
        `Registrar devolución MANUAL de $${formatCOP(pago.monto)} del ${etiqueta}.\n\n` +
        '¿Cómo se devolvió? (p.ej. "reembolso desde el panel de Wompi #123" o "transferencia Bancolombia 21/10")',
      )
      if (respuesta === null) return
      nota = respuesta.trim()
      if (!nota) {
        setResultadoDevolucion({ ok: false, texto: 'Indica cómo se devolvió el dinero para dejar constancia.', pagoId: pago.id })
        return
      }
    }

    setDevolviendoId(pago.id)
    setResultadoDevolucion(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setResultadoDevolucion({ ok: false, texto: 'Sesión expirada — vuelve a iniciar sesión.', pagoId: pago.id })
        return
      }
      const res = await fetch('/api/admin/pagos/devolver', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ solicitudId: id, pagoId: pago.id, modo, nota }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setResultadoDevolucion({
          ok: false,
          pagoId: pago.id,
          ofrecerManual: modo === 'wompi',
          texto: body?.sinLlave
            ? 'La devolución automática necesita WOMPI_PRIVATE_KEY en Vercel. Devuélvelo desde el panel de Wompi y regístralo aquí como devolución manual.'
            : `No se pudo devolver: ${body?.error ?? `Error ${res.status}`}. Puedes hacerlo desde el panel de Wompi y registrarlo como devolución manual.`,
        })
        return
      }
      const VIA: Record<string, string> = {
        reembolso_wompi: 'reembolso enviado por Wompi al medio de pago original',
        anulacion_wompi: 'transacción anulada en Wompi',
        manual: 'devolución manual registrada',
      }
      setResultadoDevolucion({
        ok: true,
        pagoId: pago.id,
        texto: body.yaDevuelto
          ? `Ese ${etiqueta} ya figuraba devuelto.`
          : `✅ $${formatCOP(body.monto ?? pago.monto)} del ${etiqueta}: ${VIA[body.via] ?? 'devuelto'}` +
            (body.referenciaWompi ? ` (ref. Wompi ${body.referenciaWompi})` : '') + '.',
      })
      await Promise.all([cargarPagosLedger(), refrescarPagoSolicitud(), recargarEventos()])
    } catch (err) {
      setResultadoDevolucion({ ok: false, texto: err instanceof Error ? err.message : 'Error de red', pagoId: pago.id })
    } finally {
      setDevolviendoId(null)
    }
  }

  const descargarFichaFacturacion = async () => {
    setErrorFicha(null)
    setDescargandoFicha(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setErrorFicha('Sesión expirada — vuelve a iniciar sesión.')
        return
      }
      const res = await fetch('/api/admin/liquidaciones', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
        body: JSON.stringify({ tipo: 'facturacion', solicitud_id: id }),
      })
      if (!res.ok) {
        let msg = `Error ${res.status}`
        try { msg = (await res.json())?.error ?? msg } catch { /* no JSON */ }
        setErrorFicha(msg)
        return
      }
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = `ficha-facturacion-${codigoServicio(id)}.xlsx`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      setErrorFicha(err instanceof Error ? err.message : 'Error descargando la ficha')
    } finally {
      setDescargandoFicha(false)
    }
  }
  const [resultadoValor, setResultadoValor] = useState<{ ok: boolean; mensaje: string } | null>(null)
  // Cobro final (2026-10-12): admin fija a mano el valor final del servicio
  // ya realizado y lo manda por Wompi (+ encuesta si está pendiente).
  const [cobroFinalInput, setCobroFinalInput] = useState('')
  const [motivoCobroFinal, setMotivoCobroFinal] = useState('')
  const [reenviarEncuesta, setReenviarEncuesta] = useState(true)
  const [enviandoCobroFinal, setEnviandoCobroFinal] = useState(false)
  const [resultadoCobroFinal, setResultadoCobroFinal] = useState<{ ok: boolean; mensaje: string } | null>(null)
  const [pidiendoRepuesto, setPidiendoRepuesto] = useState(false)
  const [resultadoRepuesto, setResultadoRepuesto] = useState<{ ok: boolean; mensaje: string } | null>(null)
  const [notas, setNotas] = useState<EventoSolicitud[]>([])
  // Evidencia adicional del equipo (2026-10-20): nota_admin con payload.origen='evidencia_admin'.
  const [evidenciasAdmin, setEvidenciasAdmin] = useState<EventoSolicitud[]>([])
  const [historial, setHistorial] = useState<EventoSolicitud[]>([])
  const [nuevaNota, setNuevaNota] = useState('')
  const [guardandoNota, setGuardandoNota] = useState(false)
  const [errorNota, setErrorNota] = useState<string | null>(null)
  // Registro de llamadas del equipo (2026-08-07) — tipo 'llamada_admin'
  const [llamadas, setLlamadas] = useState<EventoSolicitud[]>([])
  const [llamadaHora, setLlamadaHora] = useState('')
  const [llamadaNotas, setLlamadaNotas] = useState('')
  const [guardandoLlamada, setGuardandoLlamada] = useState(false)
  const [errorLlamada, setErrorLlamada] = useState<string | null>(null)
  // Cambiar fecha de servicio (calendario + franja → /api/admin/reagendar-solicitud)
  const [fechaReagenda, setFechaReagenda] = useState('')
  const [franjaReagenda, setFranjaReagenda] = useState('')
  const [motivoReagenda, setMotivoReagenda] = useState('')
  const [reagendando, setReagendando] = useState(false)
  const [resultadoReagenda, setResultadoReagenda] = useState<{ ok: boolean; mensaje: string } | null>(null)
  // Franjas sin cupo para la fecha elegida — se MUESTRAN como aviso pero NO se
  // bloquean (el admin puede forzar). El guard real (no bloqueante) está en el route.
  const franjasLlenasReagenda = useFranjasLlenas(fechaReagenda)
  // Rango admisible de la fecha (hoy / hoy+180 días CO): min/max del input y
  // chequeo previo al POST con la MISMA función que el route (validarFechaVisita
  // → 400). Así una fecha ya pasada o un año mal tecleado ("2006") no deja
  // fecha_visita_at en un día imposible. "Hoy" pasa (el route lo avisa).
  const [rangoFechaReagenda] = useState(() => rangoFechaVisita())
  const errorRangoFechaReagenda = (() => {
    if (!fechaReagenda) return null
    const v = validarFechaVisita(fechaReagenda)
    return v.ok ? null : v.error
  })()

  const handleDescargarResumen = async () => {
    setErrorExport(null)
    setExportando(true)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setErrorExport('Sesión expirada. Inicia sesión de nuevo.')
        setExportando(false)
        return
      }
      const res = await fetch('/api/admin/export', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ ids: [id] }),
      })
      if (!res.ok) {
        const text = await res.text()
        let msg = `Error ${res.status}`
        try {
          const j = JSON.parse(text)
          if (j?.error) msg = j.error
        } catch { /* respuesta no es JSON */ }
        setErrorExport(msg)
        setExportando(false)
        return
      }
      const blob = await res.blob()
      const cd = res.headers.get('content-disposition') ?? ''
      const match = cd.match(/filename="([^"]+)"/)
      const filename = match?.[1] ?? `baird-solicitud-${id.slice(0, 8)}.xlsx`
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = filename
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (e) {
      setErrorExport(e instanceof Error ? e.message : 'Error desconocido')
    }
    setExportando(false)
  }

  const abrirEdicion = () => {
    if (!solicitud) return
    setEdicionDireccion(solicitud.direccion ?? '')
    setEdicionCiudad(solicitud.ciudad_pueblo ?? '')
    setEdicionZona(solicitud.zona_servicio ?? '')
    setEdicionTipoEquipo(solicitud.tipo_equipo ?? '')
    setEdicionMarca(solicitud.marca_equipo ?? '')
    setEdicionTelefono(solicitud.cliente_telefono ?? '')
    setEdicionMotivo('')
    setErrorEdicion(null)
    setEditando(true)
  }

  const guardarEdicion = async () => {
    if (!solicitud) return
    setGuardandoEdicion(true)
    setErrorEdicion(null)

    const cambios: Record<string, string> = {}
    if (edicionDireccion.trim() && edicionDireccion.trim() !== solicitud.direccion) {
      cambios.direccion = edicionDireccion.trim()
    }
    if (edicionCiudad.trim() && edicionCiudad.trim() !== solicitud.ciudad_pueblo) {
      cambios.ciudad_pueblo = edicionCiudad.trim()
    }
    if (edicionZona.trim() && edicionZona.trim() !== solicitud.zona_servicio) {
      cambios.zona_servicio = edicionZona.trim()
    }
    if (edicionTipoEquipo.trim() && edicionTipoEquipo.trim() !== solicitud.tipo_equipo) {
      cambios.tipo_equipo = edicionTipoEquipo.trim()
    }
    if (edicionMarca.trim() && edicionMarca.trim() !== solicitud.marca_equipo) {
      cambios.marca_equipo = edicionMarca.trim()
    }
    if (edicionTelefono.trim() && edicionTelefono.trim() !== solicitud.cliente_telefono) {
      // Validación temprana en cliente — el API repite el chequeo server-side.
      const digits = phoneToDigits(edicionTelefono.trim())
      if (!isMobileColombiano(digits)) {
        setErrorEdicion('Celular inválido: debe ser un celular colombiano de 10 dígitos empezando por 3 (ej: 3001234567)')
        setGuardandoEdicion(false)
        return
      }
      cambios.cliente_telefono = digits
    }

    if (Object.keys(cambios).length === 0) {
      setErrorEdicion('No hay cambios que guardar')
      setGuardandoEdicion(false)
      return
    }

    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setErrorEdicion('Sesión expirada — vuelve a iniciar sesión')
        setGuardandoEdicion(false)
        return
      }
      const res = await fetch('/api/admin/editar-solicitud', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: solicitud.id,
          cambios,
          motivo: edicionMotivo.trim() || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setErrorEdicion(data.error || 'No se pudo guardar')
        setGuardandoEdicion(false)
        return
      }
      // Actualizar la solicitud en memoria con los cambios aplicados
      setSolicitud(prev => prev ? { ...prev, ...cambios } : prev)
      setEditando(false)
    } catch (e) {
      setErrorEdicion(e instanceof Error ? e.message : 'Error de conexión')
    }
    setGuardandoEdicion(false)
  }

  async function handleReagendar() {
    if (!solicitud) return
    if (!fechaReagenda) { setResultadoReagenda({ ok: false, mensaje: 'Elegí una fecha.' }); return }
    if (errorRangoFechaReagenda) { setResultadoReagenda({ ok: false, mensaje: errorRangoFechaReagenda }); return }
    if (!franjaReagenda) { setResultadoReagenda({ ok: false, mensaje: 'Elegí una franja horaria.' }); return }

    const llena = franjasLlenasReagenda.includes(franjaReagenda)
    const confirmado = window.confirm(
      `¿Reprogramar el servicio para ${formatFechaLargaLocal(fechaReagenda)} · ${franjaReagenda}?\n\n` +
      (llena ? '⚠️ Esa franja ya está llena para ese día — la estás forzando.\n\n' : '') +
      'Se le avisará por WhatsApp al cliente, al técnico asignado y a los supervisores con visibilidad del servicio.',
    )
    if (!confirmado) return

    setReagendando(true)
    setResultadoReagenda(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setResultadoReagenda({ ok: false, mensaje: 'Sesión expirada — vuelve a iniciar sesión.' })
        setReagendando(false)
        return
      }
      const res = await fetch('/api/admin/reagendar-solicitud', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: solicitud.id,
          fecha: fechaReagenda,
          franja: franjaReagenda,
          motivo: motivoReagenda.trim() || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setResultadoReagenda({ ok: false, mensaje: data.error || 'No se pudo reprogramar.' })
        setReagendando(false)
        return
      }

      // Reflejar en memoria para que el card "Horario confirmado" muestre la
      // nueva fecha sin recargar (el polling también la traería en ≤10s).
      const nowIso = new Date().toISOString()
      setSolicitud(prev => prev ? {
        ...prev,
        horario_confirmado: data.horario,
        horario_confirmado_at: nowIso,
        ultimo_reagendado_at: nowIso,
        reagendamientos_count: (prev.reagendamientos_count ?? 0) + 1,
      } : prev)

      const partes: string[] = [`Cliente ${data.cliente_notificado ? '✅' : '⚠️'}`]
      if (data.tenia_tecnico) partes.push(`Técnico ${data.tecnico_notificado ? '✅' : '⚠️'}`)
      const sup = data.supervisores as { enviados: number; total: number } | undefined
      if (sup && sup.total > 0) partes.push(`Supervisores ${sup.enviados}/${sup.total}`)
      const avisos = Array.isArray(data.avisos) && data.avisos.length > 0 ? ` · ${data.avisos.join(' ')}` : ''
      setResultadoReagenda({ ok: true, mensaje: `Fecha reprogramada a ${data.horario}. ${partes.join(' · ')}.${avisos}` })
      setFechaReagenda(''); setFranjaReagenda(''); setMotivoReagenda('')
    } catch (e) {
      setResultadoReagenda({ ok: false, mensaje: e instanceof Error ? e.message : 'Error de conexión.' })
    }
    setReagendando(false)
  }

  const handleAgregarNota = async () => {
    if (!solicitud) return
    const texto = nuevaNota.trim()
    if (!texto) {
      setErrorNota('Escribe la nota antes de guardar.')
      return
    }
    setGuardandoNota(true)
    setErrorNota(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setErrorNota('Sesión expirada — vuelve a iniciar sesión.')
        setGuardandoNota(false)
        return
      }
      const res = await fetch('/api/admin/notas', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({ solicitudId: solicitud.id, texto }),
      })
      const data = await res.json()
      if (!res.ok) {
        setErrorNota(data.error || 'No se pudo guardar la nota.')
        setGuardandoNota(false)
        return
      }
      setNotas(prev => [data.nota as EventoSolicitud, ...prev])
      setNuevaNota('')
    } catch (e) {
      setErrorNota(e instanceof Error ? e.message : 'Error de conexión.')
    } finally {
      setGuardandoNota(false)
    }
  }

  const handleRegistrarLlamada = async () => {
    if (!solicitud) return
    const texto = llamadaNotas.trim()
    if (!texto) {
      setErrorLlamada('Describe brevemente la llamada antes de guardar.')
      return
    }
    if (!llamadaHora) {
      setErrorLlamada('Indica la hora de la llamada.')
      return
    }
    setGuardandoLlamada(true)
    setErrorLlamada(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setErrorLlamada('Sesión expirada — vuelve a iniciar sesión.')
        setGuardandoLlamada(false)
        return
      }
      const res = await fetch('/api/admin/llamadas', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          solicitudId: solicitud.id,
          // datetime-local entrega hora local sin TZ — Date() la interpreta
          // en la TZ del navegador (Colombia) y la ISO queda correcta.
          horaLlamada: new Date(llamadaHora).toISOString(),
          notas: texto,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setErrorLlamada(data.error || 'No se pudo registrar la llamada.')
        setGuardandoLlamada(false)
        return
      }
      setLlamadas(prev => [data.llamada as EventoSolicitud, ...prev])
      setLlamadaNotas('')
      setLlamadaHora('')
    } catch (e) {
      setErrorLlamada(e instanceof Error ? e.message : 'Error de conexión.')
    } finally {
      setGuardandoLlamada(false)
    }
  }

  const handleCambiarEstado = async () => {
    if (!solicitud) return
    const destino = estadoSeleccionado || solicitud.estado
    if (destino === solicitud.estado) {
      setResultadoEstado({ ok: false, mensaje: 'Seleccioná un estado distinto al actual.' })
      return
    }
    const confirmado = window.confirm(
      `¿Forzar el cambio de estado?\n\n` +
      `${ESTADO_LABELS[solicitud.estado] ?? solicitud.estado}  →  ${ESTADO_LABELS[destino] ?? destino}\n\n` +
      `Esto NO envía WhatsApp y queda registrado en el audit log.`,
    )
    if (!confirmado) return

    setCambiandoEstado(true)
    setResultadoEstado(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setResultadoEstado({ ok: false, mensaje: 'Sesión expirada — vuelve a iniciar sesión.' })
        setCambiandoEstado(false)
        return
      }
      const res = await fetch('/api/admin/cambiar-estado', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: solicitud.id,
          nuevoEstado: destino,
          motivo: motivoEstado.trim() || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setResultadoEstado({ ok: false, mensaje: data.error || 'No se pudo cambiar el estado.' })
        setCambiandoEstado(false)
        return
      }
      setSolicitud(prev => (prev ? { ...prev, estado: destino } : prev))
      setMotivoEstado('')
      setResultadoEstado({ ok: true, mensaje: `Estado cambiado a "${ESTADO_LABELS[destino] ?? destino}".` })
    } catch (e) {
      setResultadoEstado({ ok: false, mensaje: e instanceof Error ? e.message : 'Error de conexión.' })
    }
    setCambiandoEstado(false)
  }

  async function handleActualizarValor() {
    if (!solicitud) return
    const valor = Math.round(Number(nuevoValorInput.replace(/[^\d]/g, '')))
    if (!Number.isFinite(valor) || valor < 1000) {
      setResultadoValor({ ok: false, mensaje: 'Ingresá un valor válido (mínimo $1.000).' })
      return
    }
    const confirmado = window.confirm(
      `¿Actualizar el valor del servicio a $${valor.toLocaleString('es-CO')} COP?\n\n` +
      `Esto reabre la aprobación (estado → Cotización enviada) y le avisa al cliente por WhatsApp.`,
    )
    if (!confirmado) return

    setActualizandoValor(true)
    setResultadoValor(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setResultadoValor({ ok: false, mensaje: 'Sesión expirada — vuelve a iniciar sesión.' })
        setActualizandoValor(false)
        return
      }
      const res = await fetch('/api/admin/actualizar-valor', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: solicitud.id,
          nuevoValor: valor,
          motivo: motivoValor.trim() || null,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setResultadoValor({ ok: false, mensaje: data.error || 'No se pudo actualizar el valor.' })
        setActualizandoValor(false)
        return
      }
      setSolicitud(prev => {
        if (!prev) return prev
        const rec = prev as unknown as Record<string, unknown>
        const prevCot = (rec.cotizacion ?? {}) as Record<string, unknown>
        return {
          ...rec,
          estado: 'cotizacion_enviada',
          cotizacion: { ...prevCot, total: valor, mano_obra: 0, repuestos: 0 },
        } as unknown as Solicitud
      })
      setNuevoValorInput('')
      setMotivoValor('')
      setResultadoValor({
        ok: true,
        mensaje: data.whatsapp_enviado
          ? `Valor actualizado a $${valor.toLocaleString('es-CO')}. Cliente notificado por WhatsApp.`
          : `Valor actualizado a $${valor.toLocaleString('es-CO')}, pero el WhatsApp no salió${data.whatsapp_error ? ` (${data.whatsapp_error})` : ''}.`,
      })
    } catch (e) {
      setResultadoValor({ ok: false, mensaje: e instanceof Error ? e.message : 'Error de conexión.' })
    }
    setActualizandoValor(false)
  }

  async function handleCobroFinal() {
    if (!solicitud) return
    const valor = Math.round(Number(cobroFinalInput.replace(/[^\d]/g, '')))
    if (!Number.isFinite(valor) || valor < 1000) {
      setResultadoCobroFinal({ ok: false, mensaje: 'Ingresá un valor válido (mínimo $1.000).' })
      return
    }
    const encuestaPendiente = solicitud.estado === 'confirmacion_pendiente'
    const confirmado = window.confirm(
      `¿Fijar el cobro final del servicio en $${valor.toLocaleString('es-CO')} COP?\n\n` +
      `Se le enviará al cliente por WhatsApp el link de pago Wompi por el saldo` +
      `${encuestaPendiente && reenviarEncuesta ? ' junto con la encuesta de confirmación' : ''}. ` +
      `No cambia el estado ni el pago al técnico.`,
    )
    if (!confirmado) return

    setEnviandoCobroFinal(true)
    setResultadoCobroFinal(null)
    try {
      const { data: { session } } = await supabase.auth.getSession()
      if (!session) {
        setResultadoCobroFinal({ ok: false, mensaje: 'Sesión expirada — vuelve a iniciar sesión.' })
        setEnviandoCobroFinal(false)
        return
      }
      const res = await fetch('/api/admin/cobro-final', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${session.access_token}`,
        },
        body: JSON.stringify({
          id: solicitud.id,
          valor,
          motivo: motivoCobroFinal.trim() || null,
          enviarEncuesta: reenviarEncuesta,
        }),
      })
      const data = await res.json()
      if (!res.ok) {
        setResultadoCobroFinal({ ok: false, mensaje: data.error || 'No se pudo fijar el cobro final.' })
        setEnviandoCobroFinal(false)
        return
      }
      setSolicitud(prev => {
        if (!prev) return prev
        const rec = prev as unknown as Record<string, unknown>
        const prevCot = (rec.cotizacion ?? {}) as Record<string, unknown>
        return {
          ...rec,
          cotizacion: { ...prevCot, total: valor, mano_obra: 0, repuestos: 0, cobro_final_admin: true },
        } as unknown as Solicitud
      })
      setCobroFinalInput('')
      setMotivoCobroFinal('')
      const partes: string[] = [`Cobro final fijado en $${valor.toLocaleString('es-CO')}.`]
      if (Number(data.descuento) > 0) partes.push(`Descuento por código aplicado: −$${Number(data.descuento).toLocaleString('es-CO')}.`)
      if (data.encuesta?.enviada) partes.push('Encuesta reenviada.')
      else if (data.encuesta?.error) partes.push(`Encuesta no enviada (${data.encuesta.error}).`)
      if (data.link_pago?.enviado) partes.push(`Link de pago Wompi enviado por $${Number(data.saldo).toLocaleString('es-CO')}.`)
      else if (data.link_pago?.error) partes.push(`Link de pago no enviado: ${data.link_pago.error}`)
      setResultadoCobroFinal({ ok: true, mensaje: partes.join(' ') })
      await recargarEventos()
    } catch (e) {
      setResultadoCobroFinal({ ok: false, mensaje: e instanceof Error ? e.message : 'Error de conexión.' })
    }
    setEnviandoCobroFinal(false)
  }

  async function runDiagnostics(sol: Solicitud) {
    const steps: MatchDiagnostic[] = []

    // Step 1: Especialidad mapping
    const especialidadBuscada = TIPO_A_ESPECIALIDAD[sol.tipo_equipo] ?? sol.tipo_equipo
    const mapped = !!TIPO_A_ESPECIALIDAD[sol.tipo_equipo]
    steps.push({
      step: 'Mapeo de especialidad',
      status: mapped ? 'pass' : 'warn',
      detail: mapped
        ? `"${sol.tipo_equipo}" se mapea a "${especialidadBuscada}"`
        : `"${sol.tipo_equipo}" NO tiene mapeo definido, se busca textualmente "${especialidadBuscada}"`,
    })

    // Step 2: Find técnicos with that especialidad.
    // Comparación normalizada (sin tildes/mayúsculas) — igual que notificarTecnicos.
    const especialidadNorm = normalizeForMatch(especialidadBuscada)
    const { data: todasEsp } = await supabase
      .from('especialidades_tecnico')
      .select('tecnico_id, especialidad')

    const especialidades = (todasEsp ?? []).filter(
      (e: { especialidad: string | null }) => normalizeForMatch(e.especialidad ?? '') === especialidadNorm
    )

    if (especialidades.length === 0) {
      steps.push({
        step: 'Buscar especialidad en BD',
        status: 'fail',
        detail: `No hay ningun tecnico con especialidad "${especialidadBuscada}" en la tabla especialidades_tecnico`,
      })

      // Show what especialidades DO exist
      const unique = [...new Set((todasEsp ?? []).map((e: { especialidad: string | null }) => e.especialidad ?? ''))]
      steps.push({
        step: 'Especialidades existentes en BD',
        status: 'warn',
        detail: unique.length > 0
          ? `Especialidades registradas: ${unique.map(e => `"${e}"`).join(', ')}`
          : 'No hay ninguna especialidad registrada en la BD',
      })

      setDiagnostics(steps)
      return
    }

    const tecnicoIds = [...new Set(especialidades.map((e: { tecnico_id: string }) => e.tecnico_id))]
    steps.push({
      step: 'Buscar especialidad en BD',
      status: 'pass',
      detail: `${tecnicoIds.length} tecnico(s) tienen especialidad "${especialidadBuscada}"`,
    })

    // Step 3: Filter by verificado
    const { data: verificados } = await supabase
      .from('tecnicos')
      .select('id, nombre_completo, whatsapp, ciudad_pueblo, ciudades_cobertura, estado_verificacion')
      .in('id', tecnicoIds)
      .eq('estado_verificacion', 'verificado')

    if (!verificados || verificados.length === 0) {
      // Show what their actual status is
      const { data: allTecs } = await supabase
        .from('tecnicos')
        .select('id, nombre_completo, estado_verificacion')
        .in('id', tecnicoIds)

      steps.push({
        step: 'Filtro: verificados',
        status: 'fail',
        detail: `Ninguno de los ${tecnicoIds.length} tecnico(s) con esa especialidad esta verificado. Estados actuales: ${
          allTecs?.map((t: { nombre_completo: string; estado_verificacion: string }) => `${t.nombre_completo} (${t.estado_verificacion})`).join(', ') ?? 'N/A'
        }`,
      })
      setDiagnostics(steps)
      return
    }

    steps.push({
      step: 'Filtro: verificados',
      status: 'pass',
      detail: `${verificados.length} tecnico(s) verificado(s): ${verificados.map((t: { nombre_completo: string }) => t.nombre_completo).join(', ')}`,
    })

    // Step 4: Filter by city — mismo criterio que notificarTecnicos
    // (cityTokenForMatch + ciudades_cobertura), no un ilike sensible a tildes.
    type TecRow = { id: string; nombre_completo: string; whatsapp: string; ciudad_pueblo: string; ciudades_cobertura: string[] | null; estado_verificacion: string }
    const enCiudad = (verificados as TecRow[]).filter(t => tecnicoCubreCiudad(t, sol.ciudad_pueblo))

    if (enCiudad.length === 0) {
      steps.push({
        step: 'Filtro: ciudad',
        status: 'fail',
        detail: `Ninguno de los verificados cubre "${sol.ciudad_pueblo}". Cobertura de los verificados: ${
          (verificados as TecRow[]).map(t => `${t.nombre_completo} → "${coberturaTecnico(t).join(', ')}"`).join(', ')
        }`,
      })
      setDiagnostics(steps)

      // Save all verificados as candidates for reference
      const espAll = await supabase
        .from('especialidades_tecnico')
        .select('tecnico_id, especialidad')
        .in('tecnico_id', verificados.map((v: { id: string }) => v.id))

      const espMap = new Map<string, string[]>()
      espAll.data?.forEach((e: { tecnico_id: string; especialidad: string }) => {
        const arr = espMap.get(e.tecnico_id) ?? []
        espMap.set(e.tecnico_id, [...arr, e.especialidad])
      })

      setCandidatos((verificados as TecRow[]).map(t => ({
        ...t,
        especialidades: espMap.get(t.id) ?? [],
      })))
      return
    }

    steps.push({
      step: 'Filtro: ciudad',
      status: 'pass',
      detail: `${enCiudad.length} tecnico(s) cubren "${sol.ciudad_pueblo}": ${enCiudad.map(t => `${t.nombre_completo} (${coberturaTecnico(t).join(', ')})`).join(', ')}`,
    })

    // Load especialidades for candidates
    const espData = await supabase
      .from('especialidades_tecnico')
      .select('tecnico_id, especialidad')
      .in('tecnico_id', enCiudad.map((t: { id: string }) => t.id))

    const espMap = new Map<string, string[]>()
    espData.data?.forEach((e: { tecnico_id: string; especialidad: string }) => {
      const arr = espMap.get(e.tecnico_id) ?? []
      espMap.set(e.tecnico_id, [...arr, e.especialidad])
    })

    setCandidatos(enCiudad.map(t => ({
      ...t,
      especialidades: espMap.get(t.id) ?? [],
    })))

    setDiagnostics(steps)
  }

  // Eventos del audit log: notas (tipo nota_admin) + llamadas + historial de
  // cambios de estado. Separado de cargar() para poder refrescarlo solo
  // (p.ej. tras "Reenviar último mensaje") sin recargar toda la página.
  const recargarEventos = useCallback(async () => {
    const { data: eventosData } = await supabase
      .from('solicitud_eventos')
      .select('id, tipo, estado_previo, estado_nuevo, actor, motivo, payload, ocurrido_at')
      .eq('solicitud_id', id)
      .order('ocurrido_at', { ascending: false })
    const eventos: EventoSolicitud[] = eventosData ?? []
    // Las cargas de evidencia del equipo son nota_admin (origen evidencia_admin)
    // pero se muestran en su propia sección, no entre las notas.
    setNotas(eventos.filter(e => e.tipo === 'nota_admin' && !esEventoEvidenciaAdmin(e)))
    setEvidenciasAdmin(eventos.filter(esEventoEvidenciaAdmin))
    // Llamadas: manuales del equipo (llamada_admin) + intenciones de
    // llamada del técnico desde su portal (llamada_tecnico).
    setLlamadas(eventos.filter(e => e.tipo === 'llamada_admin' || e.tipo === 'llamada_tecnico'))
    // Historial consolidado (2026-08-07): transiciones reales + recordatorios
    // de agendamiento + llamadas (equipo y técnico) + ediciones de campos del
    // admin (nota_admin con payload.campos_modificados). Un solo lugar con
    // TODO lo que le pasó al servicio, en orden cronológico.
    setHistorial(eventos.filter(e =>
      e.tipo === 'recordatorio_horario' ||
      e.tipo === 'visita_confirmada' ||
      e.tipo === 'mensaje_cliente' ||
      e.tipo === 'llamada_admin' ||
      e.tipo === 'llamada_tecnico' ||
      e.tipo === 'comprobante_envio' ||
      e.tipo === 'pago_registrado' ||
      (e.tipo === 'nota_admin' && !!(e.payload as { campos_modificados?: unknown } | null)?.campos_modificados) ||
      (e.tipo === 'nota_admin' && (e.payload as { origen?: unknown } | null)?.origen === 'facturacion_estado') ||
      esEventoEvidenciaAdmin(e) ||
      (e.tipo !== 'nota_admin' && e.tipo !== 'llamada_admin' && e.tipo !== 'llamada_tecnico' && e.tipo !== 'comprobante_envio' && e.tipo !== 'mensaje_cliente' && e.tipo !== 'pago_registrado' && e.estado_previo !== e.estado_nuevo),
    ))
  }, [id])

  useEffect(() => {
    const cargar = async () => {
      setCargando(true)

      // 1. Fetch solicitud
      const { data: sol } = await supabase
        .from('solicitudes_servicio')
        .select('*')
        .eq('id', id)
        .single()

      if (!sol) {
        setCargando(false)
        return
      }

      setSolicitud({ ...sol, estado: sol.estado ?? 'pendiente' })

      // 2. Fetch assigned técnico if any
      if (sol.tecnico_asignado_id) {
        const { data: tec } = await supabase
          .from('tecnicos')
          .select('id, nombre_completo, whatsapp, ciudad_pueblo, estado_verificacion')
          .eq('id', sol.tecnico_asignado_id)
          .single()

        if (tec) {
          const { data: esp } = await supabase
            .from('especialidades_tecnico')
            .select('especialidad')
            .eq('tecnico_id', tec.id)

          setTecnicoAsignado({
            ...tec,
            especialidades: esp?.map((e: { especialidad: string }) => e.especialidad) ?? [],
          })

          // Equipo que visita: la tabla está cerrada al browser → API admin. Best-effort.
          try {
            const { data: { session } } = await supabase.auth.getSession()
            if (session) {
              const res = await fetch(`/api/admin/auxiliares?tecnicoId=${tec.id}`, {
                headers: { Authorization: `Bearer ${session.access_token}` },
              })
              const body = await res.json().catch(() => ({}))
              if (res.ok && Array.isArray(body.auxiliares)) setAuxiliaresTecnico(body.auxiliares as AuxiliarRow[])
            }
          } catch {
            // sin equipo
          }
        }
      }

      // 2b. Técnico de preferencia del cliente (2026-10-15) — solo el nombre,
      // para que el admin entienda por qué la primera oferta fue a uno solo.
      if (sol.tecnico_preferido_id) {
        const { data: pref } = await supabase
          .from('tecnicos')
          .select('nombre_completo')
          .eq('id', sol.tecnico_preferido_id)
          .maybeSingle()
        setTecnicoPreferidoNombre(pref?.nombre_completo ?? null)
      } else {
        setTecnicoPreferidoNombre(null)
      }

      // 2c. Candidatos para la invitación dirigida (2026-10-22). Solo tiene
      // sentido sin técnico asignado; best-effort (sin lista → solo "todos").
      if (!sol.tecnico_asignado_id) {
        try {
          const { data: { session } } = await supabase.auth.getSession()
          if (session) {
            const res = await fetch(`/api/admin/candidatos-oferta?solicitudId=${encodeURIComponent(id)}`, {
              headers: { Authorization: `Bearer ${session.access_token}` },
            })
            const body = await res.json().catch(() => ({}))
            setCandidatosOferta(Array.isArray(body?.candidatos) ? body.candidatos : [])
          }
        } catch {
          setCandidatosOferta([])
        }
      } else {
        setCandidatosOferta([])
      }

      // 3. Fetch notifications
      const { data: notifs } = await supabase
        .from('notificaciones_whatsapp')
        .select('id, tecnico_id, estado, enviado_at, respondido_at')
        .eq('solicitud_id', id)
        .order('enviado_at', { ascending: false })

      if (notifs && notifs.length > 0) {
        const tecIds = [...new Set(notifs.map((n: { tecnico_id: string }) => n.tecnico_id))]
        const { data: tecs } = await supabase
          .from('tecnicos')
          .select('id, nombre_completo')
          .in('id', tecIds)

        const nameMap = new Map<string, string>()
        tecs?.forEach((t: { id: string; nombre_completo: string }) => nameMap.set(t.id, t.nombre_completo))

        setNotificaciones(notifs.map((n: Notificacion) => ({
          ...n,
          tecnico_nombre: nameMap.get(n.tecnico_id),
        })))
      }

      // 4. Fetch evidence if exists
      const { data: evData } = await supabase
        .from('evidencias_servicio')
        .select('id, fotos, checklist, firma_url, gps_lat, gps_lng, completado_at, confirmado, confirmado_at, cliente_comentario, oath_firma, oath_firmado_at')
        .eq('solicitud_id', id)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle()

      if (evData) setEvidencia(evData)

      // 5. Eventos del audit log (notas + llamadas + historial consolidado).
      await recargarEventos()

      // 6. Run matching diagnostics
      await runDiagnostics(sol)

      setCargando(false)
    }

    cargar()
  }, [id, recargarEventos])

  // Polling mientras esperamos acción del cliente: si la solicitud está en
  // pendiente_horario (o sin_agendar tras timeout) y admin tiene la página
  // abierta, refrescamos cada 10s para que el botón "Selección de horario
  // al cliente" pase a "Notificar técnicos" en cuanto el cliente confirme
  // su horario en el webview — sin necesidad de F5.
  //
  // Nota: solo refrescamos los campos que afectan el botón (estado +
  // horario_confirmado_at + tecnico_asignado_id + reagendamientos_count), no
  // toda la página. Pollea mientras el servicio esté ACTIVO (no terminal):
  // así si el cliente reagenda desde /servicio/{cliente_token} el admin lo ve
  // sin recargar manualmente. Antes solo polleaba en pendiente_horario/
  // sin_agendar y por eso al reagendar en estado notificada/asignada/etc el
  // admin se quedaba con el horario viejo en pantalla.
  useEffect(() => {
    if (!solicitud) return
    const estadosTerminales = new Set([
      'completada', 'en_disputa', 'cancelada', 'reparacion_rechazada',
      'finalizado_sin_reparacion', 'cotizacion_rechazada', 'sin_agendar',
      'no_show_cliente',
    ])
    // Pagos (2026-10-11): el SALDO se cobra al completar, así que un servicio
    // terminal con un cobro aún pendiente sigue polleando para mostrar el pago
    // apenas entre (redirect de Wompi o cron de conciliación).
    const etapa = etapaPagoCliente(solicitud as unknown as SolicitudParaEtapaPago)?.etapa
    const cobroPendiente = Boolean(etapa) &&
      etapa !== 'pagado' && etapa !== 'cerrado_con_pago' && etapa !== 'sin_cobro' && etapa !== 'sin_pago_online'
    if (estadosTerminales.has(solicitud.estado) && !cobroPendiente) return

    const intervalo = setInterval(async () => {
      if (document.visibilityState !== 'visible') return
      const { data: fresca } = await supabase
        .from('solicitudes_servicio')
        .select('estado, horario_confirmado, horario_confirmado_at, tecnico_asignado_id, reagendamientos_count, ultimo_reagendado_at, anticipo_pagado_at, abono_pagado_at, saldo_pagado_at, monto_pagado_online, ultimo_pago_at, cotizacion')
        .eq('id', id)
        .single()

      if (!fresca) return

      const pagoNuevo =
        (fresca.monto_pagado_online ?? 0) !== (solicitud.monto_pagado_online ?? 0) ||
        fresca.saldo_pagado_at !== solicitud.saldo_pagado_at ||
        fresca.anticipo_pagado_at !== solicitud.anticipo_pagado_at ||
        fresca.abono_pagado_at !== solicitud.abono_pagado_at

      const cambio =
        pagoNuevo ||
        fresca.estado !== solicitud.estado ||
        fresca.horario_confirmado !== solicitud.horario_confirmado ||
        fresca.horario_confirmado_at !== solicitud.horario_confirmado_at ||
        fresca.tecnico_asignado_id !== solicitud.tecnico_asignado_id ||
        (fresca.reagendamientos_count ?? 0) !== (solicitud.reagendamientos_count ?? 0)

      if (cambio) {
        setSolicitud(prev => (prev ? { ...prev, ...fresca } : prev))
      }
      // El pago trae su evento 💰 en el historial: refrescarlo también.
      if (pagoNuevo) await recargarEventos()
    }, 10000)

    return () => clearInterval(intervalo)
  }, [id, solicitud, recargarEventos])

  if (cargando) {
    return (
      <div className="p-8 flex justify-center">
        <div className="animate-spin h-8 w-8 border-4 border-gray-200 border-t-slate-900 rounded-full" />
      </div>
    )
  }

  if (!solicitud) {
    return (
      <div className="p-8">
        <p className="text-gray-500">Solicitud no encontrada</p>
        <Link href="/admin/solicitudes" className="text-blue-600 text-sm mt-2 inline-block">← Volver</Link>
      </div>
    )
  }

  return (
    <div className="p-6 lg:p-8 max-w-5xl">
      {/* Breadcrumb */}
      <Link href="/admin/solicitudes" className="text-sm text-gray-500 hover:text-gray-700 transition-colors mb-4 inline-block">
        ← Solicitudes
      </Link>

      {/* Header */}
      <div className="flex items-start justify-between mb-6 gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Solicitud #{solicitud.id.slice(0, 8)}</h1>
          <p className="text-sm text-gray-500 mt-1">
            Creada el {new Date(solicitud.created_at).toLocaleString('es-CO')}
          </p>
        </div>
        <div className="flex items-center gap-3">
          <button
            onClick={handleDescargarResumen}
            disabled={exportando}
            className="px-3 py-1.5 bg-emerald-600 text-white text-xs font-semibold rounded-lg hover:bg-emerald-700 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            title="Descarga un Excel con cliente, técnico, evidencias, fotos, eventos y GPS de esta solicitud"
          >
            {exportando ? 'Generando…' : '📥 Descargar resumen'}
          </button>
          <BadgePagoCliente solicitud={solicitud as unknown as SolicitudParaEtapaPago} size="md" />
          <span className={`text-xs font-semibold px-3 py-1.5 rounded-full ${ESTADO_ESTILOS[solicitud.estado] ?? 'bg-gray-100 text-gray-600'}`}>
            {ESTADO_LABELS[solicitud.estado] ?? solicitud.estado}
          </span>
        </div>
      </div>

      {errorExport && (
        <div className="mb-4 rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-800">
          {errorExport}
        </div>
      )}

      {/* Posible duplicado (2026-10-28): otra orden abierta del mismo teléfono
          y equipo, o con el mismo número de orden. No pinta nada si no hay. */}
      <AvisoDuplicadosCliente
        solicitudId={solicitud.id}
        telefono={solicitud.cliente_telefono}
        onCambio={() => window.location.reload()}
      />

      {/* Resumen de facturación (2026-10-22) — lo primero que se ve en cada
          servicio: código del servicio (el que lleva el export de Siigo), N° de
          la FV si ya se marcó, total cotizado y nota. Detalle/edición abajo en
          el bloque "🧾 Facturación". */}
      {(() => {
        const estadoFact: FacturacionEstado = solicitud.facturacion_estado ?? 'pendiente'
        const totalCot = Number((solicitud as unknown as { cotizacion?: { total?: number | null } | null }).cotizacion?.total ?? 0)
        const estiloFact =
          estadoFact === 'facturada' ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
            : estadoFact === 'no_aplica' ? 'bg-gray-50 border-gray-200 text-gray-600'
            : 'bg-amber-50 border-amber-200 text-amber-900'
        return (
          <div className={`mb-6 rounded-xl border p-4 flex flex-wrap items-center gap-x-8 gap-y-2 ${estiloFact}`}>
            <div>
              <p className="text-[11px] uppercase tracking-wider opacity-70">Código del servicio</p>
              <p className="font-mono text-sm font-semibold">{codigoServicio(solicitud.id)}</p>
            </div>
            <div>
              <p className="text-[11px] uppercase tracking-wider opacity-70">🧾 Factura</p>
              <p className="text-sm font-semibold">
                {estadoFact === 'facturada'
                  ? <span className="font-mono">{solicitud.factura_numero ?? 'Facturada'}</span>
                  : estadoFact === 'no_aplica' ? 'No aplica'
                  : solicitud.estado === 'completada' ? 'Sin facturar' : 'Aún no aplica'}
              </p>
              {estadoFact === 'facturada' && solicitud.facturada_at && (
                <p className="text-[11px] opacity-70">
                  {new Date(solicitud.facturada_at).toLocaleDateString('es-CO')}
                  {solicitud.facturada_por ? ` · ${solicitud.facturada_por}` : ''}
                </p>
              )}
            </div>
            {totalCot > 0 && (
              <div>
                <p className="text-[11px] uppercase tracking-wider opacity-70">Total cotizado</p>
                <p className="text-sm font-semibold">${formatCOP(totalCot)} COP</p>
              </div>
            )}
            {solicitud.facturacion_nota && (
              <div className="min-w-0 flex-1">
                <p className="text-[11px] uppercase tracking-wider opacity-70">Nota</p>
                <p className="text-sm truncate" title={solicitud.facturacion_nota}>{solicitud.facturacion_nota}</p>
              </div>
            )}
          </div>
        )
      })()}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">

        {/* Client info */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Datos del cliente</h2>
            {!soloLectura && (
            <button
              type="button"
              onClick={abrirEdicion}
              className="text-xs font-semibold text-blue-600 hover:text-blue-800 inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-blue-50"
              title="Editar horario, dirección, ciudad o zona. Queda registrado en el audit."
            >
              ✏️ Editar
            </button>
            )}
          </div>
          <dl className="space-y-3">
            <div>
              <dt className="text-xs text-gray-500">Nombre</dt>
              <dd className="text-sm font-medium text-slate-900">{solicitud.cliente_nombre}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">WhatsApp</dt>
              <dd className="text-sm font-medium text-slate-900">
                {solicitud.cliente_telefono}
                {/* Detección de número roto (2026-08-07): si tras normalizar no
                    tiene forma de celular CO, los WhatsApp "se envían" pero
                    nunca llegan — caso real: cliente tipeó 9 dígitos. */}
                {!isMobileColombiano(phoneToDigits(solicitud.cliente_telefono)) && (
                  <span className="ml-2 inline-flex items-center gap-1 text-[11px] font-semibold bg-red-100 text-red-700 px-2 py-0.5 rounded-full">
                    ⚠️ Número inválido — el cliente NO recibe WhatsApp. Corregilo con ✏️ Editar.
                  </span>
                )}
              </dd>
            </div>
            {solicitud.cliente_token && (
              <div>
                <dt className="text-xs text-gray-500">Portal cliente (cancelar/reagendar)</dt>
                <dd className="text-xs font-mono text-slate-700 bg-gray-50 p-2 rounded-lg break-all">
                  /servicio/{solicitud.cliente_token}
                </dd>
              </div>
            )}
            {/* Receptor del servicio (2026-10-13): lo registra el técnico al
                iniciar el diagnóstico; recibe los WhatsApp en paralelo solo
                después de aceptar T&C desde /receptor/{token}. */}
            {solicitud.receptor_telefono && (
              <div>
                <dt className="text-xs text-gray-500">Recibe el servicio (no es el titular)</dt>
                <dd className="text-sm text-slate-900">
                  <span className="font-medium">{solicitud.receptor_nombre}</span>
                  <span className="text-gray-500"> · +{solicitud.receptor_telefono} · {labelRelacionReceptor(solicitud.receptor_relacion)}</span>
                  <div className="mt-1 flex items-center gap-2 flex-wrap">
                    {solicitud.receptor_acepto_at ? (
                      <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-green-100 text-green-700 px-2 py-0.5 rounded-full">
                        ✅ Aceptó T&C — recibe los avisos en paralelo
                      </span>
                    ) : (
                      <>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold bg-amber-100 text-amber-800 px-2 py-0.5 rounded-full">
                          ⏳ Aún no acepta — no recibe avisos
                        </span>
                        <button
                          type="button"
                          disabled={reenviandoUltimo}
                          onClick={async () => {
                            setReenviandoUltimo(true)
                            setUltimoResult(null)
                            try {
                              const { data: { session } } = await supabase.auth.getSession()
                              if (!session) {
                                setUltimoResult({ error: 'Sesión expirada. Inicia sesión de nuevo.' })
                                setReenviandoUltimo(false)
                                return
                              }
                              const res = await fetch('/api/admin/receptor-reenviar', {
                                method: 'POST',
                                headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
                                body: JSON.stringify({ solicitudId: id }),
                              })
                              setUltimoResult(await res.json())
                              await recargarEventos()
                            } catch (e) {
                              setUltimoResult({ error: e instanceof Error ? e.message : String(e) })
                            }
                            setReenviandoUltimo(false)
                          }}
                          className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 underline disabled:opacity-50"
                          title="Reenvía al receptor el WhatsApp con el link para aceptar T&C (receptor_bienvenida_v1)"
                        >
                          ↻ Reenviar link de aceptación
                        </button>
                      </>
                    )}
                  </div>
                </dd>
              </div>
            )}
            <div>
              <dt className="text-xs text-gray-500">Direccion</dt>
              <dd className="text-sm text-slate-900">{solicitud.direccion}</dd>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <dt className="text-xs text-gray-500">Ciudad</dt>
                <dd className="text-sm font-medium text-slate-900">{solicitud.ciudad_pueblo}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Zona</dt>
                <dd className="text-sm text-slate-900">{solicitud.zona_servicio}</dd>
              </div>
            </div>
          </dl>
        </div>

        {/* Equipment info */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          <div className="flex items-center justify-between mb-4">
            <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Equipo y servicio</h2>
            {!soloLectura && (
            <button
              type="button"
              onClick={abrirEdicion}
              className="text-xs font-semibold text-blue-600 hover:text-blue-800 inline-flex items-center gap-1 px-2 py-1 rounded hover:bg-blue-50"
              title="Editar tipo de equipo, horario, dirección, ciudad o zona. Queda registrado en el audit."
            >
              ✏️ Editar
            </button>
            )}
          </div>
          <dl className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <div>
                <dt className="text-xs text-gray-500">Tipo de equipo</dt>
                <dd className="text-sm font-medium text-slate-900">{solicitud.tipo_equipo}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Marca</dt>
                <dd className="text-sm font-medium text-slate-900">{solicitud.marca_equipo}</dd>
              </div>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Tipo de solicitud</dt>
              <dd className="text-sm text-slate-900">{solicitud.tipo_solicitud}</dd>
            </div>
            <div>
              <dt className="text-xs text-gray-500">Problema reportado</dt>
              <dd className="text-sm text-slate-900 bg-gray-50 rounded-lg p-3">{solicitud.novedades_equipo}</dd>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <dt className="text-xs text-gray-500">
                  {solicitud.es_garantia ? 'Pago al técnico' : 'Valor al cliente'}
                </dt>
                <dd className="text-sm font-bold text-green-700">
                  {solicitud.es_garantia
                    ? solicitud.pago_tecnico && solicitud.pago_tecnico > 0
                      ? `$${formatCOP(solicitud.pago_tecnico)} COP`
                      : (
                        <>
                          <span className="text-xs font-medium text-gray-500 mr-1">desde</span>
                          ${formatCOP(PAGO_MINIMO_TECNICO_GARANTIA)} COP
                        </>
                      )
                    : (
                      <>
                        ${formatCOP(precioClienteServicio(
                          solicitud.tipo_equipo,
                          solicitud.tipo_solicitud,
                          solicitud.es_garantia,
                          (solicitud as unknown as { cotizacion?: { total?: number | null } | null }).cotizacion,
                          (solicitud as unknown as { recargo_weekend_aplicado?: number | null }).recargo_weekend_aplicado,
                        ))} COP
                        {/* Neto que recibe el técnico (catálogo ÷ 1.3447 × 0.8, $35k fijo diagnóstico, o costo cotizado). */}
                        <span className="block text-xs font-normal text-gray-500 mt-0.5">
                          Pago al técnico (neto): ${formatCOP(solicitud.pago_tecnico)} COP
                        </span>
                      </>
                    )}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Garantia</dt>
                <dd className="text-sm text-slate-900">{solicitud.es_garantia ? `Si — ${solicitud.numero_serie_factura}` : 'No'}</dd>
              </div>
            </div>
            {solicitud.horario_confirmado && (
              <div className="border-l-4 border-emerald-500 bg-emerald-50 rounded-r-lg p-3">
                <dt className="text-xs font-semibold text-emerald-700 uppercase tracking-wide">
                  {solicitud.reagendamientos_count && solicitud.reagendamientos_count > 0
                    ? `Horario actualizado (reagendado ${solicitud.reagendamientos_count}×)`
                    : 'Horario confirmado'}
                </dt>
                <dd className="text-sm font-bold text-emerald-900 mt-0.5">{solicitud.horario_confirmado}</dd>
                {solicitud.horario_confirmado_at && (
                  <p className="text-[11px] text-emerald-700/70 mt-1">
                    {solicitud.ultimo_reagendado_at
                      ? `Último cambio: ${new Date(solicitud.ultimo_reagendado_at).toLocaleString('es-CO')}`
                      : `Confirmado: ${new Date(solicitud.horario_confirmado_at).toLocaleString('es-CO')}`}
                  </p>
                )}
              </div>
            )}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <dt className="text-xs text-gray-500">
                  {solicitud.horario_confirmado ? 'Opción 1 (original)' : 'Horario 1'}
                </dt>
                <dd className="text-sm text-slate-900">{solicitud.horario_visita_1 || '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">
                  {solicitud.horario_confirmado ? 'Opción 2 (original)' : 'Horario 2'}
                </dt>
                <dd className="text-sm text-slate-900">{solicitud.horario_visita_2 || '—'}</dd>
              </div>
            </div>
          </dl>
        </div>

        {/* 📄 Cotización enviada al cliente (2026-10-29): lo mismo que vio el
            cliente en /cotizacion/{token} + si la aprobó. Solo particular. */}
        <CotizacionClienteResumen
          cotizacion={(solicitud as unknown as Record<string, unknown>).cotizacion}
          estado={solicitud.estado}
          esGarantia={solicitud.es_garantia}
        />

        {/* 💰 Cuentas del servicio (2026-08-07) — discrimina lo que entra a
            Baird (MABE en garantía / cliente en particular) vs lo que se le
            paga al técnico, para tener el resumen de cuentas claras por
            servicio. Garantía: reconstrucción con calcularTarifaMABE (misma
            fórmula del diagnóstico); particular: desglose persistido en
            cotizacion (base/IVA/margen) o derivado del precio de catálogo. */}
        {(() => {
          const triaje = (solicitud as unknown as Record<string, unknown>).triaje_resultado as Record<string, unknown> | null
          const cot = (solicitud as unknown as Record<string, unknown>).cotizacion as Record<string, unknown> | null

          const Fila = ({ label, valor, bold, verde }: { label: string; valor: number; bold?: boolean; verde?: boolean }) => (
            <div className={`flex justify-between text-sm ${bold ? 'font-bold border-t border-gray-200 pt-2 mt-1' : ''}`}>
              <span className={bold ? 'text-slate-900' : 'text-gray-600'}>{label}</span>
              <span className={verde ? 'font-bold text-green-700' : bold ? 'text-slate-900' : 'text-slate-800'}>
                ${formatCOP(valor)} COP
              </span>
            </div>
          )

          if (solicitud.es_garantia) {
            const complejidad = triaje?.complejidad as ComplejidadServicio | undefined
            if (!complejidad) {
              return (
                <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
                  <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">💰 Cuentas del servicio</h2>
                  <p className="text-xs text-gray-500">
                    Pendiente de diagnóstico — el desglose (tarifa MABE, pago al técnico
                    y margen Baird) se calcula con la complejidad que fije el técnico.
                  </p>
                </div>
              )
            }
            // Bonos (2026-10-24): TA, días con pausa por repuesto, recargo por
            // trabajo real en finde/festivo y encuesta — misma regla que la
            // liquidación (src/lib/utils/bono-garantia.ts). El fin de la pausa
            // cuando nadie marcó "recibido" sale del historial (salida del
            // ciclo de repuesto → en_proceso / confirmacion_pendiente).
            const finPausaEvento = [...historial]
              .filter(e => ESTADOS_PAUSA_REPUESTO.has(e.estado_previo ?? '') && (e.estado_nuevo === 'en_proceso' || e.estado_nuevo === 'confirmacion_pendiente'))
              .sort((a, b) => a.ocurrido_at.localeCompare(b.ocurrido_at))[0]
            const solBono = solicitud as unknown as SolicitudBono
            const resumen = resumenBonoGarantia(
              { ...solBono, fin_pausa_repuesto_at: finPausaEvento?.ocurrido_at ?? null },
              evidencia ? { completado_at: evidencia.completado_at, confirmado: evidencia.confirmado, confirmado_at: evidencia.confirmado_at, cliente_comentario: evidencia.cliente_comentario } : null,
            )
            const r = resumen.tarifa ?? calcularTarifaMABE({ complejidad, diasSolucion: 0, cumpleTA: true, cumpleEncuesta: true, esFinDeSemana: false })
            return (
              <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
                <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">💰 Cuentas del servicio — Garantía MABE</h2>
                <BonoGarantiaResumen resumen={resumen} />
                <div className="space-y-1.5">
                  <Fila label={`Tarifa base MABE (complejidad ${complejidad})`} valor={r.tarifaBase} />
                  {r.bono > 0 && <Fila label="Bono por tiempo de solución" valor={r.bono} />}
                  {r.recargoWeekend > 0 && <Fila label="Recargo fin de semana / festivo" valor={r.recargoWeekend} />}
                  <Fila label="Total que factura Baird a MABE" valor={r.totalMABE} bold verde />
                  <Fila label="Pago al técnico (78% base + 90% bonos)" valor={r.pagoTecnico} />
                  <Fila label="Margen Baird (22% base + 10% bonos)" valor={r.margenBaird} bold />
                </div>
                <p className="mt-3 text-[11px] text-gray-400">
                  {resumen.consolidado
                    ? `Consolidado con el cierre del ${new Date(resumen.cierre.iso).toLocaleDateString('es-CO', { timeZone: 'America/Bogota' })}${resumen.taAsumido ? ' (TA sin dato, asumido cumplido)' : ''}. Es lo que liquida /admin/liquidaciones.`
                    : `Proyección a hoy: ${resumen.encuestaAsumida ? 'encuesta asumida contestada' : 'encuesta contestada'}${resumen.taAsumido ? ', TA asumido cumplido' : ''}. El consolidado se fija al cierre del servicio.`}
                </p>
              </div>
            )
          }

          // ── Particular ──
          const totalCliente = Number(cot?.total ?? 0) > 0
            ? Number(cot?.total)
            : precioClienteServicio(
                solicitud.tipo_equipo,
                solicitud.tipo_solicitud,
                solicitud.es_garantia,
                cot as { total?: number | null } | null,
                (solicitud as unknown as { recargo_weekend_aplicado?: number | null }).recargo_weekend_aplicado,
              )
          if (!totalCliente || totalCliente <= 0) {
            const cobro = renderCobroFaltante()
            return cobro ? (
              <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5 space-y-2">
                <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">💰 Cobros al cliente</h2>
                <ProgresoPagoCliente solicitud={solicitud as unknown as SolicitudParaEtapaPago} />
                {cobro}
              </div>
            ) : null
          }
          const baseVenta = Number(cot?.base_venta ?? 0) > 0 ? Number(cot?.base_venta) : Math.round(totalCliente / 1.19)
          const ivaVenta = Number(cot?.iva_venta ?? 0) > 0 ? Number(cot?.iva_venta) : totalCliente - baseVenta
          const pagoTec = solicitud.pago_tecnico ?? 0
          const margenBaird = Number(cot?.margen_baird ?? 0) > 0
            ? Number(cot?.margen_baird)
            : Math.max(0, baseVenta - pagoTec)
          // Código de descuento (2026-10-19): lo asume Baird, se resta del
          // saldo final. El pago al técnico no cambia.
          const descuentoSnap = descuentoDeSolicitud(solicitud as unknown as SolicitudParaEtapaPago)
          const descuentoMonto = descuentoClienteParaCobro(solicitud as unknown as SolicitudParaEtapaPago)
          return (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
              <div className="flex items-start justify-between gap-3 mb-3">
                <div>
                  <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">💰 Cuentas del servicio — Particular</h2>
                  <p className="text-[11px] text-gray-500 mt-1">
                    Venta al cliente <span className="font-mono font-semibold text-slate-700">{codigoServicio(id)}</span> — todo incluido, se factura
                    de forma independiente por servicio (los repuestos que compre el técnico en la tienda se ligan por este código).
                  </p>
                </div>
                <button
                  type="button"
                  onClick={descargarFichaFacturacion}
                  disabled={descargandoFicha}
                  className="shrink-0 text-xs font-semibold px-3 py-2 rounded-lg border border-slate-300 text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                  title="Excel con los datos de esta venta para Siigo (tercero, ítems, IVA, pagos Wompi)"
                >
                  {descargandoFicha ? 'Generando…' : '🧾 Ficha de facturación'}
                </button>
              </div>
              {errorFicha && <p className="text-xs text-red-600 mb-2">{errorFicha}</p>}
              <div className="space-y-1.5">
                <Fila label="Total que paga el cliente a Baird (IVA incluido)" valor={totalCliente} bold verde />
                {descuentoSnap && (
                  <>
                    <Fila label={`🏷️ Descuento código ${descuentoSnap.codigo} (${describirDescuento(descuentoSnap)}, en el saldo final)`} valor={-descuentoMonto} />
                    <Fila label="Total neto que paga el cliente" valor={Math.max(0, totalCliente - descuentoMonto)} bold verde />
                  </>
                )}
                <Fila label="Base gravable (sin IVA)" valor={baseVenta} />
                <Fila label="IVA 19%" valor={ivaVenta} />
                <Fila label="Pago al técnico (neto)" valor={pagoTec} />
                <Fila label={descuentoSnap ? 'Margen Baird (antes de IVA y de descuento)' : 'Margen Baird (antes de IVA)'} valor={margenBaird} bold />
                {descuentoSnap && descuentoMonto > 0 && (
                  <Fila label="Margen Baird tras el descuento (sin IVA)" valor={margenBaird - Math.round(descuentoMonto / 1.19)} bold />
                )}
              </div>
              {/* Recaudo online (Wompi) — capa paralela: en qué cobro va el
                  cliente (anticipo → abono → saldo). Se refresca solo cada
                  10 s; el botón fuerza la verificación contra Wompi. */}
              <div className="mt-3 pt-3 border-t border-gray-100 space-y-2 text-xs">
                <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wider">Cobros al cliente</p>
                <ProgresoPagoCliente solicitud={solicitud as unknown as SolicitudParaEtapaPago} />
                {renderCobroFaltante()}
                {solicitud.ultimo_pago_at && (
                  <p className="text-[11px] text-gray-500">
                    Último pago recibido: {new Date(solicitud.ultimo_pago_at).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })}
                  </p>
                )}
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="text"
                    value={txManual}
                    onChange={e => setTxManual(e.target.value)}
                    placeholder="N° transacción Wompi (opcional)"
                    className="flex-1 min-w-[180px] text-xs border border-gray-300 rounded-lg px-2 py-1.5 font-mono"
                    aria-label="Número de transacción de Wompi"
                  />
                  <button
                    type="button"
                    onClick={verificarPagosWompi}
                    disabled={verificandoPagos}
                    className="text-xs font-semibold px-3 py-1.5 rounded-lg border border-emerald-300 text-emerald-700 hover:bg-emerald-50 disabled:opacity-50"
                    title="Consulta Wompi y registra los pagos de este servicio que falten (idempotente)"
                  >
                    {verificandoPagos ? 'Verificando…' : '🔄 Verificar pagos en Wompi'}
                  </button>
                </div>
                {resultadoVerificacion && (
                  <p className={`text-[11px] ${resultadoVerificacion.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
                    {resultadoVerificacion.texto}
                  </p>
                )}
                {/* Ledger + devoluciones (2026-10-21): cada pago aprobado se
                    puede devolver desde aquí (reembolso por API de Wompi) o
                    dejar constancia de una devolución hecha por fuera. */}
                {pagosLedger.length > 0 && (() => {
                  const TIPO_LABEL: Record<string, string> = { anticipo: 'Anticipo', abono: 'Abono repuestos', saldo: 'Saldo' }
                  const aprobados = pagosLedger.filter(p => p.estado === 'APPROVED')
                  const cancelada = solicitud.estado === 'cancelada'
                  return (
                    <div className="space-y-1.5 pt-1">
                      {cancelada && aprobados.length > 0 && !soloLectura && (
                        <p className="text-[11px] text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2 py-1.5">
                          ⚠️ Servicio cancelado con {aprobados.length === 1 ? 'un pago' : `${aprobados.length} pagos`} online aprobado{aprobados.length === 1 ? '' : 's'} —
                          revisa si corresponde devolverlo al cliente.
                        </p>
                      )}
                      <ul className="divide-y divide-gray-100 border border-gray-100 rounded-lg">
                        {pagosLedger.map(p => {
                          const devuelto = p.estado === 'VOIDED'
                          const aprobado = p.estado === 'APPROVED'
                          const fecha = p.pagado_at ?? p.created_at
                          return (
                            <li key={p.id} className="px-2 py-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
                              <span className={`font-semibold ${devuelto ? 'text-gray-400 line-through' : aprobado ? 'text-gray-800' : 'text-gray-500'}`}>
                                {TIPO_LABEL[p.tipo] ?? p.tipo} ${formatCOP(p.monto)}
                              </span>
                              <span className="text-[11px] text-gray-500">
                                {p.metodo ?? 'Wompi'} · {new Date(fecha).toLocaleDateString('es-CO', { day: '2-digit', month: 'short' })}
                                {p.transaccion_id && !p.externo ? ` · #${p.transaccion_id}` : ''}
                              </span>
                              {p.externo && (
                                <span className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-full px-2 py-0.5"
                                  title={`Registrado por ${p.externo.actor ?? 'admin'}${p.externo.nota ? ` · ${p.externo.nota}` : ''}`}>
                                  💵 Externo{p.externo.referencia_externa ? ` · ref. ${p.externo.referencia_externa}` : ''}
                                  {p.externo.evidencias.map((ev, i) => (
                                    <a key={i} href={ev.url} target="_blank" rel="noopener noreferrer" className="ml-1.5 underline">
                                      📎{p.externo!.evidencias.length > 1 ? i + 1 : ' comprobante'}
                                    </a>
                                  ))}
                                </span>
                              )}
                              {devuelto ? (
                                <span
                                  className="text-[11px] font-semibold text-violet-700 bg-violet-50 border border-violet-200 rounded-full px-2 py-0.5"
                                  title={p.devolucion ? `${p.devolucion.via} · ${p.devolucion.actor}${p.devolucion.nota ? ` · ${p.devolucion.nota}` : ''}` : 'Anulada en Wompi'}
                                >
                                  ↩️ Devuelto{p.devolucion?.at ? ` ${new Date(p.devolucion.at).toLocaleDateString('es-CO', { day: '2-digit', month: 'short' })}` : ''}
                                </span>
                              ) : !aprobado ? (
                                <span className="text-[11px] text-gray-400">{p.estado}</span>
                              ) : !soloLectura ? (
                                <span className="ml-auto flex items-center gap-1">
                                  {!p.externo && (
                                    <button
                                      type="button"
                                      onClick={() => devolverPago(p, 'wompi')}
                                      disabled={devolviendoId !== null}
                                      className="text-[11px] font-semibold px-2 py-1 rounded-lg border border-violet-300 text-violet-700 hover:bg-violet-50 disabled:opacity-50"
                                      title="Reembolsa el pago completo al medio de pago original a través del API de Wompi"
                                    >
                                      {devolviendoId === p.id ? 'Devolviendo…' : '↩️ Devolver por Wompi'}
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() => devolverPago(p, 'manual')}
                                    disabled={devolviendoId !== null}
                                    className="text-[11px] px-2 py-1 rounded-lg border border-gray-200 text-gray-500 hover:bg-gray-50 disabled:opacity-50"
                                    title="Ya lo devolviste desde el panel de Wompi o por transferencia: deja constancia sin llamar a Wompi"
                                  >
                                    Registrar devolución manual
                                  </button>
                                </span>
                              ) : null}
                            </li>
                          )
                        })}
                      </ul>
                      {resultadoDevolucion && (
                        <p className={`text-[11px] ${resultadoDevolucion.ok ? 'text-emerald-700' : 'text-amber-700'}`}>
                          {resultadoDevolucion.texto}
                        </p>
                      )}
                    </div>
                  )
                })()}
                {!soloLectura && !solicitud.es_garantia && solicitud.estado !== 'cancelada' && (
                  <div className="pt-1">
                    <PagoExternoForm
                      solicitudId={id}
                      montoSugerido={0}
                      onRegistrado={async () => { await cargarPagosLedger(); await refrescarPagoSolicitud() }}
                    />
                  </div>
                )}
                <p className="text-[11px] text-gray-400">
                  Pagos ONLINE (Wompi) y pagos externos con comprobante (💵). Un pago en sitio con QR no aparece aquí — el detalle está en el historial (evento 💰).
                  {!soloLectura && ' Las devoluciones por Wompi tardan de 1 a 15 días hábiles en verse en la cuenta del cliente según el banco.'}
                </p>
              </div>
              <p className="mt-3 text-[11px] text-gray-400">
                {Number(cot?.total ?? 0) > 0
                  ? 'Desglose persistido en la cotización aprobada por el cliente.'
                  : 'Tarifa fija de catálogo — el desglose exacto se consolida con la cotización o el cierre.'}
              </p>
            </div>
          )
        })()}

        {/* 🧾 Facturación (2026-10-22) — seguimiento facturada / no facturada por
            servicio, en ambos flujos. Único bloque operable por el rol lectura
            (logística): POST /api/admin/facturacion-estado. */}
        <FacturacionSolicitud
          solicitud={solicitud}
          onActualizada={(f) => {
            setSolicitud((prev) => (prev ? { ...prev, ...f } : prev))
            recargarEventos()
          }}
        />

        {/* Diagnosis & Fault Code — visible para warranty Y particular cuando hay diagnóstico */}
        {(() => {
          const triaje = (solicitud as unknown as Record<string, unknown>).triaje_resultado as Record<string, unknown> | null
          const cotizacion = (solicitud as unknown as Record<string, unknown>).cotizacion as Record<string, unknown> | null
          if (!triaje?.diagnostico_tecnico) return null

          // Productos vienen de triaje_resultado (siempre poblado) con fallback a cotizacion.
          type ProdNec = { sku: string; descripcion: string; cantidad: number; precio_unitario?: number; subtotal?: number; imagen_url?: string }
          type ProdRec = { nombre: string; descripcion: string }
          const productosNec = (triaje.productos_necesarios as ProdNec[] | undefined)
            ?? (cotizacion?.productos_necesarios as ProdNec[] | undefined)
            ?? []
          const productosRec = (triaje.productos_recomendados as ProdRec[] | undefined)
            ?? (cotizacion?.productos_recomendados as ProdRec[] | undefined)
            ?? []

          return (
            <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
              <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-4">Diagnostico del tecnico</h2>

              {/* Fault code badge (warranty only) */}
              {!!triaje.codigo_falla && (
                <div className="flex items-center gap-4 mb-4 bg-purple-50 rounded-xl p-4 border border-purple-100">
                  <div className="w-14 h-14 rounded-xl bg-purple-600 text-white flex flex-col items-center justify-center shrink-0">
                    <span className="text-[8px] uppercase font-semibold opacity-80">Falla</span>
                    <span className="text-lg font-extrabold leading-none">{String(triaje.codigo_falla)}</span>
                  </div>
                  <div>
                    <p className="text-sm font-bold text-slate-900">{String(triaje.descripcion_falla ?? '')}</p>
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {!!triaje.familia_falla && (
                        <span className="text-[10px] bg-blue-100 text-blue-700 px-2 py-0.5 rounded-full font-medium">{String(triaje.familia_falla)}</span>
                      )}
                      {!!triaje.sistema_falla && (
                        <span className="text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full font-medium">{String(triaje.sistema_falla)}</span>
                      )}
                      {!!triaje.componente_falla && (
                        <span className="text-[10px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded-full font-medium">{String(triaje.componente_falla)}</span>
                      )}
                      {!!triaje.complejidad_falla && (
                        <span className="text-[10px] bg-orange-100 text-orange-700 px-2 py-0.5 rounded-full font-medium">{String(triaje.complejidad_falla)}</span>
                      )}
                    </div>
                  </div>
                </div>
              )}

              <dl className="space-y-3 mb-4">
                <div>
                  <dt className="text-xs text-gray-500">Diagnostico</dt>
                  <dd className="text-sm text-slate-900 bg-gray-50 rounded-lg p-3 whitespace-pre-wrap">{String(triaje.diagnostico_tecnico)}</dd>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
                  {!!triaje.complejidad && (
                    <div>
                      <dt className="text-xs text-gray-500">Complejidad</dt>
                      <dd className="text-sm font-medium text-slate-900">
                        {String(triaje.complejidad)}
                        {triaje.codigo_complejidad ? ` (Cod. ${String(triaje.codigo_complejidad)})` : ''}
                      </dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-xs text-gray-500">Diagnosticado</dt>
                    <dd className="text-sm text-slate-900">{triaje.diagnosticado_at ? new Date(String(triaje.diagnosticado_at)).toLocaleString('es-CO') : '—'}</dd>
                  </div>
                  {!!triaje.siguiente_paso && (
                    <div>
                      <dt className="text-xs text-gray-500">Siguiente paso</dt>
                      <dd className="text-sm font-medium text-slate-900">
                        {triaje.mantenimiento_catalogo || cotizacion?.mantenimiento_catalogo
                          ? 'reparar — precio predeterminado (mantenimiento)'
                          : String(triaje.siguiente_paso)}
                      </dd>
                    </div>
                  )}
                </div>
                {/* Reparación con precio predeterminado (2026-10-12): el técnico
                    eligió cobrar la tabla de mantenimiento por electrodoméstico en
                    vez de cotizar. Etiqueta clara para Baird. */}
                {Boolean(triaje.mantenimiento_catalogo || cotizacion?.mantenimiento_catalogo) && (
                  <div className="mb-4 rounded-lg bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-900">
                    🧼 <strong>Reparación con precio predeterminado:</strong> se cobra el precio fijo de mantenimiento de {solicitud.tipo_equipo} (tabla Baird + recargo finde si aplica). No hubo cotización libre; el técnico recibe el neto de tarifa fija.
                  </div>
                )}
                {/* Legacy field — solo si no hay productos_necesarios (cotizaciones viejas) */}
                {!productosNec.length && !!triaje.repuestos_detalle && (
                  <div>
                    <dt className="text-xs text-gray-500">Repuestos (legacy)</dt>
                    <dd className="text-sm text-slate-900 bg-gray-50 rounded-lg p-2">{String(triaje.repuestos_detalle)}</dd>
                  </div>
                )}
              </dl>

              {/* Productos necesarios — visibles siempre */}
              <div className="mb-4">
                <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                  🔧 Productos necesarios {productosNec.length > 0 && `(${productosNec.length})`}
                </h3>
                {productosNec.length === 0 ? (
                  <p className="text-sm text-gray-400 italic">El técnico no listó productos necesarios.</p>
                ) : (
                  <div className="space-y-2">
                    {productosNec.map((p, i) => {
                      const tienePrecio = typeof p.precio_unitario === 'number' && p.precio_unitario > 0
                      return (
                        <div key={`${p.sku}-${i}`} className="bg-fuchsia-50 border border-fuchsia-200 rounded-xl p-3">
                          <div className="flex items-start justify-between gap-2 flex-wrap">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1 flex-wrap">
                                <span className="font-mono text-sm font-bold text-fuchsia-900">{p.sku}</span>
                                <span className="text-xs text-fuchsia-700 bg-white px-2 py-0.5 rounded-full">cantidad: {p.cantidad}</span>
                              </div>
                              <p className="text-sm text-slate-800">{p.descripcion}</p>
                              {p.imagen_url && (
                                <a href={p.imagen_url} target="_blank" rel="noopener noreferrer" className="inline-block mt-2">
                                  <Image
                                    src={p.imagen_url}
                                    alt={`Foto ${p.sku}`}
                                    width={88}
                                    height={88}
                                    className="w-[88px] h-[88px] object-cover rounded-lg border border-fuchsia-200 hover:opacity-90 transition"
                                    unoptimized
                                  />
                                </a>
                              )}
                            </div>
                            {tienePrecio && (
                              <div className="text-right shrink-0">
                                <p className="text-xs text-gray-500">Precio unitario</p>
                                <p className="text-sm font-semibold text-slate-900">${formatCOP(p.precio_unitario ?? 0)}</p>
                                {typeof p.subtotal === 'number' && p.subtotal > 0 && (
                                  <p className="text-xs text-gray-600">Subtotal: ${formatCOP(p.subtotal)}</p>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Productos recomendados — visibles siempre */}
              <div>
                <h3 className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                  ✨ Productos recomendados {productosRec.length > 0 && `(${productosRec.length})`}
                </h3>
                {productosRec.length === 0 ? (
                  <p className="text-sm text-gray-400 italic">Sin recomendaciones.</p>
                ) : (
                  <ul className="text-sm text-slate-700 space-y-1 list-disc list-inside bg-blue-50 rounded-xl p-3 border border-blue-100">
                    {productosRec.map((p, i) => (
                      <li key={i}>
                        <span className="font-semibold text-slate-900">{p.nombre}</span>
                        {p.descripcion && <span className="text-gray-600"> — {p.descripcion}</span>}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )
        })()}

        {/* Assigned técnico */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-4">Tecnico asignado</h2>
          {solicitud.tecnico_preferido_id && (
            <div className="mb-3 rounded-lg border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
              <span className="font-semibold">Preferido por el cliente:</span>{' '}
              {tecnicoPreferidoNombre ?? 'técnico no encontrado'}
              {tecnicoAsignado && tecnicoAsignado.id === solicitud.tecnico_preferido_id && (
                <span className="ml-1 font-semibold text-green-700">· aceptó él</span>
              )}
              <span className="block text-[11px] text-sky-700 mt-0.5">
                La primera oferta fue solo a él. Si no acepta, &quot;Notificar técnicos&quot; la reenvía a todos los candidatos.
              </span>
            </div>
          )}
          {tecnicoAsignado ? (
            <dl className="space-y-3">
              <div>
                <dt className="text-xs text-gray-500">Nombre</dt>
                <dd className="text-sm font-medium text-slate-900">{tecnicoAsignado.nombre_completo}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">WhatsApp</dt>
                <dd className="text-sm text-slate-900">{tecnicoAsignado.whatsapp}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Ciudad</dt>
                <dd className="text-sm text-slate-900">{tecnicoAsignado.ciudad_pueblo}</dd>
              </div>
              <div>
                <dt className="text-xs text-gray-500">Especialidades</dt>
                <dd className="flex flex-wrap gap-1 mt-1">
                  {tecnicoAsignado.especialidades.map(e => (
                    <span key={e} className="text-[10px] font-medium bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full">{e}</span>
                  ))}
                </dd>
              </div>
              {/* Equipo que visita (2026-10-13): auxiliares elegidos para ESTE
                  servicio. Solo los activos + verificados llegan al cliente;
                  acá se muestra el estado real de cada uno para diagnosticar. */}
              {(() => {
                const ids = Array.isArray(solicitud?.auxiliares_ids) ? solicitud!.auxiliares_ids! : null
                if (ids === null) return null
                const equipo = ids.map(id => auxiliaresTecnico.find(a => a.id === id)).filter((a): a is AuxiliarRow => !!a)
                const colorEstado: Record<EstadoVerificacionAuxiliar, string> = {
                  verificado: 'bg-green-50 text-green-700 border-green-200',
                  pendiente: 'bg-amber-50 text-amber-700 border-amber-200',
                  rechazado: 'bg-red-50 text-red-700 border-red-200',
                }
                return (
                  <div>
                    <dt className="text-xs text-gray-500">Equipo que visita</dt>
                    {ids.length === 0 ? (
                      <dd className="text-sm text-slate-700 mt-0.5">Va solo (sin auxiliares)</dd>
                    ) : equipo.length === 0 ? (
                      <dd className="text-xs text-amber-700 mt-0.5">
                        {ids.length} auxiliar(es) en el servicio pero ninguno resuelve (dado de baja o de otro técnico): el cliente no ve a nadie más.
                      </dd>
                    ) : (
                      <dd className="mt-1 space-y-1">
                        {equipo.map(a => {
                          const est = (a.estado_verificacion ?? 'pendiente') as EstadoVerificacionAuxiliar
                          const visible = a.activo && est === 'verificado'
                          return (
                            <div key={a.id} className="flex items-center gap-2 text-sm">
                              <span className="font-medium text-slate-900">{a.nombre_completo}</span>
                              <span className="text-xs text-gray-500">{a.tipo_documento} {a.numero_documento}</span>
                              <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${colorEstado[est] ?? colorEstado.pendiente}`}>
                                {a.activo ? ESTADO_AUXILIAR_LABELS[est] ?? est : 'Dado de baja'}
                              </span>
                              {!visible && <span className="text-[10px] text-amber-700">no visible al cliente</span>}
                            </div>
                          )
                        })}
                      </dd>
                    )}
                  </div>
                )
              })()}
              <Link
                href={`/admin/tecnicos/${tecnicoAsignado.id}`}
                className="text-xs font-semibold text-blue-600 hover:text-blue-800 transition-colors inline-block mt-2"
              >
                Ver perfil del tecnico →
              </Link>
            </dl>
          ) : (
            <p className="text-sm text-gray-400">Ningun tecnico ha aceptado esta solicitud aun.</p>
          )}
          {/* Cambio manual de técnico (2026-10-26): cuando la programación quedó
              mal, el admin elige directo quién va. Solo estados vivos con horario. */}
          {!soloLectura && puedeCambiarTecnico(solicitud.estado) && (solicitud.horario_confirmado || solicitud.fecha_visita_at) && (
            <CambiarTecnicoAdmin
              solicitudId={id}
              tecnicoActualId={solicitud.tecnico_asignado_id}
              tecnicoActualNombre={tecnicoAsignado?.nombre_completo ?? null}
            />
          )}
        </div>

        {/* WhatsApp notifications */}
        <div className="bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-4">Notificaciones WhatsApp</h2>
          {notificaciones.length === 0 ? (
            <p className="text-sm text-gray-400">No se enviaron notificaciones para esta solicitud.</p>
          ) : (
            <div className="space-y-3">
              {notificaciones.map((n) => (
                <div key={n.id} className="flex items-center justify-between py-2 border-b border-gray-50 last:border-0">
                  <div>
                    <p className="text-sm font-medium text-slate-900">{n.tecnico_nombre ?? n.tecnico_id.slice(0, 8)}</p>
                    <p className="text-xs text-gray-400">Enviado: {new Date(n.enviado_at).toLocaleString('es-CO')}</p>
                    {n.respondido_at && (
                      <p className="text-xs text-gray-400">Respuesta: {new Date(n.respondido_at).toLocaleString('es-CO')}</p>
                    )}
                  </div>
                  <span className={`text-xs font-semibold px-2.5 py-1 rounded-full ${NOTIF_ESTILOS[n.estado] ?? 'bg-gray-100 text-gray-600'}`}>
                    {n.estado}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Cambiar fecha de servicio — calendario (fecha + franja). Materializa
          fecha_visita_at (aparece en la vista Calendario de /admin/solicitudes) y
          notifica a cliente, técnico y supervisores. Vía /api/admin/reagendar-solicitud.
          Reemplaza la edición de horario por texto libre (que no avisaba ni
          cargaba el calendario). El admin puede forzar fechas/franjas (con aviso). */}
      <div className="mt-6 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Cambiar fecha de servicio
        </h2>
        <p className="text-xs text-gray-500 mb-4">
          Elegí la nueva fecha y franja en el calendario. Al guardar se{' '}
          <strong>notifica por WhatsApp</strong> al cliente, al técnico asignado y a
          los supervisores con visibilidad del servicio, y la fecha queda cargada en
          la vista <strong>Calendario</strong>. Podés forzar hoy o franjas llenas (se
          avisa, no se bloquea); una fecha ya pasada no se admite.
        </p>
        {solicitud.horario_confirmado && (
          <p className="text-xs text-gray-500 mb-3">
            Fecha actual:{' '}
            <span className="font-semibold text-slate-800">{solicitud.horario_confirmado}</span>
          </p>
        )}
        <div className="flex flex-col sm:flex-row sm:items-start gap-4">
          <label className="block">
            <span className="block text-xs font-semibold text-gray-700 mb-1">📅 Nueva fecha</span>
            <input
              type="date"
              value={fechaReagenda}
              min={rangoFechaReagenda.min}
              max={rangoFechaReagenda.max}
              onChange={(e) => setFechaReagenda(e.target.value)}
              className={`border-2 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500 ${
                errorRangoFechaReagenda ? 'border-red-300' : 'border-gray-200'
              }`}
            />
            {errorRangoFechaReagenda ? (
              <span className="block text-[11px] text-red-600 mt-1">
                ⚠️ {errorRangoFechaReagenda}
              </span>
            ) : fechaReagenda ? (
              <span className="block text-[11px] text-gray-500 mt-1 capitalize">
                {formatFechaLargaLocal(fechaReagenda)}
              </span>
            ) : null}
          </label>
          <div className="flex-1">
            <span className="block text-xs font-semibold text-gray-700 mb-1">🕒 Franja horaria</span>
            <div className="grid grid-cols-2 gap-2 max-w-md">
              {FRANJAS_HORARIO.map(f => {
                const llena = franjasLlenasReagenda.includes(f.value)
                const sel = franjaReagenda === f.value
                return (
                  <button
                    key={f.value}
                    type="button"
                    onClick={() => setFranjaReagenda(f.value)}
                    className={`p-2.5 rounded-lg border-2 text-left transition ${
                      sel ? 'border-blue-600 bg-blue-50' : 'border-gray-200 hover:border-gray-300'
                    }`}
                  >
                    <div className="text-base leading-none">{f.icon}</div>
                    <div className="text-xs font-medium text-gray-900 mt-1">{f.label}</div>
                    {llena && <div className="text-[10px] font-semibold text-red-500 mt-0.5">Cupo lleno — forzar</div>}
                  </button>
                )
              })}
            </div>
          </div>
        </div>
        <label className="block mt-4 max-w-md">
          <span className="block text-xs font-semibold text-gray-700 mb-1">Motivo (opcional)</span>
          <input
            type="text"
            value={motivoReagenda}
            onChange={(e) => setMotivoReagenda(e.target.value)}
            placeholder="Ej: Cliente pidió cambio por teléfono"
            className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
          />
        </label>
        <div className="mt-4 flex items-center gap-3 flex-wrap">
          <button
            type="button"
            onClick={handleReagendar}
            disabled={reagendando || !fechaReagenda || !franjaReagenda || !!errorRangoFechaReagenda}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {reagendando ? 'Reprogramando…' : '📅 Reprogramar y notificar'}
          </button>
          <span className="text-[11px] text-gray-400">
            A supervisores les llega vía la plantilla <code>supervisor_reagendamiento_v1</code>.
          </span>
        </div>
        {resultadoReagenda && (
          <div className={`mt-3 rounded-lg p-3 text-sm ${
            resultadoReagenda.ok
              ? 'bg-green-50 border border-green-200 text-green-900'
              : 'bg-amber-50 border border-amber-200 text-amber-900'
          }`}>
            {resultadoReagenda.ok ? '✅ ' : '⚠️ '}{resultadoReagenda.mensaje}
          </div>
        )}
      </div>

      {/* Full photo gallery — todas las fotos del flujo en un solo lugar.
          Junta evidencias_diagnostico (de triaje_resultado / cotizacion) +
          fotos de completación + firma del técnico (oath) + firma del cliente.
          Cada foto se renderiza con etiqueta de fase para que el admin sepa
          de dónde viene (diagnóstico vs completación). */}
      {(() => {
        const triaje = (solicitud as unknown as Record<string, unknown>).triaje_resultado as Record<string, unknown> | null
        const cotizacion = (solicitud as unknown as Record<string, unknown>).cotizacion as Record<string, unknown> | null
        const diagFotosTriaje = (triaje?.evidencias_diagnostico as string[] | undefined) ?? []
        const diagFotosCot = (cotizacion?.evidencias_diagnostico as string[] | undefined) ?? []
        // Dedup en caso de que el mismo url esté en ambos (suele pasar en particular).
        const diagFotos = Array.from(new Set([...diagFotosTriaje, ...diagFotosCot]))
        const compFotos = evidencia?.fotos ?? []
        const adminArchivos = evidenciasAdmin.flatMap(e => archivosDeEvento(e))
        const total = diagFotos.length + compFotos.length + contarArchivosEvidenciaAdmin(evidenciasAdmin) + (evidencia?.oath_firma ? 1 : 0) + (evidencia?.firma_url ? 1 : 0)
        if (total === 0) return null

        return (
          <div className="mt-6 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
            <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-4">
              Galería completa del servicio ({total})
            </h2>

            {diagFotos.length > 0 && (
              <div className="mb-5">
                <h3 className="text-xs font-semibold text-purple-700 mb-2 flex items-center gap-1.5">
                  <span>🔍 Diagnóstico</span>
                  <span className="text-gray-400 font-normal">({diagFotos.length})</span>
                </h3>
                <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                  {diagFotos.map((url, i) => (
                    <MediaEvidencia key={`diag-${i}`} url={url} alt={`Diagnóstico ${i + 1}`} ring="hover:ring-purple-400" />
                  ))}
                </div>
              </div>
            )}

            {compFotos.length > 0 && (
              <div className="mb-5">
                <h3 className="text-xs font-semibold text-green-700 mb-2 flex items-center gap-1.5">
                  <span>✅ Completación</span>
                  <span className="text-gray-400 font-normal">({compFotos.length})</span>
                </h3>
                <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                  {compFotos.map((url, i) => (
                    <MediaEvidencia key={`comp-${i}`} url={url} alt={`Completación ${i + 1}`} ring="hover:ring-green-400" />
                  ))}
                </div>
              </div>
            )}

            {adminArchivos.length > 0 && (
              <div className="mb-5">
                <h3 className="text-xs font-semibold text-slate-700 mb-2 flex items-center gap-1.5">
                  <span>📎 Equipo Baird</span>
                  <span className="text-gray-400 font-normal">({adminArchivos.length})</span>
                </h3>
                <div className="grid grid-cols-3 sm:grid-cols-4 lg:grid-cols-6 gap-2">
                  {adminArchivos.map((a, i) => (
                    <MediaEvidencia key={`adm-${i}`} url={a.url} alt={a.nombre ?? `Equipo ${i + 1}`} ring="hover:ring-slate-500" />
                  ))}
                </div>
              </div>
            )}

            {(evidencia?.oath_firma || evidencia?.firma_url) && (
              <div>
                <h3 className="text-xs font-semibold text-gray-500 mb-2">Firmas</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {evidencia?.oath_firma && (
                    <div className="border border-gray-200 rounded-lg p-2 bg-gray-50">
                      <p className="text-[10px] text-purple-700 font-semibold uppercase tracking-wide mb-1">Oath técnico</p>
                      <div className="relative h-20 bg-white rounded">
                        <Image src={evidencia.oath_firma} alt="Oath técnico" fill className="object-contain" />
                      </div>
                      {evidencia.oath_firmado_at && (
                        <p className="text-[10px] text-gray-400 mt-1">{new Date(evidencia.oath_firmado_at).toLocaleString('es-CO')}</p>
                      )}
                    </div>
                  )}
                  {evidencia?.firma_url && (
                    <div className="border border-gray-200 rounded-lg p-2 bg-gray-50">
                      <p className="text-[10px] text-green-700 font-semibold uppercase tracking-wide mb-1">Firma cliente</p>
                      <div className="relative h-20 bg-white rounded">
                        <Image src={evidencia.firma_url} alt="Firma cliente" fill className="object-contain" />
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        )
      })()}

      {/* Evidencia adicional del equipo (2026-10-20): fotos/videos/PDF que el
          admin recibe por fuera del flujo. Subida directa a Storage + evento
          nota_admin/origen evidencia_admin vía /api/admin/evidencias. */}
      {solicitud && (
        <EvidenciaAdminSeccion
          solicitudId={solicitud.id}
          eventos={evidenciasAdmin}
          soloLectura={soloLectura}
          onSubido={recargarEventos}
        />
      )}

      {/* Service evidence */}
      {evidencia && (
        <div className="mt-6 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-4">
            Evidencia del servicio
          </h2>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Photos */}
            <div>
              <h3 className="text-xs font-semibold text-gray-500 mb-2">Fotos ({evidencia.fotos.length})</h3>
              <div className="grid grid-cols-3 gap-2">
                {evidencia.fotos.map((url, i) => (
                  <MediaEvidencia key={i} url={url} alt={`Evidencia ${i + 1}`} ring="hover:ring-green-400" />
                ))}
              </div>
            </div>

            {/* Checklist + details */}
            <div className="space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-gray-500 mb-2">Checklist</h3>
                <div className="space-y-1.5">
                  {([
                    { key: 'diagnostico_realizado', label: 'Diagnóstico realizado' },
                    { key: 'pieza_reemplazada', label: 'Pieza reemplazada' },
                    { key: 'prueba_encendido', label: 'Prueba de encendido' },
                    { key: 'prueba_ciclo_completo', label: 'Prueba de ciclo completo' },
                    { key: 'limpieza_area', label: 'Limpieza del área' },
                    { key: 'explicacion_cliente', label: 'Explicación al cliente' },
                  ] as const).map(({ key, label }) => (
                    <div key={key} className="flex items-center gap-2 text-xs">
                      <span>{evidencia.checklist[key] ? '✅' : '⬜'}</span>
                      <span className={evidencia.checklist[key] ? 'text-gray-700' : 'text-gray-400'}>{label}</span>
                    </div>
                  ))}
                  {evidencia.checklist.pieza_detalle && (
                    <p className="text-xs text-gray-500 ml-6">Pieza: {evidencia.checklist.pieza_detalle}</p>
                  )}
                  {evidencia.checklist.notas_tecnico && (
                    <p className="text-xs text-gray-500 mt-2 bg-gray-50 rounded-lg p-2">
                      <span className="font-semibold">Notas:</span> {evidencia.checklist.notas_tecnico}
                    </p>
                  )}
                </div>
              </div>

              {/* Signature */}
              {evidencia.firma_url && (
                <div>
                  <h3 className="text-xs font-semibold text-gray-500 mb-2">Firma del cliente</h3>
                  <div className="relative h-20 bg-white border border-gray-200 rounded-lg overflow-hidden">
                    <Image src={evidencia.firma_url} alt="Firma" fill className="object-contain" />
                  </div>
                </div>
              )}

              {/* Metadata */}
              <div className="text-xs text-gray-400 space-y-1">
                <p>Completado: {new Date(evidencia.completado_at).toLocaleString('es-CO')}</p>
                {evidencia.gps_lat && evidencia.gps_lng && (
                  <p>GPS: {evidencia.gps_lat.toFixed(5)}, {evidencia.gps_lng.toFixed(5)}</p>
                )}
              </div>

              {/* Customer confirmation status */}
              <div className={`rounded-lg p-3 ${
                evidencia.confirmado === true ? 'bg-green-50 border border-green-200' :
                evidencia.confirmado === false ? 'bg-orange-50 border border-orange-200' :
                'bg-yellow-50 border border-yellow-200'
              }`}>
                <p className={`text-sm font-semibold ${
                  evidencia.confirmado === true ? 'text-green-800' :
                  evidencia.confirmado === false ? 'text-orange-800' :
                  'text-yellow-800'
                }`}>
                  {evidencia.confirmado === true ? '✅ Cliente confirmó satisfacción' :
                   evidencia.confirmado === false ? '⚠️ Cliente reportó un problema' :
                   '⏳ Esperando confirmación del cliente'}
                </p>
                {evidencia.confirmado_at && (
                  <p className="text-xs text-gray-500 mt-1">
                    {new Date(evidencia.confirmado_at).toLocaleString('es-CO')}
                  </p>
                )}
                {evidencia.cliente_comentario && (
                  <p className="text-xs mt-2 bg-white rounded p-2 text-gray-700">
                    {evidencia.cliente_comentario}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Re-send WhatsApp notification — gateado por horario_confirmado_at */}
      {(() => {
        // GUARD: el flujo siempre arranca con el cliente eligiendo horario.
        // Mientras horario_confirmado_at sea NULL (o el estado sea sin_agendar
        // tras timeout), reenviar significa pedirle al cliente que defina
        // fecha — NUNCA notificar técnicos. Esta UI refleja el guard que
        // /api/whatsapp/notify aplica server-side.
        const necesitaHorarioCliente =
          !solicitud.horario_confirmado_at || solicitud.estado === 'sin_agendar'
        // GUARD (2026-09-08): con técnico asignado NO se re-oferta. Antes el
        // botón re-notificaba a todos y bajaba el estado a 'notificada' con el
        // técnico puesto — el servicio desaparecía del portal del técnico.
        const yaTieneTecnico = !necesitaHorarioCliente && !!solicitud.tecnico_asignado_id

        const titulo = necesitaHorarioCliente
          ? 'Reenviar selección de horario al cliente'
          : 'Reenviar notificación WhatsApp a técnicos'
        const descripcion = necesitaHorarioCliente
          ? solicitud.estado === 'sin_agendar'
            ? 'La solicitud expiró. Al reenviar, se reactivará a pendiente_horario y el cliente recibirá la plantilla para elegir fecha y franja horaria. Los técnicos NO se notifican hasta que el cliente confirme.'
            : 'El cliente aún no ha confirmado horario. Mientras eso no pase no se puede notificar a técnicos — al reenviar se le envía la plantilla de selección de horario.'
          : yaTieneTecnico
            ? 'Esta solicitud ya tiene técnico asignado: no se reenvía la oferta a técnicos. Para reasignar, cambia el estado o quita el técnico primero. Para recordarle al cliente, usa "Reenviar último mensaje".'
            : 'El cliente ya confirmó horario. Esto envía de nuevo la oferta a los técnicos compatibles.'
        const labelBoton = necesitaHorarioCliente
          ? 'Enviar selección de horario al cliente'
          : 'Notificar técnicos'

        return (
          <div className="mt-6 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
            <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
              {titulo}
            </h2>
            <p className="text-xs text-gray-500 mb-3">{descripcion}</p>

            {/* Invitación dirigida (2026-10-22): mandar la oferta a UN técnico
                con prioridad, sin asignarlo (él acepta con su token). Si no
                responde, se vuelve a enviar a todos con la opción por defecto. */}
            {!necesitaHorarioCliente && !yaTieneTecnico && candidatosOferta.length > 0 && (
              <div className="mb-3">
                <label className="block text-xs font-semibold text-gray-600 mb-1" htmlFor="destino-oferta">
                  Enviar a
                </label>
                <select
                  id="destino-oferta"
                  value={destinoOferta}
                  onChange={e => setDestinoOferta(e.target.value)}
                  className="w-full sm:w-auto min-w-[16rem] px-3 py-2 border border-gray-300 rounded-lg text-sm bg-white"
                >
                  <option value="">Todos los candidatos ({candidatosOferta.length}) — el primero en aceptar gana</option>
                  {candidatosOferta.map(c => (
                    <option key={c.id} value={c.id}>
                      Solo a {c.nombre}{solicitud.tecnico_preferido_id === c.id ? ' (preferido por el cliente)' : ''} — invitación prioritaria
                    </option>
                  ))}
                </select>
                {destinoOferta && (
                  <p className="text-[11px] text-sky-800 mt-1">
                    ⭐ Le llega solo a él con &quot;PRIORIDAD PARA TI&quot;. No queda asignado: debe aceptar desde su WhatsApp.
                    Si no responde, elige &quot;Todos los candidatos&quot; y vuelve a notificar.
                  </p>
                )}
              </div>
            )}

            <div className="flex items-center gap-3 flex-wrap">
              <button
                onClick={async () => {
                  setReenviando(true)
                  setReenvioResult(null)
                  try {
                    const { data: { session } } = await supabase.auth.getSession()
                    if (!session) {
                      setReenvioResult({ error: 'Sesión expirada. Inicia sesión de nuevo.' })
                      setReenviando(false)
                      return
                    }
                    const res = await fetch('/api/whatsapp/notify', {
                      method: 'POST',
                      headers: {
                        'Content-Type': 'application/json',
                        Authorization: `Bearer ${session.access_token}`,
                      },
                      body: JSON.stringify({
                        solicitudId: id,
                        ...(destinoOferta && !necesitaHorarioCliente ? { soloTecnicoId: destinoOferta } : {}),
                      }),
                    })
                    const data = await res.json()
                    setReenvioResult(data)

                    // Refrescar la fila para que el botón refleje el estado
                    // post-acción (e.g., sin_agendar → pendiente_horario tras
                    // revivir, o notificada tras cliente confirma).
                    const { data: fresca } = await supabase
                      .from('solicitudes_servicio')
                      .select('estado, horario_confirmado, horario_confirmado_at, tecnico_asignado_id')
                      .eq('id', id)
                      .single()
                    if (fresca) {
                      setSolicitud(prev => (prev ? { ...prev, ...fresca } : prev))
                    }
                  } catch (e) {
                    setReenvioResult({ error: e instanceof Error ? e.message : String(e) })
                  }
                  setReenviando(false)
                }}
                disabled={reenviando || yaTieneTecnico}
                className={`px-4 py-2 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors ${
                  necesitaHorarioCliente
                    ? 'bg-blue-600 hover:bg-blue-700'
                    : 'bg-green-600 hover:bg-green-700'
                }`}
              >
                {reenviando
                  ? 'Enviando...'
                  : destinoOferta && !necesitaHorarioCliente
                    ? 'Invitar solo a ese técnico'
                    : labelBoton}
              </button>

              {yaTieneTecnico && (
                <span className="text-xs text-yellow-700 bg-yellow-50 px-3 py-1.5 rounded-lg">
                  Ya tiene técnico asignado — reenviar la oferta está bloqueado.
                </span>
              )}
            </div>

        {reenvioResult && (
          <div className={`mt-4 rounded-lg p-4 ${
            reenvioResult.error
              ? 'bg-red-50 border border-red-200'
              : (reenvioResult.notificados as number) > 0
                ? 'bg-green-50 border border-green-200'
                : 'bg-yellow-50 border border-yellow-200'
          }`}>
            <p className={`text-sm font-semibold mb-2 ${
              reenvioResult.error ? 'text-red-800' :
              (reenvioResult.notificados as number) > 0 ? 'text-green-800' :
              'text-yellow-800'
            }`}>
              {reenvioResult.error
                ? 'Error al enviar'
                : (reenvioResult.mensaje as string) ?? 'Resultado'}
            </p>

            {!reenvioResult.error && (
              <div className="grid grid-cols-2 gap-2 mb-3">
                <div className="text-xs">
                  <span className="text-gray-500">Tecnicos encontrados:</span>{' '}
                  <span className="font-semibold">{String(reenvioResult.matched ?? 0)}</span>
                </div>
                <div className="text-xs">
                  <span className="text-gray-500">Notificados exitosamente:</span>{' '}
                  <span className="font-semibold">{String(reenvioResult.notificados ?? 0)}</span>
                </div>
              </div>
            )}

            {(reenvioResult.diagnostico as string[])?.length > 0 && (
              <div className="mt-2">
                <p className="text-xs font-semibold text-amber-700 mb-1">Diagnostico:</p>
                {(reenvioResult.diagnostico as string[]).map((d: string, i: number) => (
                  <p key={i} className="text-xs text-amber-700 bg-amber-50 rounded px-2 py-1 mt-1 break-all">{d}</p>
                ))}
              </div>
            )}

            <details className="mt-3">
              <summary className="text-xs text-gray-500 cursor-pointer hover:text-gray-700">Ver respuesta JSON completa</summary>
              <pre className="text-xs bg-gray-100 rounded p-3 mt-2 overflow-x-auto whitespace-pre-wrap break-all">
                {JSON.stringify(reenvioResult, null, 2)}
              </pre>
            </details>
          </div>
        )}
      </div>
        )
      })()}

      {/* Reenviar último mensaje del flujo — herramienta de recuperación */}
      <div className="mt-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Reenviar último mensaje del flujo
        </h2>
        <p className="text-xs text-gray-500 mb-3">
          Si algo no llegó al cliente o al técnico (test mode, ventana 24h cerrada,
          error transitorio de Meta), este botón re-envía la plantilla que
          corresponde al estado actual.
        </p>
        <div className="flex items-center gap-3 flex-wrap">
          <button
            onClick={async () => {
              setReenviandoUltimo(true)
              setUltimoResult(null)
              try {
                const { data: { session } } = await supabase.auth.getSession()
                if (!session) {
                  setUltimoResult({ error: 'Sesión expirada. Inicia sesión de nuevo.' })
                  setReenviandoUltimo(false)
                  return
                }
                const res = await fetch('/api/admin/reenviar-ultimo-mensaje', {
                  method: 'POST',
                  headers: {
                    'Content-Type': 'application/json',
                    Authorization: `Bearer ${session.access_token}`,
                  },
                  body: JSON.stringify({ solicitudId: id }),
                })
                const data = await res.json()
                setUltimoResult(data)
                // El envío ya quedó en solicitud_eventos (se registra con
                // await desde 2026-10-09): refrescar el historial para que el
                // admin vea el WhatsApp sin recargar la página.
                await recargarEventos()
              } catch (e) {
                setUltimoResult({ error: e instanceof Error ? e.message : String(e) })
              }
              setReenviandoUltimo(false)
            }}
            disabled={reenviandoUltimo}
            className="px-4 py-2 bg-purple-600 hover:bg-purple-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {reenviandoUltimo ? 'Reenviando...' : '↻ Reenviar último mensaje'}
          </button>
          {solicitud.tecnico_asignado_id && (
            <button
              onClick={async () => {
                // Reenvía al TÉCNICO sus datos + botón "Abrir portal" (2026-10-09):
                // si el envío de asignación falló, sin esto no puede diagnosticar.
                setReenviandoUltimo(true)
                setUltimoResult(null)
                try {
                  const { data: { session } } = await supabase.auth.getSession()
                  if (!session) {
                    setUltimoResult({ error: 'Sesión expirada. Inicia sesión de nuevo.' })
                    setReenviandoUltimo(false)
                    return
                  }
                  const res = await fetch('/api/admin/reenviar-ultimo-mensaje', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${session.access_token}`,
                    },
                    body: JSON.stringify({ solicitudId: id, destinatario: 'tecnico' }),
                  })
                  setUltimoResult(await res.json())
                } catch (e) {
                  setUltimoResult({ error: e instanceof Error ? e.message : String(e) })
                }
                setReenviandoUltimo(false)
              }}
              disabled={reenviandoUltimo}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              title="Reenvía al técnico asignado los datos del cliente y el botón Abrir portal (servicio_asignado_tecnico_v4)"
            >
              📲 Reenviar portal al técnico
            </button>
          )}
          <span className="text-xs text-gray-500">Estado actual: <span className="font-mono">{solicitud.estado}</span></span>
        </div>

        {ultimoResult && (
          <div className={`mt-3 rounded-lg p-3 text-sm ${
            ultimoResult.ok
              ? 'bg-green-50 border border-green-200 text-green-900'
              : 'bg-amber-50 border border-amber-200 text-amber-900'
          }`}>
            <p className="font-semibold mb-1">
              {ultimoResult.ok ? '✅ Enviado' : '⚠️ No enviado'} — {String(ultimoResult.accion ?? '')}
            </p>
            {ultimoResult.destinatario ? (
              <p className="text-xs">Destinatario: <strong>{String(ultimoResult.destinatario)}</strong></p>
            ) : null}
            {ultimoResult.mensaje ? (
              <p className="text-xs mt-1">{String(ultimoResult.mensaje)}</p>
            ) : null}
            {ultimoResult.error ? (
              <p className="text-xs mt-1 font-mono">{String(ultimoResult.error)}</p>
            ) : null}
            {ultimoResult.filtered ? (
              <p className="text-xs mt-1 bg-red-100 text-red-900 px-2 py-1 rounded font-semibold">
                ⚠️ Filtrado por BAIRD_TEST_PHONE_WHITELIST — revisar env vars de Vercel
              </p>
            ) : null}
          </div>
        )}
      </div>

      {/* ➕ Servicios adicionales en el mismo caso (2026-12-18) — solo particular
          con cotización. Vía /api/admin/servicios-adicionales. */}
      <ServiciosAdicionalesAdmin
        solicitudId={solicitud.id}
        estado={solicitud.estado}
        esGarantia={solicitud.es_garantia}
        cotizacion={(solicitud as unknown as Record<string, unknown>).cotizacion}
        creadaEn={solicitud.created_at}
        soloLectura={soloLectura}
        onGuardado={(cambios) => setSolicitud(prev => (prev ? ({ ...prev, ...cambios } as unknown as Solicitud) : prev))}
      />

      {/* Actualizar valor del servicio — solo flujo particular con cotización.
          Sobreescribe cotizacion.total, reabre la aprobación (estado →
          cotizacion_enviada) y le avisa al cliente por WhatsApp
          (plantilla valor_actualizado_cliente_v1). NO toca pago_tecnico.
          Vía /api/admin/actualizar-valor. */}
      {(() => {
        if (solicitud.es_garantia) return null
        const cot = (solicitud as unknown as Record<string, unknown>).cotizacion as
          | { total?: number; token?: string }
          | null
        if (!cot?.token) return null
        const valorActual = typeof cot.total === 'number' ? cot.total : 0
        return (
          <div className="mt-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
            <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
              Actualizar valor del servicio
            </h2>
            <p className="text-xs text-gray-500 mb-3">
              Ajusta el valor que paga el <strong>cliente</strong> por este servicio
              particular. Reabre la aprobación (estado → <strong>Cotización
              enviada</strong>) y le envía un WhatsApp al cliente con el nuevo valor
              para que lo confirme. No modifica el pago al técnico.
            </p>
            <div className="inline-flex items-center gap-2 mb-3 px-3 py-1.5 bg-gray-50 border border-gray-200 rounded-lg">
              <span className="text-xs text-gray-500">Valor actual:</span>
              <span className="text-sm font-semibold text-gray-900">
                ${valorActual.toLocaleString('es-CO')} COP
              </span>
            </div>
            <div className="flex items-end gap-3 flex-wrap">
              <label className="block">
                <span className="block text-xs font-semibold text-gray-700 mb-1">Nuevo valor (COP)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={nuevoValorInput}
                  onChange={(e) => setNuevoValorInput(e.target.value)}
                  placeholder="Ej: 430000"
                  className="border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
                />
              </label>
              <label className="block flex-1 min-w-[200px]">
                <span className="block text-xs font-semibold text-gray-700 mb-1">Motivo (opcional)</span>
                <input
                  type="text"
                  value={motivoValor}
                  onChange={(e) => setMotivoValor(e.target.value)}
                  placeholder="Ej: Se sumó repuesto adicional"
                  className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
                />
              </label>
              <button
                onClick={handleActualizarValor}
                disabled={actualizandoValor}
                className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {actualizandoValor ? 'Guardando...' : 'Guardar y notificar'}
              </button>
            </div>

            {resultadoValor && (
              <div className={`mt-3 rounded-lg p-3 text-sm ${
                resultadoValor.ok
                  ? 'bg-green-50 border border-green-200 text-green-900'
                  : 'bg-amber-50 border border-amber-200 text-amber-900'
              }`}>
                {resultadoValor.ok ? '✅ ' : '⚠️ '}{resultadoValor.mensaje}
              </div>
            )}
          </div>
        )
      })()}

      {/* Cobro final del servicio (2026-10-12) — solo particular, con el
          servicio ya realizado (confirmacion_pendiente / completada). Fija a
          mano cotizacion.total y manda al cliente el link de pago Wompi del
          saldo (+ reenvía la encuesta si aún no la respondió). No cambia el
          estado ni el pago al técnico. Vía /api/admin/cobro-final. */}
      {(() => {
        if (solicitud.es_garantia) return null
        if (!['confirmacion_pendiente', 'completada'].includes(solicitud.estado ?? '')) return null
        const rec = solicitud as unknown as Record<string, unknown>
        const resumen = etapaPagoCliente(solicitud as unknown as SolicitudParaEtapaPago)
        const totalActual = resumen?.total ?? 0
        const pagado = resumen?.pagado ?? 0
        const descuentoActual = resumen?.descuento ?? 0
        const yaPagado = Boolean(rec.saldo_pagado_at)
        const encuestaPendiente = solicitud.estado === 'confirmacion_pendiente'
        return (
          <div className="mt-4 bg-white rounded-xl border border-emerald-200 shadow-sm p-5">
            <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
              Cobro final del servicio
            </h2>
            <p className="text-xs text-gray-500 mb-3">
              Fija a mano el valor final que paga el <strong>cliente</strong> por este
              servicio ya realizado y envíale por WhatsApp el link de pago <strong>Wompi</strong> del
              saldo{encuestaPendiente ? ' junto con la encuesta de confirmación' : ''}. Lo pagado en
              línea se descuenta solo. No cambia el estado ni el pago al técnico.
            </p>
            <div className="flex flex-wrap gap-2 mb-3">
              <span className="inline-flex items-center gap-2 px-3 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-600">
                Total actual: <strong className="text-gray-900">${totalActual.toLocaleString('es-CO')} COP</strong>
              </span>
              <span className="inline-flex items-center gap-2 px-3 py-1.5 bg-gray-50 border border-gray-200 rounded-lg text-xs text-gray-600">
                Pagado en línea: <strong className="text-gray-900">${pagado.toLocaleString('es-CO')} COP</strong>
              </span>
              {rec.descuento_codigo ? (
                <span className="inline-flex items-center gap-2 px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800">
                  🏷️ Código {String(rec.descuento_codigo)}: −${descuentoActual.toLocaleString('es-CO')} COP se restan del saldo (el valor que fijes es el total <strong>antes</strong> del descuento)
                </span>
              ) : null}
              {yaPagado && (
                <span className="inline-flex items-center px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-800 font-semibold">
                  ✅ Saldo final ya pagado — no se puede cambiar el cobro
                </span>
              )}
            </div>
            {!yaPagado && (
              <>
                <div className="flex items-end gap-3 flex-wrap">
                  <label className="block">
                    <span className="block text-xs font-semibold text-gray-700 mb-1">Valor final al cliente (COP)</span>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={cobroFinalInput}
                      onChange={(e) => setCobroFinalInput(e.target.value)}
                      placeholder={totalActual > 0 ? String(totalActual) : 'Ej: 150000'}
                      className="border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
                    />
                  </label>
                  <label className="block flex-1 min-w-[200px]">
                    <span className="block text-xs font-semibold text-gray-700 mb-1">Motivo (opcional)</span>
                    <input
                      type="text"
                      value={motivoCobroFinal}
                      onChange={(e) => setMotivoCobroFinal(e.target.value)}
                      placeholder="Ej: Se cambió un repuesto adicional en sitio"
                      className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-emerald-500"
                    />
                  </label>
                  <button
                    onClick={handleCobroFinal}
                    disabled={enviandoCobroFinal}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  >
                    {enviandoCobroFinal ? 'Enviando...' : '💳 Fijar cobro y enviar por Wompi'}
                  </button>
                </div>
                {encuestaPendiente && (
                  <label className="mt-3 inline-flex items-center gap-2 text-xs text-gray-700">
                    <input
                      type="checkbox"
                      checked={reenviarEncuesta}
                      onChange={(e) => setReenviarEncuesta(e.target.checked)}
                      className="rounded border-gray-300"
                    />
                    Reenviar también la encuesta de confirmación (el cliente aún no la responde)
                  </label>
                )}
              </>
            )}
            {resultadoCobroFinal && (
              <div className={`mt-3 rounded-lg p-3 text-sm ${
                resultadoCobroFinal.ok
                  ? 'bg-green-50 border border-green-200 text-green-900'
                  : 'bg-amber-50 border border-amber-200 text-amber-900'
              }`}>
                {resultadoCobroFinal.ok ? '✅ ' : '⚠️ '}{resultadoCobroFinal.mensaje}
              </div>
            )}
          </div>
        )
      })()}

      {/* Pedir repuestos en garantía — avisa a los supervisores con visibilidad
          de la marca (SKU, modelo, No. de garantía, dirección y diagnóstico del
          técnico). Solo garantía. NO cambia estado.
          Vía /api/admin/pedir-repuesto-supervisores. */}
      {solicitud.es_garantia && (
        <div className="mt-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
            Pedir repuestos en garantía
          </h2>
          <p className="text-xs text-gray-500 mb-3">
            Envía a los supervisores con <strong>visibilidad de la marca</strong> de
            este servicio el pedido de repuesto con todo lo necesario para
            gestionarlo ante la marca: <strong>SKU, modelo, No. de garantía,
            dirección del cliente y el diagnóstico del técnico</strong>. No cambia el
            estado de la solicitud.
          </p>
          <div className="flex items-center gap-3 flex-wrap">
            <button
              onClick={async () => {
                setPidiendoRepuesto(true)
                setResultadoRepuesto(null)
                try {
                  const { data: { session } } = await supabase.auth.getSession()
                  if (!session) {
                    setResultadoRepuesto({ ok: false, mensaje: 'Sesión expirada. Inicia sesión de nuevo.' })
                    setPidiendoRepuesto(false)
                    return
                  }
                  const res = await fetch('/api/admin/pedir-repuesto-supervisores', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/json',
                      Authorization: `Bearer ${session.access_token}`,
                    },
                    body: JSON.stringify({ solicitudId: id }),
                  })
                  const data = await res.json()
                  setResultadoRepuesto({ ok: !!data.ok, mensaje: data.mensaje ?? data.error ?? 'Sin respuesta' })
                } catch (e) {
                  setResultadoRepuesto({ ok: false, mensaje: e instanceof Error ? e.message : String(e) })
                }
                setPidiendoRepuesto(false)
              }}
              disabled={pidiendoRepuesto || repuestosRegistrados.length === 0}
              title={repuestosRegistrados.length === 0 ? 'Sin repuesto especificado: el técnico debe registrarlo en el diagnóstico' : undefined}
              className="px-4 py-2 bg-fuchsia-600 hover:bg-fuchsia-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {pidiendoRepuesto ? 'Enviando...' : '📦 Pedir repuesto a supervisores'}
            </button>
            <span className="text-xs text-gray-500">
              Los SKU se toman de los repuestos registrados en la solicitud.
            </span>
          </div>

          {repuestosRegistrados.length === 0 ? (
            <p className="mt-3 text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
              ⛔ <strong>Sin repuesto especificado.</strong> No se puede enviar el pedido a supervisores hasta
              que el técnico registre el repuesto (SKU) en su diagnóstico con &quot;esperar repuesto&quot;.
            </p>
          ) : (
            <ul className="mt-3 space-y-1">
              {repuestosRegistrados.map((r, i) => (
                <li key={`${r.sku}-${i}`} className="text-xs text-slate-700 bg-slate-50 rounded px-3 py-1.5">
                  <span className="font-mono font-semibold">{r.sku}</span>
                  {Number(r.cantidad) > 1 && <span className="ml-1">x{r.cantidad}</span>}
                  {r.descripcion && <span className="ml-2 text-gray-600">{r.descripcion}</span>}
                  {r.estado && <span className="ml-2 text-[10px] uppercase text-gray-400">{r.estado}</span>}
                </li>
              ))}
            </ul>
          )}

          {resultadoRepuesto && (
            <div className={`mt-3 rounded-lg p-3 text-sm ${
              resultadoRepuesto.ok
                ? 'bg-green-50 border border-green-200 text-green-900'
                : 'bg-amber-50 border border-amber-200 text-amber-900'
            }`}>
              {resultadoRepuesto.ok ? '✅ ' : '⚠️ '}{resultadoRepuesto.mensaje}
            </div>
          )}
        </div>
      )}

      {/* Cambiar estado manualmente — herramienta de recuperación.
          Para destrabar una solicitud cuando el flujo automático no avanzó
          (p. ej. el técnico o el cliente perdió señal y la transición nunca
          se disparó). Toda transición queda en solicitud_eventos via
          /api/admin/cambiar-estado. NO envía WhatsApp.
          Oculto para el rol lectura (logística): es solo escritura. */}
      {!soloLectura && (
      <div className="mt-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Cambiar estado manualmente
        </h2>
        <p className="text-xs text-gray-500 mb-3">
          Fuerza el estado de la solicitud cuando el flujo quedó atascado (por
          ejemplo, el técnico o el cliente perdió conexión y la transición
          automática nunca se disparó). <strong>No envía WhatsApp</strong> — si
          querés avisar al cliente o al técnico, usá &ldquo;Reenviar último
          mensaje&rdquo;. Todo cambio queda registrado en el audit log.
        </p>
        <div className="flex items-end gap-3 flex-wrap">
          <label className="block">
            <span className="block text-xs font-semibold text-gray-700 mb-1">Nuevo estado</span>
            <select
              value={estadoSeleccionado || solicitud.estado}
              onChange={(e) => setEstadoSeleccionado(e.target.value)}
              className="border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
            >
              {ESTADOS_VALIDOS.map((e) => (
                <option key={e} value={e}>
                  {(ESTADO_LABELS[e] ?? e)}{e === solicitud.estado ? ' (actual)' : ''}
                </option>
              ))}
            </select>
          </label>
          <label className="block flex-1 min-w-[200px]">
            <span className="block text-xs font-semibold text-gray-700 mb-1">Motivo (opcional)</span>
            <input
              type="text"
              value={motivoEstado}
              onChange={(e) => setMotivoEstado(e.target.value)}
              placeholder="Ej: Técnico completó pero perdió señal"
              className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
            />
          </label>
          <button
            onClick={handleCambiarEstado}
            disabled={cambiandoEstado}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
          >
            {cambiandoEstado ? 'Cambiando...' : 'Cambiar estado'}
          </button>
        </div>

        {resultadoEstado && (
          <div className={`mt-3 rounded-lg p-3 text-sm ${
            resultadoEstado.ok
              ? 'bg-green-50 border border-green-200 text-green-900'
              : 'bg-amber-50 border border-amber-200 text-amber-900'
          }`}>
            {resultadoEstado.ok ? '✅ ' : '⚠️ '}{resultadoEstado.mensaje}
          </div>
        )}
      </div>
      )}

      {/* Confirmación de la visita por el técnico (2026-10-22,
          docs/PROTOCOLO-VISITA.md § Fase 0). Sin liberación automática: el
          cron solo recuerda (técnico) y alerta (equipo); acá el admin confirma
          por llamada o suelta al técnico y reoferta URGENTE. */}
      {(solicitud.estado === 'asignada' || solicitud.visita_confirmada_at) && solicitud.tecnico_asignado_id && (
        <div className="mt-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
            📅 Confirmación de la visita
          </h2>
          <p className="text-sm text-slate-900">
            {solicitud.visita_confirmada_at ? (
              <>
                ✅ <span className="font-semibold">Confirmada</span>
                {' '}
                {solicitud.visita_confirmada_por === 'aceptacion'
                  ? 'al aceptar (visita a menos de 36 h)'
                  : solicitud.visita_confirmada_por === 'admin'
                    ? 'por el equipo (llamada)'
                    : 'por el técnico desde su portal'}
                {' · '}
                {new Date(solicitud.visita_confirmada_at).toLocaleString('es-CO', { timeZone: 'America/Bogota', dateStyle: 'short', timeStyle: 'short' })}
              </>
            ) : (
              <>⏳ <span className="font-semibold">El técnico aún no ha confirmado</span> que va a esta visita.</>
            )}
            {solicitud.horario_confirmado && (
              <span className="ml-2 text-xs text-gray-500">Visita: {solicitud.horario_confirmado}</span>
            )}
          </p>
          <p className="mt-1 text-xs text-gray-500">
            Todos los días a las 5:15 pm el técnico recibe su agenda de mañana (servicios Baird + compromisos propios) y confirma
            cada visita en su portal, o marca &quot;No alcanzo&quot;. A las 8:00 pm el equipo recibe la lista de visitas de mañana sin confirmar.
            {(solicitud.tecnico_liberado_count ?? 0) > 0 && (
              <> Este servicio ya fue liberado {solicitud.tecnico_liberado_count} {solicitud.tecnico_liberado_count === 1 ? 'vez' : 'veces'}.</>
            )}
          </p>
          {!soloLectura && (
            <div className="mt-3 flex flex-wrap items-center gap-2">
              {!solicitud.visita_confirmada_at && (
                <button
                  type="button"
                  disabled={procesandoVisita}
                  onClick={async () => {
                    setProcesandoVisita(true)
                    setResultadoVisita(null)
                    try {
                      const { data: { session } } = await supabase.auth.getSession()
                      if (!session) { setResultadoVisita({ ok: false, mensaje: 'Sesión expirada. Inicia sesión de nuevo.' }); return }
                      const res = await fetch('/api/admin/confirmar-visita', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
                        body: JSON.stringify({ solicitudId: id }),
                      })
                      const data = await res.json()
                      if (!res.ok) { setResultadoVisita({ ok: false, mensaje: data.error || 'No se pudo confirmar.' }); return }
                      setSolicitud(prev => (prev ? { ...prev, visita_confirmada_at: new Date().toISOString(), visita_confirmada_por: 'admin' } : prev))
                      setResultadoVisita({ ok: true, mensaje: 'Visita marcada como confirmada por llamada.' })
                    } catch (e) {
                      setResultadoVisita({ ok: false, mensaje: e instanceof Error ? e.message : 'Error de conexión.' })
                    } finally {
                      setProcesandoVisita(false)
                    }
                  }}
                  className="px-4 py-2 bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                >
                  ✅ Confirmada por llamada
                </button>
              )}
              {solicitud.estado === 'asignada' && (
                <button
                  type="button"
                  disabled={procesandoVisita}
                  onClick={async () => {
                    const ok = window.confirm(
                      `¿Liberar a ${tecnicoAsignado?.nombre_completo ?? 'el técnico'} de este servicio?\n\n` +
                      'El servicio vuelve a "Notificada", el técnico recibe un aviso y la oferta sale como URGENTE a los demás técnicos de la ciudad.',
                    )
                    if (!ok) return
                    const motivo = window.prompt('Motivo (opcional, queda en el historial):', '') ?? ''
                    setProcesandoVisita(true)
                    setResultadoVisita(null)
                    try {
                      const { data: { session } } = await supabase.auth.getSession()
                      if (!session) { setResultadoVisita({ ok: false, mensaje: 'Sesión expirada. Inicia sesión de nuevo.' }); return }
                      const res = await fetch('/api/admin/liberar-tecnico', {
                        method: 'POST',
                        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${session.access_token}` },
                        body: JSON.stringify({ solicitudId: id, motivo: motivo.trim() || undefined }),
                      })
                      const data = await res.json()
                      if (!res.ok) { setResultadoVisita({ ok: false, mensaje: data.error || 'No se pudo liberar.' }); return }
                      const reoferta = data.reoferta as { notificados?: number; matched?: number; errors?: string[] } | null
                      setSolicitud(prev => (prev ? {
                        ...prev,
                        tecnico_asignado_id: null,
                        estado: 'notificada',
                        visita_confirmada_at: null,
                        visita_confirmada_por: null,
                        tecnico_liberado_count: (prev.tecnico_liberado_count ?? 0) + 1,
                      } : prev))
                      setTecnicoAsignado(null)
                      setResultadoVisita({
                        ok: true,
                        mensaje: `Técnico liberado. Reoferta urgente: ${reoferta?.notificados ?? 0} técnico(s) notificado(s)` +
                          (reoferta?.errors?.length ? ` · ${reoferta.errors.join(' · ')}` : '.'),
                      })
                    } catch (e) {
                      setResultadoVisita({ ok: false, mensaje: e instanceof Error ? e.message : 'Error de conexión.' })
                    } finally {
                      setProcesandoVisita(false)
                    }
                  }}
                  className="px-4 py-2 bg-red-600 hover:bg-red-700 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
                  title="Quita al técnico, deja el servicio en Notificada y lo reoferta como URGENTE a los demás técnicos"
                >
                  🔓 Liberar técnico y reofertar
                </button>
              )}
            </div>
          )}
          {resultadoVisita && (
            <p className={`mt-2 text-xs ${resultadoVisita.ok ? 'text-emerald-700' : 'text-red-600'}`}>{resultadoVisita.mensaje}</p>
          )}
        </div>
      )}

      {/* Registro de llamadas del equipo (2026-08-07) — el admin carga a mano
          cada llamada con el cliente (hora + qué se habló). Va al audit log
          append-only (tipo llamada_admin) via /api/admin/llamadas. NO envía
          WhatsApp ni trackea nada automático. */}
      <div className="mt-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          📞 Llamadas del equipo
        </h2>
        <p className="text-xs text-gray-500 mb-3">
          Registro manual de llamadas con el cliente. Quedan en el historial del
          servicio y no se pueden borrar; si te equivocas, registra otra entrada
          aclarando.
        </p>
        <div className="flex items-start gap-3 flex-wrap sm:flex-nowrap">
          <div className="shrink-0">
            <span className="block text-[11px] font-semibold text-gray-500 mb-1">Hora de la llamada</span>
            <input
              type="datetime-local"
              value={llamadaHora}
              onChange={(e) => { setLlamadaHora(e.target.value); if (errorLlamada) setErrorLlamada(null) }}
              className="border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
            />
          </div>
          <div className="flex-1 min-w-[200px]">
            <span className="block text-[11px] font-semibold text-gray-500 mb-1">Qué se habló</span>
            <textarea
              value={llamadaNotas}
              onChange={(e) => { setLlamadaNotas(e.target.value); if (errorLlamada) setErrorLlamada(null) }}
              placeholder="Ej: Se llamó al cliente para coordinar el agendamiento — pidió que lo volvamos a llamar mañana."
              rows={2}
              className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500 resize-none"
            />
          </div>
          <button
            onClick={handleRegistrarLlamada}
            disabled={guardandoLlamada || llamadaNotas.trim().length === 0 || !llamadaHora}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0 sm:mt-5"
          >
            {guardandoLlamada ? 'Guardando...' : 'Registrar llamada'}
          </button>
        </div>
        {errorLlamada && (
          <p className="mt-2 text-xs text-red-600">{errorLlamada}</p>
        )}
        {llamadas.length > 0 ? (
          <div className="mt-4 space-y-2">
            {llamadas.map((l) => {
              const esTecnico = l.tipo === 'llamada_tecnico'
              const hora = (l.payload as { hora_llamada?: string } | null)?.hora_llamada
              return (
                <div key={l.id} className="rounded-lg border border-gray-200 bg-slate-50 p-3">
                  <p className="text-sm text-slate-900">
                    📞 {l.motivo}
                    {esTecnico && (
                      <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-700">técnico</span>
                    )}
                  </p>
                  <p className="mt-1.5 text-xs text-gray-400">
                    {esTecnico
                      ? `Botón "Llamar" del portal · ${new Date(l.ocurrido_at).toLocaleString('es-CO')}`
                      : <>Llamada: {hora ? new Date(hora).toLocaleString('es-CO') : '—'}
                        {' · '}✍️ {l.actor ?? 'admin'} · registrada {new Date(l.ocurrido_at).toLocaleString('es-CO')}</>}
                  </p>
                </div>
              )
            })}
          </div>
        ) : (
          <p className="mt-3 text-xs text-gray-400">Aún no hay llamadas registradas para este servicio.</p>
        )}
      </div>

      {/* Notas del administrador — notas internas + eventos nota_admin del
          audit log (ediciones de campos, avisos del sistema). Solo visibles
          en el panel; NO envían WhatsApp. Append-only via /api/admin/notas:
          una nota equivocada se corrige con otra nota. */}
      <div className="mt-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Notas del administrador
        </h2>
        <p className="text-xs text-gray-500 mb-3">
          Notas internas del equipo sobre este servicio. Solo se ven aquí — no
          se envía nada al cliente ni al técnico. Quedan en el audit log y no
          se pueden borrar; si te equivocas, agrega otra nota aclarando.
        </p>
        <div className="flex items-start gap-3 flex-wrap sm:flex-nowrap">
          <textarea
            value={nuevaNota}
            onChange={(e) => { setNuevaNota(e.target.value); if (errorNota) setErrorNota(null) }}
            placeholder="Ej: Repuesto solicitado a MABE el 12/06. Cliente pide que el técnico llame antes de ir."
            rows={2}
            maxLength={2000}
            className="w-full sm:flex-1 border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500 resize-y"
          />
          <button
            onClick={handleAgregarNota}
            disabled={guardandoNota || nuevaNota.trim().length === 0}
            className="px-4 py-2 bg-slate-800 hover:bg-slate-900 text-white text-sm font-semibold rounded-lg disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
          >
            {guardandoNota ? 'Guardando...' : 'Guardar nota'}
          </button>
        </div>

        {errorNota && (
          <div className="mt-3 rounded-lg p-3 text-sm bg-amber-50 border border-amber-200 text-amber-900">
            ⚠️ {errorNota}
          </div>
        )}

        {notas.length === 0 ? (
          <p className="mt-4 text-sm text-gray-400">Sin notas todavía.</p>
        ) : (
          <div className="mt-4 space-y-2">
            {notas.map((n) => {
              const payload = n.payload ?? {}
              const esSistema = n.actor === 'sistema'
              const camposModificados = payload.campos_modificados as
                | Record<string, { previo: string | null; nuevo: string }>
                | undefined
              return (
                <div
                  key={n.id}
                  className={`rounded-lg border p-3 ${
                    esSistema ? 'bg-amber-50 border-amber-200' : 'bg-slate-50 border-gray-200'
                  }`}
                >
                  <p className="text-sm text-slate-900 whitespace-pre-wrap">{n.motivo ?? '—'}</p>
                  {camposModificados && (
                    <ul className="mt-1 text-xs text-gray-500 list-disc list-inside">
                      {Object.entries(camposModificados).map(([campo, v]) => (
                        <li key={campo}>{campo}: “{v.previo ?? '—'}” → “{v.nuevo}”</li>
                      ))}
                    </ul>
                  )}
                  <p className="mt-1.5 text-xs text-gray-400">
                    {esSistema ? '🤖 Sistema' : `✍️ ${n.actor ?? 'admin'}`} · {new Date(n.ocurrido_at).toLocaleString('es-CO')}
                  </p>
                </div>
              )
            })}
          </div>
        )}
      </div>

      {/* Historial de estados — cada transición con QUIÉN la disparó
          (cliente / técnico / admin / sistema). Fuente: solicitud_eventos.
          Los eventos 'cambio_estado' los inserta notificarCambioEstado con el
          actor inferido del par previo→nuevo (migración 20260612). Solicitudes
          anteriores a la migración solo muestran los eventos dedicados que ya
          existían (cancelaciones, cambios manuales del admin, reagendas). */}
      <div className="mt-4 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Historial de estados
        </h2>
        <p className="text-xs text-gray-500 mb-3">
          Todo lo que le pasó a este servicio en orden cronológico: cambios de
          estado (y quién los disparó), los WhatsApp enviados al cliente para
          reservar y confirmar (protocolo de contacto), llamadas registradas
          por el equipo, intenciones de llamada del técnico, ediciones de
          datos del admin y recordatorios de agendamiento.
        </p>
        <div className="space-y-2">
          {historial.map((e) => {
            const badge = actorBadge(e.actor)
            const payload = e.payload as {
              intento?: number
              hora_llamada?: string
              campos_modificados?: Record<string, { previo: string | null; nuevo: string }>
              url?: string
              subido_por?: string
              plantilla?: string
              origen?: string
              rol?: string
            } | null
            const esEdicion = e.tipo === 'nota_admin' && !!payload?.campos_modificados
            const esEvidenciaAdmin = esEventoEvidenciaAdmin(e)
            return (
              <div key={e.id} className="flex items-start gap-3 rounded-lg border border-gray-200 bg-slate-50 p-3">
                <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold ${badge.clase}`}>
                  {badge.label}
                </span>
                <div className="min-w-0">
                  {e.tipo === 'recordatorio_horario' ? (
                    <p className="text-sm text-slate-900">
                      📅 <span className="font-semibold">Solicitud de agendamiento enviada al cliente</span>
                      {typeof payload?.intento === 'number' && (
                        <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">
                          intento {payload.intento}
                        </span>
                      )}
                    </p>
                  ) : e.tipo === 'llamada_admin' ? (
                    <p className="text-sm text-slate-900">
                      📞 <span className="font-semibold">Llamada del equipo al cliente</span>
                      {payload?.hora_llamada && (
                        <span className="ml-2 text-xs text-gray-500">
                          ({new Date(payload.hora_llamada).toLocaleString('es-CO')})
                        </span>
                      )}
                    </p>
                  ) : e.tipo === 'comprobante_envio' ? (
                    <p className="text-sm text-slate-900">
                      🧾 <span className="font-semibold">Comprobante de envío adjuntado</span>
                      {payload?.subido_por && (
                        <span className="ml-2 text-xs text-gray-500">por {payload.subido_por}</span>
                      )}
                      {payload?.url && (
                        <a
                          href={payload.url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="ml-2 text-xs font-semibold text-sky-700 underline hover:text-sky-900"
                        >
                          Ver archivo
                        </a>
                      )}
                    </p>
                  ) : esEvidenciaAdmin ? (
                    <p className="text-sm text-slate-900">
                      📎 <span className="font-semibold">Evidencia adicional adjuntada</span>
                      <span className="ml-2 text-xs text-gray-600">
                        {archivosDeEvento(e).length} archivo{archivosDeEvento(e).length === 1 ? '' : 's'}
                        {e.motivo ? ` · ${e.motivo}` : ''}
                      </span>
                      {payload?.subido_por && (
                        <span className="ml-2 text-xs text-gray-500">por {payload.subido_por}</span>
                      )}
                    </p>
                  ) : e.tipo === 'pago_registrado' ? (
                    <p className="text-sm text-slate-900">
                      💰 <span className="font-semibold">Pago registrado (Wompi)</span>
                      <span className="ml-2 text-xs text-gray-600">{e.motivo}</span>
                    </p>
                  ) : e.tipo === 'visita_confirmada' ? (
                    <p className="text-sm text-slate-900">
                      📅 <span className="font-semibold">Visita confirmada</span>
                      <span className="ml-2 text-xs text-gray-600">{e.motivo}</span>
                    </p>
                  ) : e.tipo === 'tecnico_liberado' ? (
                    <p className="text-sm text-slate-900">
                      🔓 <span className="font-semibold">Técnico liberado — reoferta urgente</span>
                      <span className="ml-2 text-xs text-gray-600">{e.motivo}</span>
                    </p>
                  ) : e.tipo === 'llamada_tecnico' ? (
                    <p className="text-sm text-slate-900">
                      📞 <span className="font-semibold">El técnico intentó llamar al cliente</span>
                      <span className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-blue-700">portal técnico</span>
                    </p>
                  ) : e.tipo === 'mensaje_cliente' ? (
                    <p className="text-sm text-slate-900">
                      💬 <span className="font-semibold">WhatsApp al cliente</span>
                      {payload?.plantilla && (
                        <span className="ml-2 rounded bg-emerald-100 px-1.5 py-0.5 text-[10px] font-semibold tracking-wide text-emerald-700">{payload.plantilla}</span>
                      )}
                    </p>
                  ) : payload?.origen === 'facturacion_estado' ? (
                    <p className="text-sm text-slate-900">
                      🧾 <span className="font-semibold">Facturación actualizada</span>
                      {payload?.rol === 'lectura' && (
                        <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-amber-700">logística</span>
                      )}
                    </p>
                  ) : esEdicion ? (
                    <p className="text-sm text-slate-900">
                      ✏️ <span className="font-semibold">Edición de datos del servicio</span>
                      <span className="ml-2 text-xs text-gray-500">
                        ({Object.keys(payload!.campos_modificados!).join(', ')})
                      </span>
                    </p>
                  ) : (
                  <p className="text-sm text-slate-900">
                    {e.estado_previo ? (ESTADO_LABELS[e.estado_previo] ?? e.estado_previo) : '—'}
                    {' → '}
                    <span className="font-semibold">{e.estado_nuevo ? (ESTADO_LABELS[e.estado_nuevo] ?? e.estado_nuevo) : '—'}</span>
                    {e.tipo === 'cambio_estado_admin' && (
                      <span className="ml-2 rounded bg-purple-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-purple-700">manual</span>
                    )}
                  </p>
                  )}
                  {/* En ediciones, el diff campo por campo (previo → nuevo) */}
                  {esEdicion && (
                    <div className="mt-1 space-y-0.5">
                      {Object.entries(payload!.campos_modificados!).map(([campo, d]) => (
                        <p key={campo} className="text-xs text-gray-500">
                          <span className="font-semibold">{campo}:</span>{' '}
                          <span className="line-through text-gray-400">{d.previo ?? '—'}</span>
                          {' → '}
                          <span className="text-slate-700">{d.nuevo}</span>
                        </p>
                      ))}
                    </div>
                  )}
                  {e.motivo && <p className="mt-0.5 text-xs text-gray-500">{e.motivo}</p>}
                  <p className="mt-0.5 text-xs text-gray-400">{new Date(e.ocurrido_at).toLocaleString('es-CO')}</p>
                </div>
              </div>
            )
          })}
          {/* Entrada sintética: creación de la solicitud (no hay evento en BD) */}
          <div className="flex items-start gap-3 rounded-lg border border-gray-200 bg-slate-50 p-3">
            <span className={`shrink-0 rounded-full border px-2 py-0.5 text-xs font-semibold ${ACTOR_BADGES.cliente.clase}`}>
              {ACTOR_BADGES.cliente.label}
            </span>
            <div>
              <p className="text-sm text-slate-900">Solicitud creada</p>
              <p className="mt-0.5 text-xs text-gray-400">{new Date(solicitud.created_at).toLocaleString('es-CO')}</p>
            </div>
          </div>
        </div>
        {historial.length === 0 && (
          <p className="mt-3 text-xs text-gray-400">
            Las transiciones del flujo se registran desde la migración
            20260612_evento_cambio_estado — esta solicitud aún no tiene eventos
            de cambio de estado en el audit log.
          </p>
        )}
      </div>

      {/* Matching diagnostics */}
      <div className="mt-6 bg-white rounded-xl border border-gray-200 shadow-sm p-5">
        <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-4">
          Diagnostico de matching
        </h2>
        <p className="text-xs text-gray-500 mb-4">
          Estos son los pasos que sigue el sistema para encontrar tecnicos compatibles con esta solicitud.
        </p>

        {diagnostics.length === 0 ? (
          <p className="text-sm text-gray-400">Cargando diagnostico...</p>
        ) : (
          <div className="space-y-3">
            {diagnostics.map((d, i) => (
              <div key={i} className={`flex items-start gap-3 p-3 rounded-lg ${
                d.status === 'pass' ? 'bg-green-50 border border-green-200' :
                d.status === 'fail' ? 'bg-red-50 border border-red-200' :
                'bg-yellow-50 border border-yellow-200'
              }`}>
                <span className="text-base shrink-0 mt-0.5">
                  {d.status === 'pass' ? '✅' : d.status === 'fail' ? '❌' : '⚠️'}
                </span>
                <div>
                  <p className={`text-sm font-semibold ${
                    d.status === 'pass' ? 'text-green-800' :
                    d.status === 'fail' ? 'text-red-800' :
                    'text-yellow-800'
                  }`}>
                    {d.step}
                  </p>
                  <p className={`text-xs mt-0.5 ${
                    d.status === 'pass' ? 'text-green-700' :
                    d.status === 'fail' ? 'text-red-700' :
                    'text-yellow-700'
                  }`}>
                    {d.detail}
                  </p>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Candidate técnicos */}
        {candidatos.length > 0 && (
          <div className="mt-5">
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-3">
              Tecnicos candidatos (pasaron los filtros anteriores)
            </h3>
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="bg-gray-50 border-b border-gray-100">
                    <th className="text-left text-xs font-semibold text-gray-500 uppercase px-4 py-2">Nombre</th>
                    <th className="text-left text-xs font-semibold text-gray-500 uppercase px-4 py-2">Cobertura</th>
                    <th className="text-left text-xs font-semibold text-gray-500 uppercase px-4 py-2">Estado</th>
                    <th className="text-left text-xs font-semibold text-gray-500 uppercase px-4 py-2">Especialidades</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-50">
                  {candidatos.map((t) => (
                    <tr key={t.id}>
                      <td className="px-4 py-2 text-sm font-medium text-slate-900">{t.nombre_completo}</td>
                      <td className="px-4 py-2 text-sm text-gray-700">{coberturaTecnico(t).join(', ')}</td>
                      <td className="px-4 py-2">
                        <span className={`text-xs font-semibold px-2 py-0.5 rounded-full ${
                          t.estado_verificacion === 'verificado' ? 'bg-green-100 text-green-800' :
                          t.estado_verificacion === 'pendiente' ? 'bg-yellow-100 text-yellow-800' :
                          'bg-red-100 text-red-800'
                        }`}>
                          {t.estado_verificacion}
                        </span>
                      </td>
                      <td className="px-4 py-2">
                        <div className="flex flex-wrap gap-1">
                          {t.especialidades.map(e => (
                            <span key={e} className="text-[10px] font-medium bg-blue-50 text-blue-700 px-2 py-0.5 rounded-full">{e}</span>
                          ))}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Edit modal — admin corrige horario / dirección / ciudad / zona.
          Toda edición queda en solicitud_eventos via /api/admin/editar-solicitud. */}
      {editando && solicitud && (
        <div
          className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget && !guardandoEdicion) setEditando(false) }}
        >
          <div className="bg-white rounded-2xl shadow-xl w-full max-w-md max-h-[90vh] overflow-y-auto">
            <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between">
              <h3 className="text-base font-bold text-slate-900">✏️ Editar solicitud</h3>
              <button
                type="button"
                onClick={() => !guardandoEdicion && setEditando(false)}
                className="w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500 hover:bg-gray-200 disabled:opacity-50"
                disabled={guardandoEdicion}
              >
                ✕
              </button>
            </div>

            <div className="px-5 py-4 space-y-4">
              <p className="text-xs text-gray-500">
                Los cambios quedan registrados en el audit log y <strong>NO</strong> envían WhatsApp.
                Para cambiar la <strong>fecha del servicio</strong> (y avisar a cliente, técnico y
                supervisores), usá &ldquo;Cambiar fecha de servicio&rdquo;.
              </p>

              <label className="block">
                <span className="block text-xs font-semibold text-gray-700 mb-1">Dirección</span>
                <input
                  type="text"
                  value={edicionDireccion}
                  onChange={(e) => setEdicionDireccion(e.target.value)}
                  className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                />
              </label>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="block text-xs font-semibold text-gray-700 mb-1">Ciudad</span>
                  <input
                    type="text"
                    value={edicionCiudad}
                    onChange={(e) => setEdicionCiudad(e.target.value)}
                    className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                  />
                </label>
                <label className="block">
                  <span className="block text-xs font-semibold text-gray-700 mb-1">Zona</span>
                  <input
                    type="text"
                    value={edicionZona}
                    onChange={(e) => setEdicionZona(e.target.value)}
                    className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                  />
                </label>
              </div>

              <label className="block">
                <span className="block text-xs font-semibold text-gray-700 mb-1">Tipo de equipo</span>
                <select
                  value={edicionTipoEquipo}
                  onChange={(e) => setEdicionTipoEquipo(e.target.value)}
                  className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                >
                  {/* Si el valor actual no está en el catálogo (dato legacy), lo
                      mostramos igual para no perderlo silenciosamente. */}
                  {edicionTipoEquipo && !(TIPOS_EQUIPO as readonly string[]).includes(edicionTipoEquipo) && (
                    <option value={edicionTipoEquipo}>{edicionTipoEquipo} (actual)</option>
                  )}
                  {TIPOS_EQUIPO.map((t) => (
                    <option key={t} value={t}>{t}</option>
                  ))}
                </select>
                <span className="block text-[11px] text-gray-400 mt-1">
                  Cambiarlo afecta el matching de técnicos y las familias de falla
                  que ve el técnico en el diagnóstico.
                </span>
              </label>

              <label className="block">
                <span className="block text-xs font-semibold text-gray-700 mb-1">Marca del equipo</span>
                <input
                  type="text"
                  value={edicionMarca}
                  onChange={(e) => setEdicionMarca(e.target.value)}
                  placeholder="Ej: MABE, Whirlpool, LG…"
                  className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                />
                <span className="block text-[11px] text-gray-400 mt-1">
                  La marca define qué supervisores ven el caso (alcance por marca)
                  y el flujo de garantía.
                </span>
              </label>

              <label className="block">
                <span className="block text-xs font-semibold text-gray-700 mb-1">Celular del cliente (WhatsApp)</span>
                <input
                  type="tel"
                  inputMode="numeric"
                  value={edicionTelefono}
                  onChange={(e) => setEdicionTelefono(e.target.value)}
                  placeholder="3001234567"
                  className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500"
                />
                <span className="block text-[11px] text-gray-400 mt-1">
                  Celular colombiano de 10 dígitos (empieza por 3). Toda la comunicación
                  con el cliente va a este número — corregirlo NO reenvía mensajes:
                  usá &ldquo;↻ Reenviar&rdquo; después de guardar.
                </span>
              </label>

              <label className="block">
                <span className="block text-xs font-semibold text-gray-700 mb-1">Motivo (opcional)</span>
                <textarea
                  value={edicionMotivo}
                  onChange={(e) => setEdicionMotivo(e.target.value)}
                  rows={2}
                  placeholder="Ej: Cliente solicitó cambio por teléfono"
                  className="w-full border-2 border-gray-200 rounded-lg px-3 py-2 text-sm focus:outline-none focus:border-blue-500 resize-none"
                />
              </label>

              {errorEdicion && (
                <div className="rounded-lg bg-red-50 border border-red-200 p-3 text-sm text-red-800">
                  {errorEdicion}
                </div>
              )}
            </div>

            <div className="px-5 py-4 border-t border-gray-100 flex gap-2">
              <button
                type="button"
                onClick={() => !guardandoEdicion && setEditando(false)}
                disabled={guardandoEdicion}
                className="flex-1 rounded-lg bg-gray-100 px-4 py-2.5 text-sm font-semibold text-gray-700 hover:bg-gray-200 disabled:opacity-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={guardarEdicion}
                disabled={guardandoEdicion}
                className="flex-1 rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-700 disabled:opacity-50"
              >
                {guardandoEdicion ? 'Guardando...' : 'Guardar cambios'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
