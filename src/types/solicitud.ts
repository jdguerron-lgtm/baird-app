// Tipos y enums para el sistema de solicitudes de servicio

// Enums para valores predefinidos
export const TIPOS_EQUIPO = [
  'Lavadora',
  'Secadora',
  'Lavadora Secadora',  // equipo combo (2-en-1)
  'Nevera',
  'Nevecón',
  'Horno',
  'Estufa',
  'Aire Acondicionado',
  'Lavavajillas',
] as const

export type TipoEquipo = typeof TIPOS_EQUIPO[number]

export const TIPOS_SOLICITUD = [
  'Diagnóstico',
  'Reparación',
  'Mantenimiento',
  'Cambio de filtro',
] as const

export type TipoSolicitud = typeof TIPOS_SOLICITUD[number]

// Tipo completo del formulario del cliente
export interface SolicitudFormData {
  cliente_nombre: string
  cliente_telefono: string
  // Opcional — cédula/NIT para la factura electrónica (2026-08-25). Vacío/
  // ausente = consumidor final. Columna cliente_cedula en BD (migración
  // 20260825). Opcional para no romper constructores existentes (carga
  // masiva Excel, rows de BD viejas).
  cliente_cedula?: string
  direccion: string
  // Solo particular (opcionales). No son columnas en BD: el servidor los
  // anexa a `direccion` al insertar, así llegan a todo consumidor
  // (WhatsApp técnico, admin, supervisor, export) sin migración.
  edificio_conjunto: string
  apto_casa: string
  ciudad_pueblo: string
  zona_servicio: string
  marca_equipo: string
  tipo_equipo: TipoEquipo
  tipo_solicitud: TipoSolicitud
  novedades_equipo: string
  es_garantia: boolean
  numero_serie_factura: string
  // Campos para WhatsApp y coordinación de visita
  pago_tecnico: number          // Valor del servicio en COP (pago a Baird Service)
  horario_visita_1: string      // Primera franja horaria preferida
  horario_visita_2: string      // Segunda franja horaria preferida
  // Código de descuento (2026-10-19, opcional, solo particular). '' = sin
  // código. No es columna: el servidor valida y guarda el snapshot
  // (descuento_codigo / descuento_tipo / descuento_valor) en la solicitud.
  codigo_descuento?: string
  // Técnico de preferencia (2026-10-15, opcional): id de un técnico verificado
  // y `visible_para_cliente` que cubre ciudad + tipo de equipo. '' / ausente =
  // sin preferencia (oferta abierta). Columna `tecnico_preferido_id` en BD.
  tecnico_preferido_id?: string
}

