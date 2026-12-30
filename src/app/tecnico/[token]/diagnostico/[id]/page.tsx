'use client'

import { useEffect, useState, useMemo, useRef } from 'react'
import { useParams, useRouter } from 'next/navigation'
import { codigoServicio } from '@/lib/utils/facturacion'
import Image from 'next/image'
import { supabase } from '@/lib/supabase'
import {
  TARIFAS_MANO_OBRA,
  calcularTotalGarantia,
  type ComplejidadServicio,
} from '@/lib/constants/tarifas/mabe'
import { calcularTarifaParticular, pagoNetoTecnicoTarifaFija, recargoTecnicoDesdeBruto } from '@/lib/constants/tarifas/particular'
import { precioClienteServicio, TARIFAS_MANTENIMIENTO, type TipoEquipo } from '@/types/solicitud'
import { esServicioPrecioFijo } from '@/lib/constants/pago-cliente'
import { estimarPagoTecnicoGarantia } from '@/lib/utils/pago-tecnico'
import PagoTecnicoBreakdown from '@/components/ui/PagoTecnicoBreakdown'
import { formatCOP } from '@/lib/utils/format'
import { CodigoFallaSelector } from '@/components/ui/CodigoFallaSelector'
import type { CodigoFalla } from '@/lib/constants/codigos-falla'
import OathModal from '@/components/ui/OathModal'
import SiguientePasoSelector, { type SiguientePasoData } from '@/components/ui/SiguientePasoSelector'
import ReceptorServicio from '@/components/tecnico/ReceptorServicio'
import ProductosNecesariosForm from '@/components/ui/ProductosNecesariosForm'
import ProductosRecomendadosForm from '@/components/ui/ProductosRecomendadosForm'
import TiendaRepuestosLink from '@/components/ui/TiendaRepuestosLink'
import { useGps } from '@/hooks/useGps'
import { inferExtension, videoSizeAdvice, tipoArchivoEvidencia, MAX_VIDEO_SIZE_BYTES, MAX_VIDEO_SIZE_MB, MAX_EVIDENCIAS_DIAGNOSTICO } from '@/lib/utils/media'
import { mensajeProgresoSubida } from '@/lib/utils/subida-evidencia'
import { textoResumenCola } from '@/lib/utils/cola-subida'
import { useColaSubida } from '@/hooks/useColaSubida'
import EstadoSubidaOverlay from '@/components/tecnico/EstadoSubidaOverlay'
import { querySupabase } from '@/lib/utils/retry'
import { trackError } from '@/lib/utils/track-error'
import {
  leerBorradorDiagnostico,
  guardarBorradorDiagnostico,
  borrarBorradorDiagnostico,
} from '@/lib/utils/borrador-diagnostico'
import type { ProductoNecesario, ProductoRecomendado } from '@/types/solicitud'
import ServiciosAdicionalesForm, { type EntradaAdicionalForm } from '@/components/servicios/ServiciosAdicionalesForm'

interface Servicio {
  id: string
  cliente_nombre: string
  tipo_equipo: string
  marca_equipo: string
  novedades_equipo: string
  direccion: string
  zona_servicio: string
  ciudad_pueblo: string
  pago_tecnico: number
  estado: string
  es_garantia: boolean
  created_at: string
  horario_confirmado: string | null
  tipo_solicitud?: string | null
  recargo_weekend_aplicado?: number | null
  // Receptor del servicio (2026-10-13) — ver components/tecnico/ReceptorServicio
  cliente_telefono?: string | null
  receptor_nombre?: string | null
  receptor_telefono?: string | null
  receptor_relacion?: string | null
  receptor_acepto_at?: string | null
}

/** 10 archivos desde 2026-10-20 (antes 4): fotos + varios clips de video de ≤ 50 MB. */
const MAX_EVIDENCIAS = MAX_EVIDENCIAS_DIAGNOSTICO