// Tipo del registro completo en BD (con ID y metadata del servidor)
// Estados del flujo de solicitud (customer-first scheduling) — 19 estados
// Warranty:     pendiente_horario → notificada → asignada → en_proceso | esperando_repuesto → repuesto_en_camino | repuesto_recibido → en_proceso → confirmacion_pendiente → completada | en_disputa
//                                                          | finalizado_sin_reparacion | reparacion_rechazada
//                                 → sin_agendar (timeout)
// Non-warranty: pendiente_horario → notificada → asignada → cotizacion_enviada → en_proceso → confirmacion_pendiente → completada
//                                                                              → cotizacion_rechazada
// Renombre 2026-07-09 (migraciones 20260709_renombrar_estados_*):
//   verificacion_pendiente → aprobacion_paso_pendiente
//   en_verificacion        → confirmacion_pendiente
//   cancelada_cliente      → reparacion_rechazada
// Purga/fusión 2026-07-09 (22→18, migración 20260709_purga_estados_contract):
//   diagnostico_pendiente  → fusionado en asignada (es_garantia distingue el flujo)
//   pendiente / cotizacion_aprobada / reagendamiento_pendiente → eliminados
//   (0 filas, ningún writer; cotizacion_aprobada saltaba directo a en_proceso
//   y reagendamiento_pendiente nunca se escribía — reagendar conserva estado)
// La historia en solicitud_eventos conserva los nombres viejos (append-only);
// ESTADO_LABELS/ESTADO_ESTILOS mantienen aliases legacy para renderizarla.
export type EstadoSolicitud =
  | 'pendiente_horario'            // cliente debe elegir horario antes de notificar técnicos
  | 'sin_agendar'                  // cliente no confirmó horario tras los recordatorios (particular 24h+12h; garantía 3 recordatorios → 84h) (terminal)
  | 'no_show_cliente'              // (2026-05-10) cliente no estuvo en la visita agendada (terminal). Hoy solo se alcanza vía /api/admin/cambiar-estado
  | 'notificada'
  | 'asignada'                     // técnico aceptó; visita pendiente (ambos flujos — antes particular usaba diagnostico_pendiente)
  | 'aprobacion_paso_pendiente'    // post-diagnóstico (garantía), cliente debe aprobar el siguiente paso propuesto (antes: verificacion_pendiente)
  | 'cotizacion_enviada'           // Non-warranty: quote sent to customer
  | 'cotizacion_rechazada'         // Non-warranty: customer rejected quote (terminal)
  | 'esperando_repuesto'           // post-diagnóstico, repuesto pendiente (garantía entra DIRECTO desde el diagnóstico — 2026-08-02)
  | 'repuesto_en_camino'           // (2026-08-02): supervisor subió la guía de envío; cliente agenda la visita de finalización
  | 'repuesto_recibido'            // (2026-05-29): repuesto llegó; cliente debe reprogramar fecha (tentativa) antes de en_proceso
  | 'pendiente_pricing'            // (2026-05-07): técnico envió diagnóstico con esperar_repuesto en PARTICULAR; admin fija precio/tiempo_entrega (garantía va directo a esperando_repuesto desde 2026-08-02)
  | 'finalizado_sin_reparacion'    // equipo no reparable (terminal)
  | 'reparacion_rechazada'         // cliente rechazó proceder con reparación tras diagnóstico (terminal) (antes: cancelada_cliente)
  | 'en_proceso'
  | 'confirmacion_pendiente'       // servicio completado; cliente debe confirmar satisfacción (antes: en_verificacion)
  | 'completada'
  | 'cancelada'
  | 'en_disputa'

// Acción siguiente al diagnóstico — el técnico elige una de 4 opciones
export type SiguientePasoDiagnostico =
  | 'reparar'             // proceder con la reparación (estado: en_proceso)
  | 'esperar_repuesto'    // requiere repuesto (estado: esperando_repuesto)
  | 'no_reparable'        // imposibilidad de arreglo (estado: finalizado_sin_reparacion)
  | 'negativa_cliente'    // cliente rechazó reparación (estado: reparacion_rechazada)

// Detalle del repuesto requerido — siempre con SKU
export interface RepuestoRequerido {
  sku: string
  descripcion: string
  costo?: number          // 0 en garantía. En particular: lo fija admin tras diagnóstico.
  tiempo_estimado: string // ej: "3-5 días hábiles" — fijado por admin
}

/**
 * Producto necesario para la reparación (cotización particular o repuesto garantía).
 * El técnico aporta SKU, descripción y cantidad.
 * El admin de Baird fija precio_unitario tras revisar (solo aplica para particular).
 */
export interface ProductoNecesario {
  sku: string
  descripcion: string
  cantidad: number
  precio_unitario?: number  // admin fills (non-warranty)
  subtotal?: number          // computed: cantidad * precio_unitario
  imagen_url?: string        // foto del repuesto/producto requerido (Storage: evidencias-servicio)
}

/**
 * Producto recomendado al cliente (no obligatorio para la reparación).
 * Ejemplo: limpiadores, productos de mantenimiento. Sin SKU obligatorio,
 * sin precio (informativo). El cliente decide si los incluye.
 */
export interface ProductoRecomendado {
  nombre: string
  descripcion: string
}

// Versión vigente de los Términos y Condiciones.
// Bump al cambiar texto de /terminos. Se persiste en
// solicitudes_servicio.tyc_version al confirmar horario.
export const TYC_VERSION = '2026.10.29'

// ──────────────────────────────────────────────────────────
// Self-service (cliente cancela / reagenda desde WhatsApp)
// ──────────────────────────────────────────────────────────
// Tiempo mínimo antes del horario en que la cancelación es "a tiempo".
// Por debajo del cutoff la solicitud se cancela igual, pero queda marcada
// como tardía para liquidación al técnico (visita-en-falso garantía) o
// no-reembolso del anticipo (particular).
export const CANCELACION_CUTOFF_HORAS = 4

// Máximo de reagendamientos que el cliente puede hacer por sí mismo.
// Pasado este número, el flujo cae a admin manual.
export const MAX_REAGENDAMIENTOS_CLIENTE = 2

/** Estados desde los cuales el cliente puede cancelar por sí mismo */
export const ESTADOS_CANCELABLES_POR_CLIENTE: ReadonlySet<string> = new Set([
  'pendiente_horario',
  'notificada',
  'asignada',
  'aprobacion_paso_pendiente',
  'pendiente_pricing',
  'cotizacion_enviada',
  'esperando_repuesto',
  'repuesto_en_camino',
  'repuesto_recibido',
])

// Nota: `repuesto_recibido` y `repuesto_en_camino` NO entran en ESTADOS_REAGENDABLES_POR_CLIENTE.
// La reprogramación tras llegada de repuesto usa su propio flujo dedicado
// (/reprogramar-repuesto/[token] + /api/reprogramar-repuesto), no el botón
// genérico de reagendar (procesarReagendamientoCliente). Mantener un solo
// camino evita que dos endpoints escriban horario_confirmado en paralelo.
/** Estados desde los cuales el cliente puede reagendar por sí mismo */
export const ESTADOS_REAGENDABLES_POR_CLIENTE: ReadonlySet<string> = new Set([
  'pendiente_horario',
  'notificada',
  'asignada',
])

// Timeouts del flujo de horario — extendidos para no romper enlaces durante la jornada del cliente
export const HORARIO_TIMEOUT_HORAS = 24       // recordatorio tras 24h
export const HORARIO_FINAL_TIMEOUT_HORAS = 36 // sin_agendar tras 24h + 12h adicionales
// Tokens de aceptación de técnicos: ahora 3h (era 30 min) — coordinar con TOKEN_EXPIRATION_MS en whatsapp.service.ts