export default function DiagnosticoPage() {
  const { token, id } = useParams<{ token: string; id: string }>()
  const router = useRouter()
  // 3 refs separados:
  // - fotoInputRef: abre la cámara en modo foto (accept=image/* + capture=environment).
  //   No usamos accept="image/*,video/*" en el camera shortcut porque Android puede
  //   defaultear a modo video y confundir al técnico nuevo.
  // - videoInputRef: abre la cámara en modo video (capture=environment).
  // - galeriaInputRef: NO usa capture, así iOS/Android muestran el picker de la
  //   biblioteca con fotos y videos existentes. Esto soluciona el problema en iOS
  //   donde capture="environment" oculta la opción "Photo Library".
  const fotoInputRef = useRef<HTMLInputElement>(null)
  const videoInputRef = useRef<HTMLInputElement>(null)
  const galeriaInputRef = useRef<HTMLInputElement>(null)
  // Inputs dedicados para la foto de la placa del producto (obligatoria 2026-08-02):
  // - placaInputRef: cámara (capture=environment).
  // - placaGaleriaInputRef: SIN capture → biblioteca de imágenes (2026-09-08). El
  //   técnico a veces ya tiene la foto tomada o la recibe por WhatsApp del cliente.
  const placaInputRef = useRef<HTMLInputElement>(null)
  const placaGaleriaInputRef = useRef<HTMLInputElement>(null)

  const [tecnico, setTecnico] = useState<{ id: string; nombre_completo: string } | null>(null)
  const [servicio, setServicio] = useState<Servicio | null>(null)
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [enviando, setEnviando] = useState(false)
  const [exito, setExito] = useState(false)
  const [waSent, setWaSent] = useState<boolean | null>(null)
  const [waError, setWaError] = useState<string | null>(null)
  // Particular + reparar: total al cliente que devolvió /api/diagnostico
  // (fuente de verdad server-side) para mostrárselo al técnico al terminar.
  const [totalClienteApi, setTotalClienteApi] = useState<number | null>(null)
  // Neto al técnico devuelto por la API (incluye 90% del recargo finde/festivo
  // si la visita cayó en sábado/domingo/festivo — cambio 2026-07-21).
  const [pagoTecnicoApi, setPagoTecnicoApi] = useState<number | null>(null)
  const [progreso, setProgreso] = useState('')

  // Form state
  const [diagnosticoTexto, setDiagnosticoTexto] = useState('')
  const [complejidad, setComplejidad] = useState<ComplejidadServicio | null>(null)
  // Evidencia del fallo y foto de la placa: colas de subida EN SEGUNDO PLANO
  // (2026-10-29, src/lib/utils/cola-subida.ts). Cada archivo se comprime y
  // sube apenas el técnico lo elige; al registrar solo se espera lo que falte.
  // Antes todo se subía al tocar "Registrar" y el técnico esperaba 1–3 min
  // mirando la barra. La placa (obligatoria desde 2026-08-02: sin ella no se
  // validan repuestos ni garantía) va en su propia cola de un solo archivo.
  // Telemetría (2026-11-03): cada archivo que agota los reintentos queda en
  // connection_errors con el prefijo [diagnostico], así el equipo ve desde el
  // admin / Vercel por qué a un técnico "no le sube". Antes solo lo veía él.
  const reportarFalloSubida = (que: string) => (archivo: { tipo: string; file: { size: number } }, mensaje: string) =>
    trackError({
      error_type: 'fetch_failed',
      error_message: `[diagnostico] subida ${que} (${archivo.tipo}, ${(archivo.file.size / 1048576).toFixed(1)} MB) falló: ${mensaje}`,
      actor: 'tecnico',
    })
  const colaEvidencia = useColaSubida({
    bucket: 'evidencias-servicio',
    ruta: (file, n, lote) => `${id}/diagnostico_${lote}_${n}.${inferExtension(file)}`,
    onError: reportarFalloSubida('evidencia'),
  })
  const colaPlaca = useColaSubida({
    bucket: 'evidencias-servicio',
    ruta: (file, n, lote) => `${id}/placa_${lote}_${n}.${inferExtension(file)}`,
    onError: reportarFalloSubida('placa'),
  })
  const evidencias = colaEvidencia.archivos
  const fotoPlaca = colaPlaca.archivos[0] ?? null
  // Borrador local (2026-11-03): true mientras se restaura (no se autoguarda
  // hasta que el formulario tenga lo recuperado) y aviso para el técnico.
  const [borradorListo, setBorradorListo] = useState(false)
  const [avisoBorrador, setAvisoBorrador] = useState<string | null>(null)
  // "Registrar ya con lo subido": mientras el envío espera archivos lentos.
  const [esperandoArchivos, setEsperandoArchivos] = useState(false)

  // Fault code (warranty only)
  const [codigoFalla, setCodigoFalla] = useState<CodigoFalla | null>(null)

  // Productos necesarios (SKU + desc + cantidad) y recomendados.
  // En GARANTÍA + esperar_repuesto el admin fija tiempo_entrega.
  // En PARTICULAR: el técnico ingresa costoTecnico abajo y el sistema calcula
  // el total al cliente (× 1.19 IVA × 1.10 margen Baird). Ver docs/TARIFAS.md.
  const [productosNecesarios, setProductosNecesarios] = useState<ProductoNecesario[]>([])
  const [productosRecomendados, setProductosRecomendados] = useState<ProductoRecomendado[]>([])

  // Particular only: costo total que el técnico cobrará (mano de obra + repuestos).
  // El cliente NO ve este valor — solo ve el Total al cliente con IVA.
  const [costoTecnico, setCostoTecnico] = useState<string>('')
  const costoTecnicoNum = useMemo(() => {
    const n = parseInt(costoTecnico.replace(/[^0-9]/g, ''), 10)
    return Number.isFinite(n) && n > 0 ? n : 0
  }, [costoTecnico])
  const tarifaParticular = useMemo(() => {
    if (costoTecnicoNum <= 0) return null
    return calcularTarifaParticular({ costoTecnico: costoTecnicoNum })
  }, [costoTecnicoNum])

  // Oath del técnico — debe firmarse antes de iniciar el diagnóstico
  const [oathFirma, setOathFirma] = useState<string | null>(null)

  // Siguiente paso post-diagnóstico (4 opciones)
  const [siguientePaso, setSiguientePaso] = useState<SiguientePasoData | null>(null)
  // Servicios adicionales pedidos por el cliente en la visita (2026-12-18).
  const [adicionales, setAdicionales] = useState<EntradaAdicionalForm[]>([])

  // GPS hook
  const { enviarPing } = useGps()

  // Extract model from novedades. Normalizamos a mayúsculas + trim porque
  // Serviplus es case-sensitive en el parámetro ?p= y los códigos de modelo
  // de Mabe/GE convencionalmente son uppercase. Eliminamos espacios para
  // evitar URL con %20 al final que el portal puede no manejar.
  const modeloEquipo = useMemo(() => {
    const match = servicio?.novedades_equipo?.match(/^\[Modelo:\s*(.+?)\]\s*/)
    if (!match) return null
    const normalizado = match[1].trim().replace(/\s+/g, '').toUpperCase()
    return normalizado || null
  }, [servicio])

  const novedadesSinModelo = useMemo(() => {
    if (!servicio) return ''
    const match = servicio.novedades_equipo.match(/^\[Modelo:\s*.+?\]\s*/)
    return match ? servicio.novedades_equipo.replace(match[0], '').trim() : servicio.novedades_equipo
  }, [servicio])

  // Calculate days since creation
  const diasTranscurridos = useMemo(() => {
    if (!servicio) return 0
    const created = new Date(servicio.created_at)
    const now = new Date()
    return Math.floor((now.getTime() - created.getTime()) / (1000 * 60 * 60 * 24))
  }, [servicio])

  // Pago al técnico (garantía): se muestra como rango antes de elegir
  // complejidad, y como proyección detallada después. Nunca expone lo que
  // paga MABE ni el margen Baird — solo el neto al técnico. Ver
  // docs/TARIFAS.md § "Garantía MABE" y src/lib/utils/pago-tecnico.ts.
  const pagoBreakdown = useMemo(() => {
    if (!servicio?.es_garantia) return null
    return estimarPagoTecnicoGarantia({
      complejidad: complejidad ?? null,
      diasSolucion: diasTranscurridos,
      horarioConfirmado: servicio.horario_confirmado,
      asumirOptimista: true,
    })
  }, [servicio, complejidad, diasTranscurridos])

  useEffect(() => {
    const cargar = async () => {
      // Las dos queries son independientes — paralelizamos para ahorrar
      // un round-trip. La validación de pertenencia (tecnico_asignado_id ===
      // tec.id) se hace client-side abajo. Con anon key + sin RLS la
      // diferencia de seguridad es nula y la ganancia ~200-500ms en 4G.
      // querySupabase reintenta con backoff en fetch errors transitorios
      // (4G/3G inestable es común para el técnico abriendo el link en la calle).
      const [tecResult, solResult, receptorResult] = await Promise.all([
        querySupabase(() =>
          supabase
            .from('tecnicos')
            .select('id, nombre_completo')
            .eq('portal_token', token)
            .single()
        ),
        querySupabase(() =>
          supabase
            .from('solicitudes_servicio')
            .select('id, cliente_nombre, tipo_equipo, marca_equipo, novedades_equipo, direccion, zona_servicio, ciudad_pueblo, pago_tecnico, estado, es_garantia, created_at, horario_confirmado, tecnico_asignado_id, tipo_solicitud, recargo_weekend_aplicado')
            .eq('id', id)
            .single()
        ),
        // Receptor del servicio (2026-10-13): query APARTE y best-effort. Si
        // la migración 20261013_receptor_servicio aún no está aplicada, el
        // error se ignora y la página funciona exactamente igual que antes.
        supabase
          .from('solicitudes_servicio')
          .select('cliente_telefono, receptor_nombre, receptor_telefono, receptor_relacion, receptor_acepto_at')
          .eq('id', id)
          .maybeSingle()
          .then(r => r, () => ({ data: null, error: null })),
      ])

      const tec = tecResult.data
      if (!tec) {
        trackError({
          error_type: 'page_load_error',
          error_message: tecResult.error?.message ?? 'tecnico not found by portal_token',
          actor: 'tecnico',
        })
        setError('Enlace invalido')
        setCargando(false)
        return
      }
      setTecnico(tec)

      const sol = solResult.data
      if (!sol || sol.tecnico_asignado_id !== tec.id) {
        trackError({
          error_type: 'page_load_error',
          error_message: solResult.error?.message ?? (sol ? 'sol not assigned to tec' : 'sol not found'),
          actor: 'tecnico',
        })
        setError('Servicio no encontrado')
        setCargando(false)
        return
      }

      // Valid state: 'asignada' (ambos flujos — fusión 2026-07-09)
      if (sol.estado !== 'asignada') {
        setError('Este servicio ya fue diagnosticado')
        setCargando(false)
        return
      }

      setServicio({ ...sol, ...((receptorResult?.data as Partial<Servicio> | null) ?? {}) })
      setCargando(false)
    }
    cargar()
  }, [token, id])

  // Restaurar el borrador apenas el servicio está cargado y sigue en
  // 'asignada'. Los archivos ya subidos vuelven como listos (sin re-subir);
  // los que estaban a medio subir no se pueden recuperar y se avisa.
  useEffect(() => {
    if (!servicio || borradorListo) return
    const b = leerBorradorDiagnostico(servicio.id)
    if (b) {
      setDiagnosticoTexto(b.diagnosticoTexto)
      setComplejidad(b.complejidad)
      setCodigoFalla(b.codigoFalla)
      setSiguientePaso(b.siguientePaso)
      setProductosNecesarios(b.productosNecesarios)
      setProductosRecomendados(b.productosRecomendados)
      setCostoTecnico(b.costoTecnico)
      if (b.adicionales?.length) setAdicionales(b.adicionales)
      setOathFirma(b.oathFirma)
      const fotos = colaEvidencia.restaurar(b.evidencias).length
      if (b.placa) colaPlaca.restaurar([b.placa])
      const hace = Math.max(1, Math.round((Date.now() - b.savedAt) / 60000))
      setAvisoBorrador(
        `Recuperamos lo que llevabas (guardado hace ${hace < 60 ? `${hace} min` : `${Math.round(hace / 60)} h`}` +
          `${fotos > 0 ? `, ${fotos} archivo${fotos === 1 ? '' : 's'} ya subido${fotos === 1 ? '' : 's'}` : ''}). ` +
          'Revisa que todo esté bien: lo que estaba a medio subir hay que volver a elegirlo.',
      )
    }
    setBorradorListo(true)
    // Solo al cargar el servicio; las colas son estables por página.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servicio])

  // Autoguardado del borrador (debounce 800 ms) con todo lo que el técnico
  // lleva + las URLs ya subidas. Se borra al registrar con éxito.
  useEffect(() => {
    if (!servicio || !borradorListo || exito) return
    const t = setTimeout(() => {
      const aArchivo = (a: { url: string | null; tipo: 'imagen' | 'video'; file: { name: string } }) =>
        ({ url: a.url as string, tipo: a.tipo, nombre: a.file.name })
      guardarBorradorDiagnostico(servicio.id, {
        diagnosticoTexto,
        complejidad,
        codigoFalla,
        siguientePaso,
        productosNecesarios,
        productosRecomendados,
        costoTecnico,
        adicionales,
        oathFirma,
        evidencias: evidencias.filter(a => a.estado === 'listo' && a.url).map(aArchivo),
        placa: fotoPlaca && fotoPlaca.estado === 'listo' && fotoPlaca.url ? aArchivo(fotoPlaca) : null,
      })
    }, 800)
    return () => clearTimeout(t)
  }, [servicio, borradorListo, exito, diagnosticoTexto, complejidad, codigoFalla, siguientePaso, productosNecesarios, productosRecomendados, costoTecnico, adicionales, oathFirma, evidencias, fotoPlaca])

  // Selección de fotos/videos. Acá solo se valida tipo, cupo y tamaño de video
  // (los videos no se comprimen client-side, así que se rechazan antes con un
  // mensaje accionable); la compresión de las fotos (4000 px / JPEG 0.85), la
  // miniatura y la subida las hace la cola en segundo plano apenas se eligen.
  const handleFileSelect = (files: FileList | null) => {
    if (!files) return
    const aceptados: File[] = []
    let advice: string | null = null
    const cupo = MAX_EVIDENCIAS - evidencias.length
    let sinCupo = 0

    for (const file of Array.from(files)) {
      // tipoArchivoEvidencia también clasifica por extensión cuando el MIME
      // viene vacío (galería de algunos Android): antes esos archivos se
      // descartaban en silencio y el técnico veía que "no pasaba nada".
      const tipo = tipoArchivoEvidencia(file)
      if (!tipo) continue
      if (tipo === 'video' && file.size > MAX_VIDEO_SIZE_BYTES) {
        advice = videoSizeAdvice()
        continue
      }
      if (aceptados.length >= cupo) { sinCupo++; continue }
      aceptados.push(file)
    }

    // null si todos pasaron; guía si rechazamos un video grande o se llenó el cupo.
    setError(advice ?? (sinCupo > 0 ? `Máximo ${MAX_EVIDENCIAS} archivos: ${sinCupo} quedaron por fuera.` : null))
    if (aceptados.length > 0) colaEvidencia.agregar(aceptados)
  }

  const handlePlacaSelect = (files: FileList | null) => {
    const file = files?.[0]
    if (!file || tipoArchivoEvidencia(file) !== 'imagen') return
    colaPlaca.vaciar()
    colaPlaca.agregar([file])
  }

  const enviarDiagnostico = async () => {
    if (!complejidad || !diagnosticoTexto.trim() || diagnosticoTexto.length < 10) return
    if (!servicio || !tecnico) return
    if (evidencias.length === 0) {
      setError('Debes adjuntar al menos una foto o video del fallo')
      return
    }
    if (!fotoPlaca) {
      setError('Debes tomar la foto de la placa del producto (etiqueta con el modelo)')
      return
    }
    if (colaEvidencia.resumen.errores > 0 || colaPlaca.resumen.errores > 0) {
      setError('Hay archivos que no se pudieron subir: toca "Reintentar" sobre cada uno o quítalos antes de registrar.')
      return
    }
    if (!oathFirma) {
      setError('Debes firmar la declaración bajo juramento antes de continuar')
      return
    }
    if (!siguientePaso) {
      setError('Debes elegir el siguiente paso (4 opciones)')
      return
    }
    if (siguientePaso.paso === 'esperar_repuesto' && productosNecesarios.length === 0) {
      setError('Si seleccionaste "esperar repuesto" debes agregar al menos un producto necesario con SKU.')
      return
    }
    const productoIncompleto = productosNecesarios.find(p => !p.sku.trim() || !p.descripcion.trim() || !p.cantidad)
    if (productoIncompleto) {
      setError('Cada producto necesario debe tener SKU, descripción y cantidad.')
      return
    }
    const recomendadoIncompleto = productosRecomendados.find(p => !p.nombre.trim())
    if (recomendadoIncompleto) {
      setError('Cada recomendación debe tener al menos un nombre.')
      return
    }
    if ((siguientePaso.paso === 'no_reparable' || siguientePaso.paso === 'negativa_cliente') && !siguientePaso.detalle?.trim()) {
      setError('Debes describir el motivo del cierre del servicio')
      return
    }
    // Particular: si el siguiente paso es reparar o esperar_repuesto, el técnico
    // debe ingresar su costo total para que el sistema calcule la cotización.
    // Excepción: "Solo mantenimiento" usa la tabla preestablecida (sin costo).
    if (
      !servicio.es_garantia &&
      !siguientePaso.mantenimientoCatalogo &&
      (siguientePaso.paso === 'reparar' || siguientePaso.paso === 'esperar_repuesto') &&
      costoTecnicoNum <= 0
    ) {
      setError('Ingresa tu costo total (mano de obra + repuestos) para generar la cotización al cliente')
      return
    }

    setEnviando(true)
    setError(null)

    // Capturar GPS de la fase diagnóstico (no bloqueante en caso de fallo)
    enviarPing(servicio.id, 'diagnostico', token).catch(() => {})

    try {
      // 1. Evidencia: la cola la viene subiendo desde que el técnico eligió
      //    cada archivo (compresión 4000 px / JPEG 0.85, XHR con progreso,
      //    corte por inactividad y reintentos, de a 3 — ver cola-subida.ts y
      //    subida-evidencia.ts). Acá solo se espera lo que falte; en el caso
      //    típico ya está todo listo y esto resuelve de inmediato.
      setProgreso('Terminando de subir la evidencia...')
      setEsperandoArchivos(true)
      const [ev, pl] = await Promise.all([colaEvidencia.esperarTodo(), colaPlaca.esperarTodo()])
      setEsperandoArchivos(false)
      const fallidos = ev.errores.length + pl.errores.length
      if (fallidos > 0) {
        setError(`${fallidos} archivo${fallidos === 1 ? '' : 's'} no se pudo${fallidos === 1 ? '' : 'ieron'} subir. Toca "Reintentar" sobre cada uno (o quítalos) y vuelve a registrar.`)
        setEnviando(false)
        setProgreso('')
        return
      }
      const fotoPlacaUrl = pl.urls[0]
      const evidenciaUrls = [...ev.urls]

      if (evidenciaUrls.length === 0) {
        setError('Error al subir las evidencias. Intenta de nuevo.')
        setEnviando(false)
        setProgreso('')
        return
      }
      if (!fotoPlacaUrl) {
        setError('Error al subir la foto de la placa. Intenta de nuevo.')
        setEnviando(false)
        setProgreso('')
        return
      }
      // La placa también entra a la galería de evidencias del diagnóstico.
      evidenciaUrls.unshift(fotoPlacaUrl)

      // 2. Build request body based on flow type
      setProgreso('Guardando diagnostico...')

      let bodyPayload: Record<string, unknown>

      // Datos comunes a ambos flujos
      const oathData = {
        oathFirma,
        oathFirmadoAt: new Date().toISOString(),
      }
      const siguientePasoData = {
        siguientePaso: siguientePaso!.paso,
        siguientePasoDetalle: siguientePaso!.detalle?.trim() || null,
        // El técnico ya no envía precio ni tiempo de entrega del repuesto.
        // El equipo Baird (admin) los fija desde /admin/cotizaciones-pendientes
        // o /admin/repuestos antes de notificar al cliente.
        productosNecesarios: productosNecesarios.map(p => ({
          sku: p.sku.trim().toUpperCase(),
          descripcion: p.descripcion.trim(),
          cantidad: Math.max(1, p.cantidad || 1),
          imagen_url: p.imagen_url || undefined,
        })),
        productosRecomendados: productosRecomendados.map(p => ({
          nombre: p.nombre.trim(),
          descripcion: p.descripcion.trim(),
        })),
      }

      if (servicio.es_garantia) {
        // WARRANTY: calculate tariffs (hidden from technician)
        const calculo = calcularTotalGarantia(complejidad, 0, diasTranscurridos)
        bodyPayload = {
          solicitudId: servicio.id,
          portalToken: token,
          diagnostico: diagnosticoTexto.trim(),
          complejidad,
          codigoComplejidad: calculo.complejidadInfo.codigo,
          tarifaManoObra: calculo.manoObra,
          bonoIncentivo: calculo.bono,
          totalServicio: calculo.total,
          evidenciaUrls,
          fotoPlacaUrl,
          diasTranscurridos,
          codigoFalla: codigoFalla ? {
            codigo: codigoFalla.codigo,
            descripcion: codigoFalla.descripcion,
            familia: codigoFalla.familia,
            sistema: codigoFalla.sistema,
            componente: codigoFalla.componente,
            complejidad: codigoFalla.complejidad,
          } : null,
          ...oathData,
          ...siguientePasoData,
        }
      } else {
        // NON-WARRANTY (PARTICULAR): el técnico ingresa su costo total y el
        // sistema calcula automáticamente el total al cliente con IVA + margen
        // Baird. Ya NO pasa por admin pricing gate (cambio 2026-05-10, ver
        // docs/TARIFAS.md § "Particular").
        bodyPayload = {
          solicitudId: servicio.id,
          portalToken: token,
          diagnostico: diagnosticoTexto.trim(),
          complejidad,
          evidenciaUrls,
          fotoPlacaUrl,
          // Si el siguiente paso es no_reparable o negativa_cliente, costoTecnico
          // puede ser 0; la API lo maneja correctamente (no genera cotización).
          costoTecnico: costoTecnicoNum,
          // "Solo mantenimiento" (2026-10-12): la API arma la cotización con
          // la tabla preestablecida (TARIFAS_MANTENIMIENTO) e ignora costoTecnico.
          mantenimientoCatalogo: Boolean(siguientePaso!.mantenimientoCatalogo),
          // Servicios adicionales (2026-12-18): solo tipo/equipo/descripcion/valor;
          // el servidor calcula los precios.
          adicionales: siguientePaso!.paso === 'reparar' || siguientePaso!.paso === 'esperar_repuesto' ? adicionales : [],
          // codigoFalla disponible en ambos flujos (habilitado 2026-05-13).
          // En particular sirve para análisis posterior — no afecta cálculo.
          codigoFalla: codigoFalla ? {
            codigo: codigoFalla.codigo,
            descripcion: codigoFalla.descripcion,
            familia: codigoFalla.familia,
            sistema: codigoFalla.sistema,
            componente: codigoFalla.componente,
            complejidad: codigoFalla.complejidad,
          } : null,
          ...oathData,
          ...siguientePasoData,
        }
      }

      // 3. Send diagnostic to API (handles DB update + WhatsApp notification)
      const res = await fetch('/api/diagnostico', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(bodyPayload),
      })

      // Respuesta que no es JSON (502 de Vercel, HTML de un proxy, red cortada
      // a mitad): antes caía al catch genérico como "Error de conexion".
      let data: Record<string, unknown> = {}
      try {
        data = await res.json()
      } catch {
        data = {}
      }

      if (!res.ok) {
        const detalle = typeof data.error === 'string' && data.error ? data.error : `HTTP ${res.status}`
        trackError({
          error_type: 'fetch_failed',
          error_message: `[diagnostico] POST /api/diagnostico ${res.status}: ${detalle}`,
          actor: 'tecnico',
        })
        setError(
          typeof data.error === 'string' && data.error
            ? data.error
            : `No se pudo guardar el diagnóstico (error ${res.status}). Tu formulario queda guardado en este celular: intenta de nuevo en un momento.`,
        )
        setEnviando(false)
        setProgreso('')
        return
      }

      // Surface si el WhatsApp al cliente se envió o quedó pendiente
      if (typeof data.whatsapp_sent === 'boolean') {
        setWaSent(data.whatsapp_sent)
        if (!data.whatsapp_sent && data.whatsapp_error) {
          setWaError(String(data.whatsapp_error))
        }
      }
      if (typeof data.totalCliente === 'number' && data.totalCliente > 0) {
        setTotalClienteApi(data.totalCliente)
      }
      if (typeof data.pagoTecnico === 'number' && data.pagoTecnico > 0) {
        setPagoTecnicoApi(data.pagoTecnico)
      }
      borrarBorradorDiagnostico(servicio.id)
      setExito(true)
    } catch (e) {
      const mensaje = e instanceof Error ? e.message : String(e)
      trackError({
        error_type: 'fetch_failed',
        error_message: `[diagnostico] excepción al enviar: ${mensaje}`,
        actor: 'tecnico',
      })
      setError('Sin conexión al guardar el diagnóstico. Tu formulario queda guardado en este celular: revisa la señal e intenta de nuevo.')
    }

    setEsperandoArchivos(false)
    setEnviando(false)
    setProgreso('')
  }

  // "Registrar ya con lo subido" (2026-11-03): mientras el envío espera un
  // video lento, el técnico puede seguir con lo que ya está en Storage. Se
  // quitan los archivos en curso y esperarTodo() resuelve solo.
  const placaLista = !!fotoPlaca && fotoPlaca.estado === 'listo'
  const evidenciasListas = evidencias.filter(a => a.estado === 'listo').length
  const puedeRegistrarConLoSubido = esperandoArchivos && placaLista && evidenciasListas > 0
  const registrarConLoSubido = () => {
    const quitados = colaEvidencia.abandonarPendientes()
    if (quitados > 0) setAvisoBorrador(`Se registró sin ${quitados} archivo${quitados === 1 ? '' : 's'} que no terminaba${quitados === 1 ? '' : 'n'} de subir.`)
  }

  // Can submit?
  const productosCompletos = productosNecesarios.every(p => p.sku.trim() && p.descripcion.trim() && p.cantidad > 0)
  const recomendadosCompletos = productosRecomendados.every(p => p.nombre.trim())

  const siguientePasoListo = !!siguientePaso && (
    siguientePaso.paso === 'reparar' ||
    (siguientePaso.paso === 'esperar_repuesto' && productosNecesarios.length > 0 && productosCompletos) ||
    ((siguientePaso.paso === 'no_reparable' || siguientePaso.paso === 'negativa_cliente') && !!siguientePaso.detalle?.trim())
  )

  // Particular: el costo del técnico solo es obligatorio si va a haber cotización
  // (reparar o esperar_repuesto). Para no_reparable o negativa_cliente no hace
  // falta, ni para "Solo mantenimiento" (precio de la tabla preestablecida).
  const esMantenimientoCatalogo = Boolean(siguientePaso?.mantenimientoCatalogo)
  const requiereCostoParticular = !!servicio && !servicio.es_garantia && !!siguientePaso && !esMantenimientoCatalogo && (
    siguientePaso.paso === 'reparar' || siguientePaso.paso === 'esperar_repuesto'
  )

  // Opción "Solo mantenimiento" (2026-10-12): solo en particular Diagnóstico /
  // Reparación (Mantenimiento y Cambio de filtro ya son tarifa fija y no
  // llegan aquí con reparar). Precio al cliente = tabla + recargo finde/festivo
  // (misma fórmula que un Mantenimiento solicitado directo); neto del técnico
  // = inversa de tarifa fija + 90% del recargo.
  const opcionMantenimiento = useMemo(() => {
    if (!servicio || servicio.es_garantia) return null
    if (esServicioPrecioFijo({ es_garantia: servicio.es_garantia, tipo_solicitud: servicio.tipo_solicitud })) return null
    const catalogo = TARIFAS_MANTENIMIENTO[servicio.tipo_equipo as TipoEquipo]
    if (!catalogo) return null
    const recargoBruto = servicio.recargo_weekend_aplicado ?? 0
    return {
      equipo: servicio.tipo_equipo,
      precioCliente: precioClienteServicio(servicio.tipo_equipo, 'Mantenimiento', false, null, recargoBruto),
      pagoTecnico: pagoNetoTecnicoTarifaFija(catalogo) + recargoTecnicoDesdeBruto(recargoBruto),
    }
  }, [servicio])
  const costoParticularListo = !requiereCostoParticular || costoTecnicoNum > 0
  // Lo que suma el servicio principal, para que el bloque de adicionales
  // muestre el total de todo el caso. Vista previa: el servidor recalcula.
  const principalAdicionales = useMemo(() => {
    if (!servicio || servicio.es_garantia) return null
    if (esMantenimientoCatalogo && opcionMantenimiento) {
      return { etiqueta: 'Servicio principal', totalCliente: opcionMantenimiento.precioCliente, costoTecnico: opcionMantenimiento.pagoTecnico }
    }
    if (siguientePaso?.paso !== 'reparar' || !tarifaParticular) return null
    const visita = precioClienteServicio(servicio.tipo_equipo, servicio.tipo_solicitud ?? '', false, null, 0)
    return { etiqueta: 'Visita y reparación', totalCliente: tarifaParticular.totalCliente + visita, costoTecnico: tarifaParticular.costoTecnico }
  }, [servicio, esMantenimientoCatalogo, opcionMantenimiento, siguientePaso?.paso, tarifaParticular])

  const canSubmit = complejidad && diagnosticoTexto.length >= 10 && evidencias.length > 0
    && fotoPlaca && oathFirma && siguientePasoListo && productosCompletos && recomendadosCompletos
    && costoParticularListo

  if (cargando) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center">
        <div className="animate-spin h-8 w-8 border-4 border-gray-200 border-t-slate-900 rounded-full" />
      </div>
    )
  }

  if (error && !servicio) {
    return (
      <div className="min-h-screen bg-gray-50 flex items-center justify-center px-4">
        <div className="text-center max-w-sm">
          <div className="text-4xl mb-4">⚠️</div>
          <h1 className="text-xl font-bold text-slate-900 mb-2">Error</h1>
          <p className="text-sm text-gray-500 mb-4">{error}</p>
          <button
            onClick={() => window.location.reload()}
            className="bg-slate-900 text-white text-sm font-semibold px-5 py-2.5 rounded-xl hover:bg-slate-800"
          >
            Reintentar
          </button>
          <p className="text-[10px] text-gray-400 mt-3">Verificá tu conexión y volvé a cargar.</p>
        </div>
      </div>
    )
  }

  if (exito) {
    return (
      <div className="min-h-screen bg-gray-50 flex flex-col">
        <header className="bg-white border-b border-gray-100 shadow-sm">
          <div className="max-w-lg mx-auto px-4 h-14 flex items-center">
            <div className="relative w-28 h-8">
              <Image src="/Baird_Service_Logo.png" alt="Baird Service" fill sizes="112px" className="object-contain object-left" />
            </div>
          </div>
        </header>
        <div className="flex-1 flex items-start justify-center p-4 pt-12">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-8 max-w-md w-full text-center">
            <div className="text-5xl mb-4">✅</div>
            <h1 className="text-2xl font-bold text-green-700 mb-2">Diagnostico registrado</h1>
            <p className="text-gray-500 text-sm mb-4">
              {servicio?.es_garantia
                ? siguientePaso?.paso === 'esperar_repuesto'
                  ? 'Tu diagnóstico fue registrado y el repuesto quedó solicitado al supervisor de la marca. El servicio queda en "Esperando repuesto": te avisaremos por WhatsApp cuando el repuesto vaya en camino y el cliente agende la visita de finalización.'
                  : 'Tu diagnóstico fue registrado. El equipo Baird coordina con el cliente la aprobación del siguiente paso.'
                : siguientePaso?.paso === 'esperar_repuesto'
                  ? 'Tu diagnóstico fue registrado. El equipo Baird revisará y fijará el precio final de los repuestos antes de enviar la cotización al cliente.'
                  : 'Tu diagnóstico y la cotización quedaron registrados.'}
            </p>
            {/* Particular + cotización directa (reparar): el técnico ve el
                precio final que se le cobrará al cliente YA CALCULADO, junto a
                su pago neto — claridad total para ambos. */}
            {!servicio?.es_garantia && totalClienteApi !== null && (
              <div className="mb-4 rounded-xl bg-purple-50 border-2 border-purple-200 p-4 text-left">
                <p className="text-xs font-bold text-purple-900 uppercase tracking-wide mb-2">
                  {esMantenimientoCatalogo ? `🧼 Reparación con precio predeterminado (${servicio?.tipo_equipo})` : '🧾 Cotización generada'}
                </p>
                <div className="flex justify-between text-sm mb-1">
                  <span className="text-gray-600">Total que pagará el cliente</span>
                  <span className="font-bold text-purple-900">${formatCOP(totalClienteApi)} COP</span>
                </div>
                <p className="text-[11px] text-gray-500 mb-2">
                  {esMantenimientoCatalogo
                    ? 'Precio fijo de mantenimiento de la tabla Baird según el electrodoméstico (incluye IVA). No se cotizó.'
                    : 'Incluye tu pago, utilidad Baird 13% e IVA 19%.'}
                </p>
                {(pagoTecnicoApi ?? costoTecnicoNum) > 0 && (
                  <div className="flex justify-between text-sm border-t border-purple-200 pt-2">
                    <span className="text-gray-600">Tu pago si el cliente aprueba</span>
                    {/* pagoTecnicoApi incluye el recargo finde/festivo si aplicó */}
                    <span className="font-bold text-emerald-700">${formatCOP(pagoTecnicoApi ?? costoTecnicoNum)} COP</span>
                  </div>
                )}
              </div>
            )}
            {waSent === true && (
              <div className="mb-4 rounded-xl bg-green-50 border border-green-200 p-3 text-xs text-green-900 text-left">
                📤 <strong>WhatsApp enviado al cliente</strong> — {servicio?.es_garantia
                  ? siguientePaso?.paso === 'esperar_repuesto'
                    ? 'recibió el aviso de que su repuesto quedó solicitado (le avisaremos cuando vaya en camino).'
                    : 'recibirá la verificación del siguiente paso para aprobar o rechazar.'
                  : 'recibirá la cotización con el diagnóstico y el total para aprobar o rechazar.'}
              </div>
            )}
            {waSent === false && siguientePaso?.paso !== 'esperar_repuesto' && (
              <div className="mb-4 rounded-xl bg-amber-50 border border-amber-200 p-3 text-xs text-amber-900 text-left">
                ⚠️ <strong>WhatsApp NO se envió al cliente.</strong> El diagnóstico quedó guardado, pero el equipo de Baird tendrá que reenviar el mensaje manualmente desde el panel admin.{waError ? ` Detalle: ${waError}` : ''}
              </div>
            )}
            {!servicio?.es_garantia && siguientePaso?.paso === 'esperar_repuesto' && (
              <div className="mb-4 rounded-xl bg-blue-50 border border-blue-200 p-3 text-xs text-blue-900 text-left">
                ⏳ <strong>En revisión por el equipo Baird.</strong> El cliente recibirá la cotización por WhatsApp una vez que admin fije el precio de los repuestos.
              </div>
            )}
            <button
              onClick={() => router.push(`/tecnico/${token}`)}
              className="w-full bg-slate-900 text-white font-semibold py-3 px-6 rounded-xl hover:bg-slate-800 transition-colors"
            >
              Volver a mis servicios
            </button>
          </div>
        </div>
      </div>
    )
  }

  return (
    <div className="min-h-screen bg-gray-50 flex flex-col">
      {/* Oath modal — bloquea hasta que el técnico firme */}
      {!oathFirma && servicio && tecnico && (
        <OathModal
          tecnicoNombre={tecnico.nombre_completo.split(' ')[0]}
          equipo={`${servicio.tipo_equipo} ${servicio.marca_equipo}`}
          onConfirm={(firma) => {
            setOathFirma(firma)
            // Capturar GPS de llegada cuando firma
            enviarPing(servicio.id, 'llegada', token).catch(() => {})
          }}
        />
      )}

      {/* Header */}
      <header className="bg-white border-b border-gray-100 shadow-sm">
        <div className="max-w-lg mx-auto px-4 h-14 flex items-center justify-between">
          <div className="relative w-28 h-8">
            <Image src="/Baird_Service_Logo.png" alt="Baird Service" fill sizes="112px" className="object-contain object-left" />
          </div>
          <span className="text-xs text-purple-700 bg-purple-100 px-2 py-1 rounded-full font-medium">
            Diagnostico
          </span>
        </div>
      </header>

      <div className="flex-1 max-w-lg mx-auto px-4 py-6 w-full">
        {/* Borrador recuperado / aviso (2026-11-03) */}
        {avisoBorrador && (
          <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-3 mb-4 flex items-start gap-2">
            <span className="text-base leading-5">💾</span>
            <p className="text-xs text-emerald-900 flex-1">{avisoBorrador}</p>
            <button
              type="button"
              onClick={() => setAvisoBorrador(null)}
              className="text-emerald-700 text-lg leading-none px-1"
              aria-label="Cerrar aviso"
            >
              ×
            </button>
          </div>
        )}

        {/* Service summary */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 mb-4">
          <h2 className="text-lg font-bold text-slate-900 mb-3">Datos del servicio</h2>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-gray-500">Equipo</span>
              <span className="font-semibold text-slate-900">{servicio!.tipo_equipo} {servicio!.marca_equipo}</span>
            </div>
            {modeloEquipo && (
              <div className="flex justify-between">
                <span className="text-gray-500">Modelo</span>
                <span className="font-mono text-xs text-slate-700 bg-gray-100 px-2 py-0.5 rounded">{modeloEquipo}</span>
              </div>
            )}
            <div className="flex justify-between">
              <span className="text-gray-500">Cliente</span>
              <span className="text-slate-700">{servicio!.cliente_nombre}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-gray-500">Zona</span>
              <span className="text-slate-700">{servicio!.zona_servicio}, {servicio!.ciudad_pueblo}</span>
            </div>
            <div>
              <span className="text-gray-500">Problema reportado:</span>
              <p className="text-slate-700 text-xs mt-1">{novedadesSinModelo}</p>
            </div>
          </div>
        </div>

        {/* Receptor del servicio (2026-10-13): al COMENZAR el diagnóstico, con el
            técnico ya en el domicilio, registra a quien recibe si no es el
            titular. Guarda de inmediato (independiente del submit). */}
        <ReceptorServicio
          solicitudId={servicio!.id}
          portalToken={token}
          clienteNombre={servicio!.cliente_nombre}
          clienteTelefono={servicio!.cliente_telefono}
          inicial={servicio!.receptor_telefono && servicio!.receptor_nombre
            ? {
                nombre: servicio!.receptor_nombre,
                telefono: servicio!.receptor_telefono,
                relacion: servicio!.receptor_relacion ?? '',
                acepto: !!servicio!.receptor_acepto_at,
              }
            : null}
        />

        {/* WARRANTY: Pago al técnico (rango antes de diagnóstico, proyección después). */}
        {servicio!.es_garantia && pagoBreakdown && (
          <div className="mb-4">
            <PagoTecnicoBreakdown breakdown={pagoBreakdown} />
          </div>
        )}

        {/* NON-WARRANTY: Particular service info banner */}
        {!servicio!.es_garantia && (
          <div className="rounded-2xl shadow-sm border-2 border-blue-300 bg-blue-50 p-5 mb-4">
            <div className="flex items-center gap-2 mb-2">
              <span className="text-xl">💼</span>
              <h3 className="text-sm font-bold text-slate-900">Servicio particular</h3>
            </div>
            <p className="text-xs text-gray-600">
              Este es un servicio particular (sin garantía). Indica tu costo total — el sistema agrega IVA y comisión Baird automáticamente.
            </p>
            <p className="text-xs text-blue-900 mt-2 bg-blue-100 rounded-lg p-2">
              ℹ️ <strong>Si necesitas repuesto:</strong> tu cotización pasará primero por revisión del equipo Baird para fijar el costo final de los repuestos. El cliente recibirá la cotización una vez que admin la complete.
            </p>
          </div>
        )}

        {/* Diagnostic form */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 mb-4">
          <h2 className="text-lg font-bold text-slate-900 mb-1">Diagnostico del tecnico</h2>
          <p className="text-xs text-gray-400 mb-4">Registra el problema real identificado en el equipo</p>

          {/* Problem description */}
          <div className="mb-5">
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
              Problema real identificado *
            </label>
            <textarea
              value={diagnosticoTexto}
              onChange={(e) => setDiagnosticoTexto(e.target.value)}
              placeholder="Describe detalladamente el problema real encontrado en el equipo..."
              rows={4}
              className="w-full border border-gray-200 rounded-xl py-3 px-4 text-sm focus:outline-none focus:ring-2 focus:ring-purple-500 resize-none"
            />
            {diagnosticoTexto.length > 0 && diagnosticoTexto.length < 10 && (
              <p className="text-xs text-red-500 mt-1">Minimo 10 caracteres</p>
            )}
          </div>

          {/* Fault code selector (warranty + particular).
              Hasta 2026-05-13 solo aparecía en garantía. Se habilitó también en
              particular para que las familias REFRIGERACION / LAVADO / CENTROS DE
              LAVADO / etc. queden disponibles al técnico independientemente del
              flujo. La API persiste `codigo_falla` en triaje_resultado y
              cotizacion (para particular) para consulta posterior. */}
          <CodigoFallaSelector
            tipoEquipo={servicio!.tipo_equipo}
            diagnosticoTexto={diagnosticoTexto}
            value={codigoFalla}
            onChange={setCodigoFalla}
          />

          {/* Complexity selection — NO prices shown */}
          <div className="mb-5">
            <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
              Nivel de complejidad de la reparacion *
            </label>
            <div className="space-y-2">
              {(Object.entries(TARIFAS_MANO_OBRA) as [ComplejidadServicio, typeof TARIFAS_MANO_OBRA['baja']][]).map(([key, tarifa]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setComplejidad(key)}
                  className={`w-full text-left px-4 py-3.5 rounded-xl border-2 transition-all ${
                    complejidad === key
                      ? 'border-purple-500 bg-purple-50'
                      : 'border-gray-200 bg-white hover:border-gray-300'
                  }`}
                >
                  <div className="flex items-center gap-3">
                    <div className={`w-8 h-8 rounded-full flex items-center justify-center text-sm font-bold shrink-0 ${
                      complejidad === key ? 'bg-purple-600 text-white' : 'bg-gray-100 text-gray-600'
                    }`}>
                      {/* Inicial de la complejidad (B/M/A) en lugar del código
                          interno MABE — el técnico no necesita ver el código. */}
                      {tarifa.label[0]}
                    </div>
                    <div>
                      <span className={`text-sm font-bold ${complejidad === key ? 'text-purple-800' : 'text-slate-900'}`}>
                        {tarifa.label}
                      </span>
                      <p className="text-xs text-gray-500 mt-0.5">{tarifa.descripcion}</p>
                    </div>
                  </div>
                </button>
              ))}
            </div>
          </div>

          {/* Nota del flujo de repuestos (actualizada 2026-08-02): en garantía el
              pedido va directo al supervisor de la marca; en particular el
              equipo Baird revisa el precio de los repuestos antes de cotizar. */}
          <div className="mb-5 bg-amber-50 border border-amber-200 rounded-xl p-3">
            <p className="text-xs text-amber-900">
              💡 <strong>Repuestos:</strong> tú indicas qué repuestos se necesitan (con SKU).{' '}
              {servicio!.es_garantia
                ? 'El pedido le llega de inmediato al supervisor de la marca, quien coordina el envío — te avisaremos cuando vaya en camino.'
                : 'El equipo Baird fija el precio de los repuestos antes de enviar la cotización al cliente.'}
            </p>
          </div>
        </div>

        {/* Productos necesarios (SKUs requeridos) */}
        <ProductosNecesariosForm
          productos={productosNecesarios}
          onChange={setProductosNecesarios}
          marcaEquipo={servicio!.marca_equipo}
          modeloEquipo={modeloEquipo}
          solicitudId={servicio!.id}
        />

        {/* Productos recomendados (limpiadores, accesorios — opcional) */}
        <ProductosRecomendadosForm
          productos={productosRecomendados}
          onChange={setProductosRecomendados}
        />

        {/* Link al store oficial — útil para conseguir SKUs de repuestos */}
        {(productosNecesarios.length > 0 || productosRecomendados.length > 0) && (
          <div className="mb-4">
            <TiendaRepuestosLink
              variant="banner"
              tone="emerald"
              texto={`Consigue los repuestos listados en tienda.bairdservice.com con tu código de descuento — productos originales con factura DIAN. Al pagar, escribe el código del servicio ${codigoServicio(id)} en la nota del pedido.`}
            />
          </div>
        )}

        {/* Foto de la placa del producto — SECCIÓN PROPIA del formulario,
            obligatoria en todos los flujos (2026-08-02). La placa (etiqueta
            del fabricante) trae el modelo exacto del equipo — sin ella no se
            pueden validar repuestos ni la tarifa de garantía. */}
        <div className="bg-white rounded-2xl shadow-sm border-2 border-amber-300 p-5 mb-4">
          <h2 className="text-lg font-bold text-slate-900 mb-1">🏷️ Foto de la placa del producto *</h2>
          <p className="text-xs text-gray-400 mb-3">
            La etiqueta del fabricante donde se vea claramente el <strong>modelo</strong> del
            equipo. Obligatoria para validar repuestos y la garantía.
          </p>
          {fotoPlaca ? (
            <div className="relative w-36 aspect-square rounded-xl overflow-hidden bg-gray-100 border border-amber-200">
              {fotoPlaca.preview && fotoPlaca.preview !== 'video' ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={fotoPlaca.preview} alt="Placa del producto" className="w-full h-full object-cover" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-2xl">🏷️</div>
              )}
              <EstadoSubidaOverlay archivo={fotoPlaca} onReintentar={colaPlaca.reintentar} />
              <button
                onClick={() => colaPlaca.quitar(fotoPlaca.id)}
                className="absolute top-1.5 right-1.5 w-7 h-7 bg-red-500 text-white rounded-full flex items-center justify-center text-sm font-bold shadow-lg hover:bg-red-600"
              >
                ×
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => placaInputRef.current?.click()}
                className="rounded-xl border-2 border-dashed border-amber-400 bg-amber-50 py-5 flex flex-col items-center justify-center hover:bg-amber-100 transition-colors"
              >
                <span className="text-2xl mb-1">📷</span>
                <span className="text-xs font-semibold text-amber-800">Tomar foto</span>
              </button>
              <button
                type="button"
                onClick={() => placaGaleriaInputRef.current?.click()}
                className="rounded-xl border-2 border-dashed border-amber-300 bg-white py-5 flex flex-col items-center justify-center hover:bg-amber-50 transition-colors"
              >
                <span className="text-2xl mb-1">🖼️</span>
                <span className="text-xs font-semibold text-amber-800">Elegir de galería</span>
              </button>
            </div>
          )}
          {/* Cámara: capture="environment" abre la cámara trasera directamente. */}
          <input
            ref={placaInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(e) => handlePlacaSelect(e.target.files)}
          />
          {/* Galería: SIN capture para que iOS/Android muestren la biblioteca de
              imágenes (en iOS capture="environment" oculta "Photo Library"). */}
          <input
            ref={placaGaleriaInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => handlePlacaSelect(e.target.files)}
          />
        </div>

        {/* Evidence upload */}
        <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-5 mb-4">
          <h2 className="text-lg font-bold text-slate-900 mb-1">Evidencia del fallo *</h2>
          <p className="text-xs text-gray-400 mb-3">
            Toma fotos del problema o graba video de la falla/prueba con el botón 🎬.
            Hasta {MAX_EVIDENCIAS} archivos; si el video es largo, súbelo en varios clips de máx {MAX_VIDEO_SIZE_MB} MB.
            Cada archivo se sube solo mientras terminas el formulario.
          </p>

          {/* File grid — cada tile muestra el estado de su subida en segundo plano. */}
          <div className="grid grid-cols-2 gap-3 mb-3">
            {evidencias.map((arch, idx) => (
              <div key={arch.id} className="relative aspect-square rounded-xl overflow-hidden bg-gray-100 border border-gray-200">
                {arch.tipo === 'video' ? (
                  <div className="w-full h-full flex flex-col items-center justify-center bg-slate-800 text-white">
                    <span className="text-3xl mb-1">🎬</span>
                    <span className="text-xs font-medium">{arch.file.name?.substring(0, 20)}</span>
                    <span className="text-[10px] text-gray-300 mt-0.5">
                      {(arch.file.size / (1024 * 1024)).toFixed(1)} MB
                    </span>
                  </div>
                ) : arch.preview ? (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img src={arch.preview} alt={`Evidencia ${idx + 1}`} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center text-2xl text-gray-300">📷</div>
                )}
                <EstadoSubidaOverlay archivo={arch} onReintentar={colaEvidencia.reintentar} />
                <button
                  onClick={() => colaEvidencia.quitar(arch.id)}
                  className="absolute top-1.5 right-1.5 w-7 h-7 bg-red-500 text-white rounded-full flex items-center justify-center text-sm font-bold shadow-lg hover:bg-red-600"
                >
                  ×
                </button>
              </div>
            ))}

            {evidencias.length < MAX_EVIDENCIAS && (
              <>
                <button
                  onClick={() => fotoInputRef.current?.click()}
                  className="aspect-square rounded-xl border-2 border-dashed border-gray-300 flex flex-col items-center justify-center hover:border-purple-400 hover:bg-purple-50/50 transition-colors"
                >
                  <span className="text-2xl mb-1">📷</span>
                  <span className="text-xs text-gray-500 font-medium">Tomar foto</span>
                  <span className="text-[10px] text-gray-400 mt-0.5">Se comprime sola</span>
                </button>
                {/* Video como tile de primer nivel (2026-08-12): antes era un
                    link chiquito debajo de la grilla y los técnicos no lo veían
                    al registrar la falla/prueba en video. */}
                <button
                  onClick={() => videoInputRef.current?.click()}
                  className="aspect-square rounded-xl border-2 border-dashed border-purple-300 bg-purple-50/50 flex flex-col items-center justify-center hover:border-purple-500 hover:bg-purple-50 transition-colors"
                >
                  <span className="text-2xl mb-1">🎬</span>
                  <span className="text-xs text-purple-700 font-semibold">Grabar video</span>
                  <span className="text-[10px] text-gray-400 mt-0.5">Máx {MAX_VIDEO_SIZE_MB} MB</span>
                </button>
              </>
            )}
          </div>

          {/* Input principal — solo fotos. accept="image/*" + capture="environment"
              hace que Android abra la cámara trasera en modo foto directamente.
              Sin esto, accept="image/*,video/*" causa que algunos Android abran
              en modo video por default, lo que confunde a técnicos nuevos. */}
          <input
            ref={fotoInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            multiple
            className="hidden"
            onChange={(e) => handleFileSelect(e.target.files)}
          />

          {/* Input para video desde cámara — lo dispara el tile "Grabar video". */}
          <input
            ref={videoInputRef}
            type="file"
            accept="video/*"
            capture="environment"
            className="hidden"
            onChange={(e) => handleFileSelect(e.target.files)}
          />

          {/* Input para galería — sin capture para que iOS/Android muestren la
              biblioteca de fotos y videos existentes. Acepta múltiples. */}
          <input
            ref={galeriaInputRef}
            type="file"
            accept="image/*,video/*"
            multiple
            className="hidden"
            onChange={(e) => handleFileSelect(e.target.files)}
          />

          {evidencias.length < MAX_EVIDENCIAS && (
            <div className="flex flex-wrap gap-x-4 gap-y-1 mb-2">
              <button
                type="button"
                onClick={() => galeriaInputRef.current?.click()}
                className="text-xs text-gray-600 underline hover:text-purple-700"
              >
                🖼️ Elegir foto o video de galería
              </button>
            </div>
          )}

          <p className="text-[10px] text-gray-400">
            {evidencias.length}/{MAX_EVIDENCIAS} archivos · Fotos del fallo y/o videos (máx {MAX_VIDEO_SIZE_MB} MB cada uno)
            {evidencias.length > 0 && (
              <span className={`block mt-0.5 font-medium ${colaEvidencia.resumen.errores > 0 ? 'text-red-600' : colaEvidencia.resumen.enCurso > 0 ? 'text-purple-600' : 'text-emerald-600'}`}>
                {textoResumenCola(colaEvidencia.resumen)}
              </span>
            )}
          </p>
        </div>

        {/* Siguiente paso — 4 opciones (los detalles del repuesto van en Productos necesarios) */}
        <SiguientePasoSelector
          data={siguientePaso}
          onChange={setSiguientePaso}
          tieneProductosNecesarios={productosNecesarios.length > 0}
          opcionMantenimiento={opcionMantenimiento}
        />

        {/* Particular: lo que el técnico quiere ganar (mano de obra + repuestos).
            El cliente paga = costo × 1.13 utilidad Baird × 1.19 IVA.
            VISIBLE DESDE EL INICIO en todo servicio particular (fix 2026-07-09:
            antes solo aparecía tras elegir siguiente paso, y más arriba en la
            página — los técnicos no lo encontraban). Solo se oculta si el paso
            elegido cierra el servicio sin cotización. Obligatorio únicamente
            para reparar/esperar_repuesto (requiereCostoParticular). */}
        {!servicio!.es_garantia &&
          !esMantenimientoCatalogo &&
          siguientePaso?.paso !== 'no_reparable' &&
          siguientePaso?.paso !== 'negativa_cliente' && (
          <div className="bg-white rounded-2xl shadow-sm border-2 border-purple-200 p-5 mb-4">
            <h2 className="text-lg font-bold text-slate-900 mb-1">¿Cuánto quieres ganar por esta reparación? <span className="text-red-500">*</span></h2>
            <p className="text-xs text-gray-400 mb-4">
              <strong>Valor en COP requerido para generar la cotización.</strong> Mano de obra + repuestos — este monto es TU PAGO y lo recibes completo. El cliente NO ve este valor: a él le llega el total con utilidad Baird e IVA.
            </p>
            <div className="relative">
              <span className="absolute left-4 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-medium">$</span>
              <input
                type="text"
                inputMode="numeric"
                value={costoTecnico}
                onChange={(e) => {
                  const v = e.target.value.replace(/[^0-9]/g, '')
                  setCostoTecnico(v ? parseInt(v, 10).toLocaleString('es-CO') : '')
                }}
                placeholder="0"
                className="w-full border border-gray-200 rounded-xl py-3 pl-8 pr-14 text-base focus:outline-none focus:ring-2 focus:ring-purple-500"
              />
              <span className="absolute right-4 top-1/2 -translate-y-1/2 text-gray-500 text-sm font-semibold">COP</span>
            </div>
            {costoTecnicoNum <= 0 && (
              <p className="text-xs text-amber-700 mt-1">⚠️ Ingresa un valor mayor a 0 en COP.</p>
            )}
            {tarifaParticular && (
              <div className="mt-4 bg-purple-50 border border-purple-200 rounded-xl p-3 text-xs">
                <div className="flex justify-between text-gray-600 mb-1">
                  <span>Tu pago (lo que recibes)</span>
                  <span className="font-medium text-slate-800">${formatCOP(tarifaParticular.costoTecnico)}</span>
                </div>
                <div className="flex justify-between text-gray-600 mb-1">
                  <span>+ Utilidad Baird 13%</span>
                  <span className="text-slate-700">${formatCOP(tarifaParticular.margenBaird)}</span>
                </div>
                <div className="flex justify-between text-gray-600 mb-2">
                  <span>+ IVA 19%</span>
                  <span className="text-slate-700">${formatCOP(tarifaParticular.ivaCliente)}</span>
                </div>
                <div className="flex justify-between font-bold text-purple-900 border-t border-purple-200 pt-2">
                  <span>Total al cliente (incluye IVA)</span>
                  <span>${formatCOP(tarifaParticular.totalCliente)}</span>
                </div>
              </div>
            )}
          </div>
        )}

        {/* Servicios adicionales en el mismo caso (2026-12-18): solo particular
            y solo si el paso elegido genera cotización. */}
        {!servicio!.es_garantia &&
          !esServicioPrecioFijo(servicio!) &&
          siguientePaso?.paso !== 'no_reparable' &&
          siguientePaso?.paso !== 'negativa_cliente' && (
          <ServiciosAdicionalesForm
            value={adicionales}
            onChange={setAdicionales}
            creadaEn={servicio!.created_at}
            modo="tecnico"
            disabled={enviando}
            principal={principalAdicionales}
            notaSinPrincipal="El total del caso lo ves cuando escribas el valor de la reparación."
          />
        )}

        {/* Error message */}
        {error && servicio && (
          <div className="bg-red-50 border border-red-200 rounded-xl p-3 mb-4">
            <p className="text-sm text-red-700">{error}</p>
          </div>
        )}

        {/* Progress: mientras se envía y aún quedan archivos subiendo, se muestra
            el avance real de la cola; después, el paso ("Guardando…"). */}
        {progreso && (() => {
          const enCurso = colaEvidencia.resumen.enCurso + colaPlaca.resumen.enCurso
          const total = colaEvidencia.resumen.total + colaPlaca.resumen.total
          const pct = colaEvidencia.resumen.pct
          const texto = enviando && enCurso > 0 ? mensajeProgresoSubida(total - enCurso, total, pct) : progreso
          return (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-3 mb-4">
              <p className="text-sm text-blue-700 flex items-center gap-2">
                <span className="animate-spin h-4 w-4 border-2 border-blue-500 border-t-transparent rounded-full" />
                {texto}
              </p>
              {enviando && enCurso > 0 && pct > 0 && pct < 100 && (
                <div className="mt-2 h-1.5 w-full rounded-full bg-blue-100 overflow-hidden">
                  <div className="h-full bg-blue-500 transition-[width] duration-300" style={{ width: `${pct}%` }} />
                </div>
              )}
              {puedeRegistrarConLoSubido && enCurso > 0 && (
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={registrarConLoSubido}
                    className="w-full bg-white border border-blue-300 text-blue-800 font-semibold py-2.5 px-4 rounded-lg text-sm hover:bg-blue-100"
                  >
                    Registrar ya con lo subido ({evidenciasListas} archivo{evidenciasListas === 1 ? '' : 's'})
                  </button>
                  <p className="text-[11px] text-blue-700 mt-1">
                    Si la red está lenta, registra con la placa y las fotos que ya subieron. Lo que falte se quita del envío.
                  </p>
                </div>
              )}
            </div>
          )
        })()}

        {/* Submit */}
        <button
          onClick={enviarDiagnostico}
          disabled={enviando || !canSubmit}
          className={`w-full font-bold py-4 px-6 rounded-xl text-base transition-all shadow-sm mb-8 ${
            canSubmit && !enviando
              ? 'bg-purple-600 hover:bg-purple-700 active:scale-[0.99] text-white'
              : 'bg-gray-300 text-gray-500 cursor-not-allowed'
          }`}
        >
          {enviando ? (
            <span className="flex items-center justify-center gap-2">
              <span className="animate-spin h-5 w-5 border-2 border-white border-t-transparent rounded-full" />
              {progreso || 'Guardando...'}
            </span>
          ) : (
            'Registrar diagnostico'
          )}
        </button>

        {!canSubmit && !enviando && (() => {
          // Cover ALL validation conditions in canSubmit + show first failing
          const motivo =
            !diagnosticoTexto || diagnosticoTexto.length < 10
              ? 'Describe el problema encontrado (mínimo 10 caracteres)'
              : !complejidad
                ? 'Selecciona el nivel de complejidad'
                : evidencias.length === 0
                  ? 'Adjunta al menos una foto o video del fallo'
                  : !fotoPlaca
                  ? 'Toma la foto de la placa del producto (etiqueta con el modelo)'
                  : !oathFirma
                    ? 'Firma la declaración bajo juramento (botón al inicio)'
                    : !siguientePaso
                      ? 'Elige el siguiente paso (4 opciones)'
                      : siguientePaso.paso === 'esperar_repuesto' && productosNecesarios.length === 0
                        ? 'Agrega al menos un repuesto con SKU en la sección "Productos necesarios"'
                        : !productosCompletos
                          ? 'Completa SKU, descripción y cantidad en cada repuesto'
                          : !recomendadosCompletos
                            ? 'Cada recomendación debe tener nombre'
                            : (siguientePaso.paso === 'no_reparable' || siguientePaso.paso === 'negativa_cliente') && !siguientePaso.detalle?.trim()
                              ? 'Describe el motivo del cierre del servicio'
                              : requiereCostoParticular && !costoParticularListo
                                ? 'Ingresa tu costo total para generar la cotización'
                                : 'Faltan datos por completar'
          return (
            <p className="text-center text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 -mt-4 mb-8">
              ⚠️ {motivo}
            </p>
          )
        })()}
      </div>
    </div>
  )
}