// Cotización de reparación (non-warranty)
//
// v2 2026-05-07: el técnico solo aporta diagnóstico + lista de productos
// (necesarios + recomendados). El admin de Baird fija mano_obra,
// precio_unitario por producto y tiempo_entrega antes de notificar al cliente.
//
// Mientras pendiente_precio=true, los campos mano_obra/repuestos/total son 0.
export interface CotizacionReparacion {
  diagnostico_tecnico: string
  // Tech aporta:
  productos_necesarios?: ProductoNecesario[]   // SKUs requeridos para la reparación
  productos_recomendados?: ProductoRecomendado[] // opcionales (limpiadores, etc.)
  // Admin fija:
  pendiente_precio?: boolean
  pricing_set_at?: string
  pricing_set_by?: string
  tiempo_entrega?: string                       // ej: "3-5 días hábiles"
  // Totales (admin completa):
  mano_obra: number
  repuestos: number      // suma de subtotales de productos_necesarios
  total: number          // TOTAL al cliente (costo_tecnico × ≈1.3675 desde 2026-08-19; × 1.3447 entre 2026-07-05 y 2026-08-18). Desde 2026-08-25 incluye ADEMÁS el diagnóstico (total = diagnostico_cliente + servicio_cliente)
  // Desglose al cliente (desde 2026-08-25 — el diagnóstico se SUMA al total,
  // ya no se abona contra él; ausentes en cotizaciones anteriores):
  diagnostico_cliente?: number   // tarifa de la visita de diagnóstico (catálogo, IVA incl.)
  servicio_cliente?: number      // servicio cotizado todo incluido (mano de obra + repuestos + IVA)
  // Auditoría interna del cálculo (no visible al cliente):
  costo_tecnico?: number         // lo que recibe el técnico (su input)
  base_venta?: number            // costo_tecnico + margen_baird — base gravable DIAN (desde 2026-07-05)
  iva_venta?: number             // 19% sobre base_venta (desde 2026-07-05)
  margen_baird?: number          // utilidad Baird (13% del costo_tecnico desde 2026-07-05; antes 10% del subtotal con IVA) + 10% del recargo finde
  comision_pasarela?: number     // mitad de la comisión Wompi trasladada al cliente, en base gravable (desde 2026-08-19; ver COMISION_PASARELA)
  recargo_weekend?: number       // recargo finde/festivo BRUTO incorporado al total (0 si no aplica; desde 2026-07-21)
  mano_obra_admin?: number       // mano de obra fijada por admin (flujo esperar_repuesto)
  repuestos_total_admin?: number // suma de subtotales fijados por admin
  subtotal_con_iva?: number      // LEGACY (modelo pre-2026-07-05: costo × 1.19) — solo en cotizaciones viejas
  // Legacy / compat:
  repuestos_detalle?: string
  // Código de falla (opcional, habilitado en particular desde 2026-05-13).
  // Sirve para análisis posterior; no afecta precios.
  codigo_falla?: number
  descripcion_falla?: string
  familia_falla?: string
  // Evidencias y metadata:
  evidencias_diagnostico?: string[]
  cotizado_at: string
  aprobado_at?: string
  rechazado_at?: string
  comentario_rechazo?: string
  // "Solo mantenimiento" (2026-10-12): el técnico, en un Diagnóstico/Reparación
  // particular, eligió cobrar la tarifa de la tabla preestablecida
  // (TARIFAS_MANTENIMIENTO) en vez de cotizar. total = catálogo + recargo.
  mantenimiento_catalogo?: boolean
  // Servicios adicionales pedidos por el cliente en el mismo caso (2026-12-18).
  // Ya van sumados en `total` y en los agregados; ver utils/servicios-adicionales.
  adicionales?: import('@/lib/utils/servicios-adicionales').ServicioAdicional[]
  // Cobro final fijado a mano por el admin tras el servicio (2026-10-12,
  // /api/admin/cobro-final). total = valor fijado; no reabre aprobación.
  cobro_final_admin?: boolean
  token: string                // Token for customer approval page
  // Ajuste manual del valor al cliente (admin, 2026-05-30).
  // Set por /api/admin/actualizar-valor: sobreescribe `total` con un valor
  // nuevo, reabre la aprobación (estado → cotizacion_enviada) y notifica al
  // cliente vía plantilla valor_actualizado_cliente_v1. No toca pago_tecnico.
  valor_anterior?: number        // total previo al último ajuste manual
  valor_actualizado_at?: string  // timestamp ISO del último ajuste manual
  valor_actualizado_motivo?: string
}

// ──────────────────────────────────────────────────────────
// IVA — Estatuto Tributario, art. 420
// Los servicios de mantenimiento y reparación de
// electrodomésticos están gravados con IVA al 19%
// (regla general; no están en la lista de excluidos).
// Baird Service SAS, como sociedad, siempre es responsable
// de IVA, sin importar el tope de UVT.
//
// Convención del catálogo: TODAS las tarifas listadas en
// TARIFAS_MANTENIMIENTO y TARIFA_DIAGNOSTICO son precios
// AL CONSUMIDOR (IVA incluido). El desglose base + IVA se
// calcula con calcularBaseSinIva() para la facturación
// electrónica DIAN.
// ──────────────────────────────────────────────────────────
export const IVA_TARIFA = 0.19           // 19% — tarifa general Colombia

/** Devuelve la base gravable a partir de un precio con IVA incluido. */
export function calcularBaseSinIva(precioConIva: number): number {
  return Math.round(precioConIva / (1 + IVA_TARIFA))
}

/** Devuelve el IVA contenido en un precio con IVA incluido. */
export function calcularIvaIncluido(precioConIva: number): number {
  return precioConIva - calcularBaseSinIva(precioConIva)
}

// Tarifa de diagnóstico para servicios particulares (non-warranty)
// Precio AL CONSUMIDOR (IVA 19% incluido). Ajuste +5% (2026-05).
export const TARIFA_DIAGNOSTICO = 84000  // COP — diagnostic fee, IVA incluido (base $70.588 + IVA $13.412)
export const ANTICIPO_PORCENTAJE = 0.5   // 50% upfront

// Cambio de filtro (non-warranty) — precio fijo AL CONSUMIDOR, filtro incluido.
// Todo-incluido: repuesto (filtro) + mano de obra + IVA 19%. El cliente no paga
// nada adicional al técnico. Garantía siempre = 0.
export const TARIFA_CAMBIO_FILTRO = 180000  // COP — filtro incluido, IVA incluido (base $151.261 + IVA $28.739)

// ──────────────────────────────────────────────────────────
// Tarifas fijas del catálogo (non-warranty). Investigadas
// contra precios de talleres en Colombia (2025-2026).
// El cliente NO ingresa el precio; se calcula a partir de
// tipo_equipo × tipo_solicitud. Garantía siempre = 0 (la
// marca paga al técnico vía tariff_codigo_complejidad).
//
// IMPORTANTE: estos valores son precios AL CONSUMIDOR con
// IVA 19% incluido. Para facturación electrónica usar
// calcularBaseSinIva() y calcularIvaIncluido().
// ──────────────────────────────────────────────────────────
// Ajuste de tarifas +5% aplicado el 2026-05.
export const TARIFAS_MANTENIMIENTO: Record<TipoEquipo, number> = {
  'Lavadora':           126000,  // IVA incluido (base $105.882 + IVA $20.118)
  'Secadora':           136500,  // IVA incluido (base $114.706 + IVA $21.794)
  'Lavadora Secadora':  189000,  // IVA incluido (base $158.824 + IVA $30.176) — combo 2-en-1
  'Nevera':             147000,  // IVA incluido (base $123.529 + IVA $23.471)
  'Nevecón':            168000,  // IVA incluido (base $141.176 + IVA $26.824)
  'Estufa':             105000,  // IVA incluido (base $88.235  + IVA $16.765)
  'Horno':              115500,  // IVA incluido (base $97.059  + IVA $18.441)
  'Aire Acondicionado': 136500,  // IVA incluido (base $114.706 + IVA $21.794)
  'Lavavajillas':       147000,  // IVA incluido (base $123.529 + IVA $23.471)
}

/**
 * Precio de CATÁLOGO que paga el CLIENTE (IVA 19% incluido) por un servicio
 * de tarifa fija. NO es lo que recibe el técnico.
 *
 * ⚠️ Nombre histórico: devuelve el PRECIO AL CLIENTE, no el pago al técnico.
 * El neto que recibe el técnico se obtiene con `pagoNetoTecnicoTarifaFija()`
 * (= este valor ÷ 1.3447 × 0.8; excepción: diagnóstico paga PAGO_TECNICO_DIAGNOSTICO
 * fijo, ver tarifas/particular.ts). La columna `pago_tecnico` guarda el NETO; este
 * valor se usa para el desglose IVA del cliente en /solicitar y se deriva
 * donde se necesite vía `precioClienteServicio()`. Ver docs/TARIFAS.md.
 *
 * - Garantía → 0 (la marca paga vía tarifa por código de complejidad)
 * - Diagnóstico → TARIFA_DIAGNOSTICO
 * - Reparación → TARIFA_DIAGNOSTICO — el técnico cotizará
 *   la reparación tras el diagnóstico (flujo cotización ya existente)
 * - Mantenimiento → tarifa fija por tipo_equipo (TARIFAS_MANTENIMIENTO)
 * - Cambio de filtro → tarifa fija todo-incluido (TARIFA_CAMBIO_FILTRO, filtro incluido)
 */
export function calcularPagoTecnico(
  tipoEquipo: TipoEquipo,
  tipoSolicitud: TipoSolicitud,
  esGarantia: boolean,
): number {
  if (esGarantia) return 0
  if (tipoSolicitud === 'Diagnóstico') return TARIFA_DIAGNOSTICO
  if (tipoSolicitud === 'Reparación') return TARIFA_DIAGNOSTICO
  if (tipoSolicitud === 'Mantenimiento') return TARIFAS_MANTENIMIENTO[tipoEquipo]
  if (tipoSolicitud === 'Cambio de filtro') return TARIFA_CAMBIO_FILTRO
  return TARIFA_DIAGNOSTICO
}

/**
 * Precio que paga el CLIENTE por un servicio particular (IVA incluido) — para
 * mostrar en páginas/mensajes al cliente, vistas admin y facturación DIAN.
 *
 * Distinto de `pago_tecnico` (lo que recibe el técnico, NETO de IVA + margen).
 *
 * - Si hay cotización con `total > 0` (Reparación tras diagnóstico, o ajuste
 *   manual de admin) → ese total, que ya es `costoTecnico × 1.3447` (utilidad + IVA)
 *   e YA INCLUYE el recargo finde/festivo si aplicó (se incorpora al cotizar).
 * - Si no (tarifa fija: Mantenimiento, Cambio de filtro, o el anticipo de
 *   Diagnóstico/Reparación antes de cotizar) → el precio de catálogo
 *   + recargo finde/festivo con IVA si la visita confirmada cayó en
 *   sábado/domingo/festivo (`recargoWeekendAplicado` — bruto persistido en
 *   `solicitudes_servicio.recargo_weekend_aplicado`, cambio 2026-07-21).
 *
 * Ver docs/TARIFAS.md § "Particular".
 */
// Params tipados como string (no las uniones) porque los call sites leen
// columnas de un cliente Supabase sin tipos generados; el cast interno a las
// uniones es seguro porque los valores provienen del enum fijado al crear.
export function precioClienteServicio(
  tipoEquipo: string,
  tipoSolicitud: string,
  esGarantia: boolean,
  cotizacion?: { total?: unknown } | null,
  recargoWeekendAplicado?: number | null,
): number {
  const totalCotizacion = cotizacion?.total
  if (typeof totalCotizacion === 'number' && totalCotizacion > 0) return totalCotizacion
  const catalogo = calcularPagoTecnico(tipoEquipo as TipoEquipo, tipoSolicitud as TipoSolicitud, esGarantia)
  if (!Number.isFinite(catalogo) || catalogo <= 0) return 0
  const recargoBruto = recargoWeekendAplicado ?? 0
  const recargoCliente = !esGarantia && recargoBruto > 0
    ? Math.round(recargoBruto * (1 + IVA_TARIFA))
    : 0
  return catalogo + recargoCliente
}

export interface SolicitudServicio extends Omit<SolicitudFormData, 'pago_tecnico' | 'tecnico_preferido_id' | 'codigo_descuento'> {
  id: string
  created_at: string
  pago_tecnico: number
  estado?: EstadoSolicitud
  tecnico_asignado_id?: string
  // Técnico elegido por el cliente en el formulario (opcional). La primera
  // oferta (notificados_at NULL) va solo a él; los reenvíos a todos.
  tecnico_preferido_id?: string | null
  // Código de descuento (2026-10-19, mig 20261019_codigos_descuento): snapshot
  // tomado al reservar. Se aplica SOLO en el saldo final — ver
  // descuentoClienteParaCobro() en lib/constants/pago-cliente.ts.
  codigo_descuento_id?: string | null
  descuento_codigo?: string | null
  descuento_tipo?: 'porcentaje' | 'valor' | null
  descuento_valor?: number | null
  notificados_at?: string
  triaje_resultado?: TriajeResponse | null
  cotizacion?: CotizacionReparacion | null  // Non-warranty: quote data
  // Customer-first scheduling
  horario_token?: string
  horario_confirmado?: string
  horario_confirmado_at?: string
  horario_recordatorio_at?: string
  // Post-diagnosis branching
  siguiente_paso?: SiguientePasoDiagnostico
  siguiente_paso_detalle?: string
  siguiente_paso_at?: string
  // Reprogramación tras llegada de repuesto (estado repuesto_recibido)
  reprogramacion_token?: string
  repuesto_recibido_at?: string
  // T&C acceptance
  tyc_aceptados_at?: string
  tyc_version?: string
  // Verificación del siguiente paso (post-diagnóstico)
  verificacion_paso_token?: string
  verificacion_paso_decision?: 'aprobado' | 'rechazado'
  verificacion_paso_at?: string
  verificacion_paso_comentario?: string
  // Receptor del servicio (2026-10-13, mig 20261013_receptor_servicio): persona
  // distinta del titular que recibe al técnico y sigue el flujo en paralelo.
  // Solo con receptor_acepto_at se le espejan los WhatsApp (ver utils/receptor.ts).
  receptor_nombre?: string | null
  receptor_telefono?: string | null
  receptor_relacion?: string | null
  receptor_token?: string | null
  receptor_registrado_at?: string | null
  receptor_acepto_at?: string | null
  receptor_tyc_version?: string | null
  // Self-service (cliente cancela / reagenda)
  cliente_token?: string
  cancelado_at?: string
  cancelado_por?: 'cliente' | 'tecnico' | 'admin' | 'sistema'
  motivo_cancelacion?: string
  cancelado_tarde?: boolean
  reagendamientos_count?: number
  ultimo_reagendado_at?: string
  // Confirmación de visita por el técnico (2026-10-22, mig
  // 20261022_confirmacion_visita): el técnico confirma desde su portal, la
  // aceptación a ≤36h cuenta como confirmación, o el admin confirma por
  // llamada. Se limpia sola (trigger) si cambia la fecha o el técnico.
  // Ver docs/PROTOCOLO-VISITA.md § "Fase 0".
  fecha_visita_at?: string | null
  visita_confirmada_at?: string | null
  visita_confirmada_por?: 'tecnico' | 'aceptacion' | 'admin' | null
  tecnico_liberado_count?: number
  // Seguimiento de facturación (2026-10-22, mig 20261022_facturacion_estado):
  // qué servicio completado ya tiene FV emitida en Siigo. Solo lo escribe
  // POST /api/admin/facturacion-estado (admin o rol lectura/logística).
  facturacion_estado?: FacturacionEstado
  factura_numero?: string | null
  facturada_at?: string | null
  facturada_por?: string | null
  facturacion_nota?: string | null
}

// ─────────────────────────────────────────────────────────────────────────────
// Seguimiento de facturación (2026-10-22) — docs/FACTURACION.md
// § "Seguimiento facturado / no facturado". Mantener sincronizado con el CHECK
// solicitudes_servicio_facturacion_estado_check (mig 20261022).
// ─────────────────────────────────────────────────────────────────────────────
export const FACTURACION_ESTADOS = ['pendiente', 'facturada', 'no_aplica'] as const
export type FacturacionEstado = typeof FACTURACION_ESTADOS[number]

export const FACTURACION_ESTADO_LABEL: Record<FacturacionEstado, string> = {
  pendiente: 'Sin facturar',
  facturada: 'Facturada',
  no_aplica: 'No aplica',
}

// Evento append-only en la tabla solicitud_eventos.
// Mantener sincronizado con el CHECK solicitud_eventos_tipo_check
// (última migración: 20260612_evento_cambio_estado.sql).
export interface SolicitudEvento {
  id: number
  solicitud_id: string
  tipo:
    | 'cancelacion'
    | 'reagendamiento'
    | 'reagendamiento_confirmado'
    | 'cancelacion_revertida'
    | 'cambio_estado_admin'
    | 'nota_admin'
    | 'cambio_estado'          // transición del flujo con actor inferido (2026-06-12)
    | 'no_show_cliente'
    | 'alerta_visita'
    | 'cliente_bloqueado'
    | 'cliente_desbloqueado'
  estado_previo: string | null
  estado_nuevo: string | null
  actor: string | null
  motivo: string | null
  payload: Record<string, unknown>
  ocurrido_at: string
}

// Tipo para respuesta de triaje de IA (deshabilitado temporalmente — ver TODO.md)
export interface TriajeResponse {
  posible_falla: string
  nivel_complejidad: 'baja' | 'media' | 'alta'
  requiere_repuestos: boolean
  repuestos_sugeridos: string[]
  tiempo_estimado_horas: number
  costo_estimado_min: number
  costo_estimado_max: number
  recomendaciones: string[]
  urgencia: 'baja' | 'media' | 'alta'
}

// Estado del triaje en el frontend (reservado para reactivación futura)
export interface TriajeState {
  loading: boolean
  data: TriajeResponse | null
  error: string | null
}

// Checklist de completación del servicio
export interface ChecklistServicio {
  diagnostico_realizado: boolean
  pieza_reemplazada: boolean
  pieza_detalle?: string
  prueba_encendido: boolean
  prueba_ciclo_completo: boolean
  limpieza_area: boolean
  explicacion_cliente: boolean
  notas_tecnico?: string
}

// Evidencia de servicio completado
export interface EvidenciaServicio {
  id: string
  solicitud_id: string
  tecnico_id: string
  fotos: string[]                   // URLs en Supabase Storage
  checklist: ChecklistServicio
  firma_url: string | null          // Firma digital del cliente
  gps_lat: number | null
  gps_lng: number | null
  completado_at: string
  confirmacion_token: string        // Token para que el cliente confirme
  confirmado_at?: string
  confirmado?: boolean
  cliente_comentario?: string
  // Oath del técnico antes del diagnóstico
  oath_firma?: string               // base64 PNG firma del técnico
  oath_firmado_at?: string
  // GPS tracking en cada fase
  gps_diagnostico_lat?: number
  gps_diagnostico_lng?: number
  gps_completado_lat?: number
  gps_completado_lng?: number
  gps_post_visita_lat?: number
  gps_post_visita_lng?: number
  gps_post_visita_at?: string
  gps_flagged?: boolean             // true si el técnico sigue en sitio del cliente 30min después
}

// Repuesto pendiente — un registro por SKU requerido
export interface RepuestoPendiente {
  id: string
  solicitud_id: string
  sku: string
  descripcion: string
  costo: number                     // 0 en garantía
  estado: 'pendiente' | 'recibido' | 'cancelado'
  solicitado_at: string
  recibido_at?: string
}

// Ping GPS individual — registro de ubicación en una fase
export interface GpsPing {
  id: string
  solicitud_id: string
  tecnico_id: string
  lat: number
  lng: number
  fase: 'llegada' | 'diagnostico' | 'completado' | 'post_visita'
  capturado_at: string
}

// Registro de notificación WhatsApp enviada a un técnico
export interface NotificacionWhatsApp {
  id: string
  solicitud_id: string
  tecnico_id: string
  token: string
  estado: 'enviado' | 'aceptado' | 'expirado' | 'invalidado' | 'error'
  enviado_at: string
  respondido_at?: string
}
