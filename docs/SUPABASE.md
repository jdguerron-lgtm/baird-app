# Supabase — Baird Service

Doc canónico de la capa de datos: tablas, columnas JSONB, cliente único, migraciones, RLS, storage buckets, patrones de query, tablas append-only, CHECK constraints, auth admin y auditoría. Para el orden y la verificación SQL de las migraciones, ver también `supabase/migrations/README.md`.

## Database Tables

| Table | Purpose | Key Fields |
|-------|---------|------------|
| `solicitudes_servicio` | Main service request | estado, es_garantia, horario_token, cliente_token, horario_confirmado, siguiente_paso, tyc_aceptados_at, tecnico_asignado_id, triaje_resultado (JSONB), cotizacion (JSONB), cancelado_at, cancelado_por, motivo_cancelacion, cancelado_tarde, reagendamientos_count, **diagnosticado_at, cumple_ta** (tracking TA — 20260513), **cumple_encuesta, dias_solucion_efectivos, pago_tecnico_total, margen_baird, recargo_weekend_aplicado** (auditoría tarifa MABE — 20260510), **reprogramacion_token, repuesto_recibido_at** (reprogramación tras repuesto — 20260529), **guia_envio_url, guia_envio_numero, guia_envio_at, guia_envio_por** (guía de envío del supervisor, estado `repuesto_en_camino` — 20260802), **direccion_lat, direccion_lng, direccion_geocodificada_at, direccion_geocoding_aproximada, fecha_visita_at** (geocoding + identidad del slot de agenda — 20260523; ver gotcha `fecha_visita_at` en `docs/GOTCHAS.md`), **llamada_intentos, ultima_llamada_at, requiere_confirmacion_llamada** (2ª línea de voz — 20260602), **receptor_nombre, receptor_telefono, receptor_relacion (CHECK lista cerrada), receptor_token (UNIQUE parcial), receptor_registrado_at, receptor_acepto_at, receptor_tyc_version** (receptor del servicio: persona distinta del titular que recibe al técnico; trigger propio `normalizar_telefono_receptor` reusa `normalizar_telefono_co()` — 20261013), **auxiliares_ids UUID[]** (equipo que visita: ids de `tecnico_auxiliares` que acompañan al técnico en ese servicio; NULL = nunca definido, `{}` = va solo; lo fija `procesarAceptacion` y lo ajusta `PATCH /api/tecnico/equipo-servicio` — 20261013), **tecnico_preferido_id uuid FK tecnicos** (técnico elegido por el cliente en `/solicitar`, validado server-side por `resolverTecnicoPreferido`; la primera oferta de `notificarTecnicos` va solo a él mientras `notificados_at` sea NULL — 20261015), **facturacion_estado (CHECK pendiente/facturada/no_aplica, default pendiente), factura_numero, facturada_at, facturada_por, facturacion_nota** (seguimiento facturado/no facturado por servicio completado; lo escribe solo `POST /api/admin/facturacion-estado` — admin o rol lectura —; índice parcial `idx_solicitudes_facturacion_pendiente`; ver `docs/FACTURACION.md` § 11 — 20261022, ⏳ pendiente de aplicar), **origen JSONB** (atribución del lead: `canal`, `canal_primera`, `primera`/`ultima` con gclid/utm/dominio referrer/landing; lo escribe solo `/api/solicitar`; NULL = sin origen; ver `docs/ARQUITECTURA.md` § Analítica — 20261024, ✅ aplicada en prod 2026-10-24) |
| `notificaciones_whatsapp` | One record per tech notification | token, estado, timestamps |
| `tecnicos` | Technician profiles | portal_token, whatsapp, ciudad_pueblo (ciudad base), especialidades, verificado, **acepta_garantias, especialidad_principal** (20260508), **ciudades_cobertura text[]** (multi-ciudad — 20260609), **tiene_arl boolean NULL** (afiliación a riesgos laborales declarada en /registro; NULL = no informado — 20260824), **cubre_gasodomesticos boolean NULL** + **certificaciones jsonb** (mapa por id, CHECK objeto) + **perfil_actualizado_at** (autoservicio del portal — 20261008, ver `docs/CERTIFICACIONES.md`), **tyc_version / tyc_aceptados_at / datos_version / datos_autorizados_at** (aceptación en /registro) + **contrato_firmado boolean NOT NULL DEFAULT false / contrato_firmado_version / contrato_firmado_at / contrato_registrado_por** (contrato firmado en físico, lo marca el admin; requisito para verificar — 20261009), **contrato_archivo_path / contrato_archivo_subido_at** (ruta de la copia escaneada en el bucket privado `tecnicos-contratos` — 20261009), **visible_para_cliente boolean NOT NULL DEFAULT true** (si aparece en el selector "técnico de preferencia" de `/solicitar`; false = perfil interno que sigue recibiendo ofertas abiertas; toggle en `/admin/tecnicos/[id]` — 20261015) |
| `especialidades_tecnico` | Many-to-many: technicians ↔ skills | tecnico_id, especialidad |
| `evidencias_servicio` | Completion evidence | fotos, checklist, firma, oath_firma, gps_(diagnostico/completado/post_visita)_lat/lng, gps_flagged, **evidencia_no_show** (JSONB — selfie/inmueble/timbrazos/llamadas/wa_intentos/pings/notas, 20260510) |
| `repuestos_pendientes` | Spare parts pending arrival | solicitud_id, sku, descripcion, costo, tiempo_estimado, estado |
| `gps_pings` | All GPS pings from technician browsers | solicitud_id, tecnico_id, lat, lng, fase, capturado_at |
| `solicitud_eventos` (NEW 2026-05-06) | Append-only audit log. Desde 2026-06-12 registra **toda** transición de estado (tipo `cambio_estado`, actor inferido cliente/tecnico/admin/sistema — lo inserta `notificarCambioEstado`; migración `20260612_evento_cambio_estado.sql`), además de cancelaciones, reagendamientos, cambios manuales (`cambio_estado_admin`) y notas internas del admin (`nota_admin` con `payload.origen='nota_manual'` vía `/api/admin/notas`). UI: secciones "Notas del administrador" e "Historial de estados" en `/admin/solicitudes/[id]` | solicitud_id, tipo, estado_previo, estado_nuevo, actor, motivo, payload (JSONB), ocurrido_at |
| `cliente_historial` (NEW 2026-05-10) | Tracking de comportamiento del cliente (no-shows, cancelaciones tardías, servicios completados). Lookup por documento (preferido) o teléfono | documento, telefono, no_shows_count, cancelaciones_tarde_count, servicios_completados_count, bloqueado, bloqueado_motivo, requiere_confirmacion_llamada, ultimo_evento_at. RLS service_role-only. |
| `connection_errors` (NEW observability) | Telemetría de errores de red enviada por el browser vía `/api/log-error`. Backend del panel `/admin/errores` | url, error_type, error_message, attempt_number, network_effective_type, network_downlink, network_rtt, online, actor, ip, user_agent, created_at |
| `supervisores` (NEW 2026-05-29) | Destinatarios internos de notificaciones WhatsApp en cada cambio de estado. CRUD admin en `/admin/supervisores` | nombre, whatsapp (normalizado por trigger), activo, ambito (todos/garantia/particular), marca (NULL=todas), estados (text[], NULL/[]=todos los cambios), created_at, updated_at |
| `llamadas` (NEW 2026-06-02) | Segunda línea de voz IA (Dapta) — un intento de llamada por fila. Idempotencia del webhook por `dapta_call_id` (índice UNIQUE parcial). Ver `docs/DAPTA.md` | solicitud_id, proposito, proveedor, dapta_call_id, estado_llamada, intento, resultado (JSONB), transcript, created_at, finished_at |
| `tecnico_auxiliares` (NEW 2026-10-13) | Auxiliares que acompañan al técnico (equipo que visita). Los registra el técnico en `/tecnico/{token}/equipo`; Baird los **verifica** en `/admin/tecnicos/[id]`. Al cliente solo se le muestra `activo` + `verificado` (nombre, foto, documento enmascarado). Máx 3 activos por técnico. RLS on, sin policies (solo service_role: `/api/tecnico/equipo`, `/api/admin/auxiliares`, `equipo.service`) | tecnico_id, nombre_completo, tipo_documento (CHECK), numero_documento, foto_perfil_url NOT NULL, whatsapp, estado_verificacion (CHECK pendiente/verificado/rechazado), fecha_verificacion, verificado_por, nota_verificacion, acompana_por_defecto, activo (baja lógica), autorizacion_datos_at NOT NULL, autorizacion_version |
| `agenda_tecnico_bloqueos` (NEW 2026-10-11) | Compromisos del técnico FUERA de Baird por día + franja (los registra desde `/tecnico/{token}/agenda`). Cuentan contra `MAX_SERVICIOS_TECNICO_POR_FRANJA` (5 desde 2026-10-12) en `tecnicoOcupadoEnSlot`; `bloquea_franja` cierra la franja. RLS on, sin policies anon (solo service_role vía `/api/tecnico/agenda`) | tecnico_id, fecha (DATE), franja (CHECK 4 valores), titulo, nota, bloquea_franja |
| `codigos_descuento` (NEW 2026-10-19) | Códigos promocionales que el cliente particular escribe en `/solicitar`; admin en `/admin/descuentos`. La solicitud guarda un snapshot (`codigo_descuento_id`, `descuento_codigo`, `descuento_tipo`, `descuento_valor`) que se aplica solo en el saldo final. Usos = count en `solicitudes_servicio` (no canceladas) | codigo (UNIQUE, `^[A-Z0-9_-]{3,30}$`), tipo (`porcentaje`\|`valor`), valor, activo, vigente_desde/hasta, max_usos |
| `supervisor_resumenes` (NEW 2026-10-20) | Bitácora del **resumen diario de movimientos** que `GET /api/cron/resumen-movimientos` manda a cada supervisor a las 5 pm CO: una fila por (supervisor, corte) con el canal usado y el texto. Da idempotencia entre reintentos del cron (no reenvía si ya hay fila `texto`\|`plantilla` para ese corte). Migración `20261020_supervisor_resumenes.sql` | supervisor_id (FK CASCADE), corte_at, desde_at, movimientos, servicios, canal (`texto`\|`plantilla`\|`filtrado`\|`error`\|`dry`), partes, error, texto, enviado_at |
| `wa_conversaciones` (NEW 2026-11-24, ⏳ migración sin aplicar) | Agente de WhatsApp: una conversación abierta por teléfono que escribe a la línea de la API. La fase 0 (respuesta fija) solo escribe `telefono`, `tipo_contacto`, `estado`, `modo`, `anuncio` y los dos `ultimo_*_at`; el resto son columnas de la fase 1. `ultimo_saliente_at` hace de candado para que la respuesta fija salga una sola vez (UPDATE condicionado al valor previo). Solo `conversacion.repo.ts`. Ver `docs/mejoras-futuras/agente-whatsapp/README.md` | telefono (dígitos con país), tipo_contacto (CHECK 5 valores), estado (CHECK, default `abierta`), modo (CHECK fijo/agente/persona), datos (JSONB), **anuncio (JSONB: bloque `referral` de Meta + `recibido_at` + `wamid`)**, token (uuid único), solicitud_id (FK SET NULL), motivo_escalamiento, escalada_at, turno_en_curso_at, turnos_agente, tokens_entrada, tokens_salida, ultimo_entrante_at, ultimo_saliente_at. **Único parcial `(telefono) WHERE estado <> 'cerrada'`** |
| `wa_mensajes` (NEW 2026-11-24, ⏳ migración sin aplicar) | Agente de WhatsApp: cada mensaje entrante o saliente de una conversación. El índice único en `wamid` es lo que evita procesar dos veces el mismo mensaje cuando Meta reintenta el webhook (el segundo INSERT responde `23505`). Los salientes de la fase 0 quedan con `wamid` NULL (`enviarMensajeTexto` no lo devuelve). Guarda texto de chats: hay retención de 180 días planeada para la fase 1 | conversacion_id (FK CASCADE), **wamid (UNIQUE, nullable)**, direccion (CHECK entrante/saliente), autor (CHECK cliente/agente/sistema/persona), tipo (el `type` de Meta), texto, detalle (JSONB: qué decidió el agente), procesado_at, created_at |

### Important JSONB Columns on solicitudes_servicio

**`triaje_resultado`** — Diagnóstico del técnico. Forma según flujo:
- Warranty (v2 2026-05-07): `{ diagnostico_tecnico, complejidad, codigo_complejidad, tarifa_mano_obra, bono_incentivo, total_servicio, productos_necesarios[], productos_recomendados[], codigo_falla, ... }`
- Non-warranty (v2 2026-05-07): `{ diagnostico_tecnico, complejidad, productos_necesarios[], productos_recomendados[], evidencias_diagnostico }`
- Legacy (pre-2026-05-07): `{ ..., requiere_repuestos, repuestos_detalle }` — el código maneja ambas formas con fallback.
- Cada item de `productos_necesarios[]` admite `imagen_url?` (2026-05-29): foto opcional del repuesto subida por el técnico al bucket público `evidencias-servicio`. El sanitizador de `/api/diagnostico` solo acepta URLs de ese bucket.

**`cotizacion`** (non-warranty only, v2 2026-05-07):
```
{
  diagnostico_tecnico,
  productos_necesarios: [{ sku, descripcion, cantidad, precio_unitario?, subtotal?, imagen_url? }],
  productos_recomendados: [{ nombre, descripcion }],
  pendiente_precio: boolean,           // true hasta que admin completa
  pricing_set_at?, pricing_set_by?,
  tiempo_entrega?,                     // admin lo fija
  mano_obra, repuestos, total,         // 0 hasta que admin completa
  repuestos_detalle?,                  // legacy back-compat
  evidencias_diagnostico, cotizado_at, aprobado_at?, rechazado_at?, comentario_rechazo?,
  token                                // para /cotizacion/{token}
}
```

## Supabase Architecture

### Dos clientes: anon (browser) y service_role (server)
Desde RLS Fase 1 (2026-07-11, `docs/PLAN-RLS.md`) hay **dos clientes** y no se mezclan:

| Dónde | Import | Key | RLS |
|---|---|---|---|
| Páginas `'use client'` (admin UI, portales con token, `/registro`, `/solicitar`) | `import { supabase } from '@/lib/supabase'` | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Aplica — las policies gobiernan lo que el browser puede leer/escribir |
| API routes, services, crons, webhooks, `lib/auth/supervisor.ts` | `import { supabaseAdmin as supabase } from '@/lib/supabase-admin'` | `SUPABASE_SERVICE_ROLE_KEY` (sin `NEXT_PUBLIC`) | **Bypass** (`rolbypassrls=true`) — la autorización la hacen `verificarAdmin`, tokens UUID y los guards de cada route |

`supabase-admin.ts` lanza si se importa en el browser o si falta la key. Única excepción server con anon: `src/lib/auth/admin.ts` (`auth.getUser` para validar el JWT del admin). Nunca crees clientes nuevos con `createClient()` fuera de esos dos archivos.

### Migraciones — orden y aplicación
Todas las migraciones viven en `supabase/migrations/`. **No usamos el Supabase CLI**; se aplican manualmente en el SQL Editor del dashboard. Son idempotentes (`IF NOT EXISTS`, `DROP IF EXISTS` antes de `CREATE`).

| Migración | Lo que cambia |
|---|---|
| `add_solicitud_fields.sql` | Tabla `solicitudes_servicio` base |
| `add_whatsapp_fields.sql` | Tabla `notificaciones_whatsapp` |
| `add_verification_fields*.sql` | Verificación de técnicos |
| `fix_especialidades_table.sql` | Many-to-many `especialidades_tecnico` |
| `20260327_portal_evidencias.sql` | Bucket evidencias + portal_token |
| `20260427_customer_first_scheduling.sql` | Customer-first flow + `repuestos_pendientes` + `gps_pings` |
| `20260428_verificacion_paso.sql` | Verificación de siguiente paso post-diagnóstico |
| `20260506_cliente_self_service.sql` | `cliente_token` + cancelar/reagendar + `solicitud_eventos` |
| `20260507_admin_pricing_gate.sql` | Estado `pendiente_pricing` + `repuestos_pendientes.tiempo_estimado` nullable |
| `20260508_fix_cotizacion_column.sql` | **HOTFIX** — agrega columna `cotizacion JSONB` que estaba referenciada en código pero nunca creada |
| `20260508_fix_tecnicos_columns.sql` | **HOTFIX** — agrega `acepta_garantias` + `especialidad_principal` en `tecnicos` (mismo bug histórico que el de `cotizacion`) |
| `20260516_perf_fk_index_rls.sql` | Performance: índice FK `idx_solicitudes_tecnico_asignado`; wrap `auth.role()` en `(SELECT auth.role())` para evitar re-evaluación por fila; re-scope `service_role_all_*` a role `{service_role}` (elimina multiple permissive con `anon_*`); drop duplicada `"Allow public update evidencias"` |
| `20260513_normalizar_telefonos.sql` | Trigger `normalizar_telefono_co()` en `tecnicos.whatsapp` + `solicitudes_servicio.cliente_telefono` (dígitos puros, prefijo 57) + backfill |
| `20260516_connection_errors.sql` | Tabla `connection_errors` (telemetría de errores de red del cliente — backend de `/admin/errores`) |
| `20260521_storage_policies_public_role.sql` | Policies de Storage de `{anon}` → `public` (fix de subida de evidencia con sesión admin activa). Se aplica vía Dashboard, no SQL |
| `20260523_geocoding_y_fecha_visita.sql` | Columnas geocoding (`direccion_lat/lng`, `direccion_geocodificada_at`, `direccion_geocoding_aproximada`) + `fecha_visita_at` en `solicitudes_servicio` (+2 índices). Alimenta `/admin/mapa` y el cupo por franja |
| `20260529_supervisores_y_repuesto_recibido.sql` | Tabla `supervisores` (+ RLS anon CRUD + trigger normalización teléfono); estado `repuesto_recibido` en el CHECK (22 estados); columnas `reprogramacion_token` + `repuesto_recibido_at` en `solicitudes_servicio` (+ índices). Aplicada — feature en producción |
| `20260802_repuesto_en_camino_guia.sql` | Estado `repuesto_en_camino` (CHECK 18→19), columnas `guia_envio_*` en `solicitudes_servicio` y `cantidad` en `repuestos_pendientes`. Aplicada vía MCP 2026-08-02 |
| `20260602_dapta_llamadas.sql` | Tabla `llamadas` + columnas Dapta en `solicitudes_servicio` (`llamada_intentos`, `ultima_llamada_at`, `requiere_confirmacion_llamada`) |
| `20260609_tecnicos_ciudades_cobertura.sql` | Columna `ciudades_cobertura text[]` en `tecnicos` (multi-ciudad por técnico) + backfill desde `ciudad_pueblo`. El matching de `notificarTecnicos` compara la solicitud contra todas las ciudades de cobertura. Aplicada vía MCP (2026-06-12) |
| `20260612_evento_cambio_estado.sql` | Tipo `cambio_estado` en el CHECK de `solicitud_eventos.tipo` + fix de constraint duplicado (historial de estados) |
| `20260624_storage_quitar_listing_publico.sql` | Cierra el listing público de los 3 buckets de Storage (los objetos siguen accesibles por URL directa) |
| `20261008_tecnicos_gasodomesticos_certificaciones.sql` | `cubre_gasodomesticos BOOLEAN` (NULL = no informado), `certificaciones JSONB` (mapa `{id: {estado, entidad, numero, vence, nota, actualizado_*}}`, CHECK `jsonb_typeof='object'`) y `perfil_actualizado_at` en `tecnicos`. Catálogo en `src/lib/constants/certificaciones.ts`; doc `docs/CERTIFICACIONES.md`. Aplicada vía MCP (2026-10-08) |
| `20261009_tecnicos_aceptacion_legal.sql` | Aceptación legal del técnico: `tyc_version`, `tyc_aceptados_at`, `datos_version`, `datos_autorizados_at` (escritos por `/registro`) y `contrato_firmado` (NOT NULL DEFAULT false), `contrato_firmado_version`, `contrato_firmado_at`, `contrato_registrado_por` (marca manual del admin al recibir el contrato firmado en físico; gate para verificar). Versiones en `src/lib/constants/legal.ts`. Aplicada vía MCP (2026-10-09) |
| `20261009_tecnicos_contrato_archivo.sql` | `contrato_archivo_path` + `contrato_archivo_subido_at` en `tecnicos`; bucket PRIVADO `tecnicos-contratos` (PDF/JPG/PNG ≤ 10 MB) con policies SELECT/INSERT/UPDATE/DELETE solo `authenticated`. Lectura por signed URL (1 h). Aplicada vía MCP (2026-10-09) |
| `20261013_receptor_servicio.sql` | Receptor del servicio: 7 columnas `receptor_*` nullable en `solicitudes_servicio` + CHECK de `receptor_relacion` + trigger `normalizar_telefono_receptor` + índice único parcial por `receptor_token`. Aditiva; con receptor NULL nada cambia. ✅ Aplicada en prod 2026-10-14. (Las lecturas del front son best-effort, pero `POST /api/tecnico/receptor` falla sin las columnas) |
| `20261015_tecnico_preferido.sql` | Técnico de preferencia del cliente: `tecnicos.visible_para_cliente` (default true; Henry Mosquera y Juan David Guerrón en false) + `solicitudes_servicio.tecnico_preferido_id` (FK, índice parcial). Aditiva; sin aplicar el selector no aparece y el insert no la toca. ✅ Aplicada en prod 2026-10-15 |
| `20261019_codigos_descuento.sql` | Códigos de descuento: tabla `codigos_descuento` (RLS on, sin policies) + 4 columnas snapshot en `solicitudes_servicio` (`codigo_descuento_id` FK SET NULL, `descuento_codigo`, `descuento_tipo` CHECK, `descuento_valor`) + índice parcial. Aditiva. ⚠️ Aplicar ANTES de desplegar: `pagos.service.ts` selecciona `descuento_*` por nombre (sin la columna, `/pago/*` y la conciliación fallan al cargar la solicitud). ✅ Aplicada en prod 2026-10-20 |
| `20261024_solicitudes_origen.sql` | Origen del lead: `solicitudes_servicio.origen jsonb` (canal + primer/último toque). Aditiva e idempotente, con `NOTIFY pgrst`. Sin aplicar, `/api/solicitar` reintenta el insert sin la columna (no se pierde el lead, solo la atribución). ✅ Aplicada en prod 2026-10-24 |
| `20261022_facturacion_estado.sql` | Seguimiento de facturación: 5 columnas en `solicitudes_servicio` (`facturacion_estado` CHECK + default `pendiente`, `factura_numero`, `facturada_at`, `facturada_por`, `facturacion_nota`) + índice parcial `(estado, facturacion_estado) WHERE completada AND pendiente`. Aditiva. ⚠️ Aplicar ANTES de desplegar: la lista y la ficha de `/admin/solicitudes` seleccionan `facturacion_estado` por nombre. ⏳ **Pendiente de aplicar en prod** |
| `20261013_tecnico_auxiliares.sql` | Equipo que visita: tabla `tecnico_auxiliares` (RLS on sin policies, FK CASCADE a `tecnicos`, único parcial `(tecnico_id, numero_documento) WHERE activo`) + `solicitudes_servicio.auxiliares_ids UUID[]`. Aditiva; sin aplicar todo degrada a "sin equipo". ✅ Aplicada en prod 2026-10-14 |
| `20261011_agenda_tecnico_bloqueos.sql` | Tabla `agenda_tecnico_bloqueos` (compromisos externos del técnico por día + franja; FK a `tecnicos` ON DELETE CASCADE; CHECK de franja y longitudes; índice `(tecnico_id, fecha)`). RLS habilitado SIN policies (solo service_role). Ya está en la BD (2026-10-11) |
| `20261124_agente_wa_conversaciones.sql` | Agente de WhatsApp fase 0: tablas `wa_conversaciones` + `wa_mensajes`, único en `wa_mensajes.wamid`, único parcial de una conversación abierta por teléfono, RLS on sin policies (solo service_role). No toca tablas existentes. Con `AGENTE_WA_ENABLED` apagado el código no las usa; aplicar ANTES de encender el interruptor. ⏳ **Sin aplicar** (ni prod ni staging) |

Detalle paso a paso de aplicación + verificación SQL en `supabase/migrations/README.md`.

### RLS por tabla (estado tras Fase 4.1 — aplicada en prod 2026-07-11, `20260711_rls_fase4_1_cierre_tablas_server.sql`; actualizado 2026-10-07)

El server escribe con service_role (bypass), así que "acceso anon" = lo que puede hacer el **browser** con el anon key del bundle.

| Tabla | RLS | Acceso anon (browser) | Notas |
|---|---|---|---|
| `solicitudes_servicio` | ❌ | full (sin RLS) | **La tabla principal sigue sin RLS.** Toda la seguridad depende de tokens UUID en URLs. OJO: tiene policies `anon_*`/`service_role_*` definidas pero **inertes** (una POLICY no aplica con RLS off). Fase 4.2 |
| `especialidades_tecnico` | ❌ | full | Datos no sensibles. Fase 4.2 |
| `tecnicos` | ✅ | full CRUD (`USING(true)`) | **Pendiente Fase 2**: `/registro` y `/admin/tecnicos/[id]` escriben client-side. `portal_token` es el secret real |
| `evidencias_servicio` | ✅ | abierto (`USING(true)`) | **Pendiente Fase 3**: `completar/[id]` inserta client-side |
| `notificaciones_whatsapp` | ✅ | solo `SELECT` | Writes anon cerrados en 4.1; SELECT se conserva porque `/aceptar` lee client-side (Fase 3) |
| `repuestos_pendientes` | ✅ | solo `SELECT` | Writes anon cerrados en 4.1; SELECT lo usan `/verificar-paso` y `/admin/repuestos` (Fase 3) |
| `gps_pings` | ✅ | ninguno | INSERT anon cerrado en 4.1; escribe `/api/gps-ping` (service_role) |
| `solicitud_eventos` | ✅ | ninguno (SELECT solo `authenticated`) | Audit append-only ya no falsificable desde el browser; lo lee el timeline de `/admin` con sesión |
| `connection_errors` (20260516) | ✅ | ninguno (SELECT solo `authenticated`) | Inserta `/api/log-error` (service_role); lee `/admin/errores` |
| `cliente_historial` (20260510) | ✅ | ninguno | service_role only. ⚠️ Ningún código la lee ni escribe hoy (spec PROTOCOLO-VISITA sin implementar) |
| `supervisores` (20260529) | ✅ | ninguno | Cerrada en 4.1 (antes anon podía leer `portal_token` y hacer CRUD). Portal va por `/api/supervisor/*` |
| `llamadas` (20260602) | ✅ | ninguno | Cerrada en 4.1. Solo `dapta.service` / webhook / `/api/admin/llamadas` |
| `pagos` (20260818) | ✅ | ninguno | Nace cerrada: solo service_role (`pagos.service.ts`, webhook Wompi) |
| `tecnico_auxiliares` (20261013) | ✅ | ninguno | Nace cerrada: solo service_role (`/api/tecnico/equipo` auth por `portal_token`, `/api/admin/auxiliares` auth admin, `equipo.service` desde RSC y `procesarAceptacion`). La foto va al bucket público `tecnicos-fotos/{tecnicoId}/auxiliares/` con la policy de insert anon de `/registro` |
| `agenda_tecnico_bloqueos` (20261011) | ✅ | ninguno | Nace cerrada: solo service_role (`/api/tecnico/agenda` auth por `portal_token`, `agenda.service → ocupacionTecnicoEnSlot`) |
| `codigos_descuento` (20261019) | ✅ | ninguno | Nace cerrada: solo service_role (`descuentos.service.ts` desde `/api/descuentos/validar`, `/api/solicitar` y `/api/admin/descuentos`) |
| `supervisor_resumenes` (20261020, aplicada 2026-10-21) | ✅ | ninguno | Nace cerrada: solo service_role (`/api/cron/resumen-movimientos`). Si la tabla falta, el cron loguea y envía igual (pierde la idempotencia) |
| `wa_conversaciones` / `wa_mensajes` (20261124, ⏳ sin aplicar) | ✅ | ninguno | Nacen cerradas: RLS on sin policies, ni anon ni authenticated. Solo service_role desde `src/lib/services/agente-wa/conversacion.repo.ts` (lo llama el webhook de Meta). Guardan texto de chats y teléfonos: no abrirlas al browser; una bandeja en el panel (fase 2) debe ir por API route con `verificarAdmin` |

Verificación post-4.1 (PLAN-RLS § 3bis): anon simulado ve 0 filas en las tablas cerradas y recibe `42501` al escribir. **Lo que falta** (Fases 2–4.2): mover a API routes server-side los writes client-side de `tecnicos` y `evidencias_servicio`, luego cerrar sus policies y habilitar RLS en `solicitudes_servicio` + `especialidades_tecnico`. Ver `docs/PLAN-RLS.md` y `docs/SEGURIDAD.md`.

### Storage buckets

| Bucket | Contenido | Acceso |
|---|---|---|
| `evidencias-servicio` | Fotos del diagnóstico y completación | **Público** (`getPublicUrl`) |
| `tecnicos-fotos` | Foto de perfil del técnico | **Público** |
| `tecnicos-documentos` | Documento de identidad del técnico (PII) | **Público** ⚠️ |
| `tecnicos-contratos` | Contrato de prestación de servicios firmado en físico y escaneado (PDF/JPG/PNG ≤ 10 MB) | **Privado** — solo `authenticated` (admin); se lee con `createSignedUrl` 1 h desde `/admin/tecnicos/[id]` (20261009). Es el patrón a seguir para migrar `tecnicos-documentos` |

⚠️ **Riesgo conocido:** `tecnicos-documentos` es público — cualquiera con la URL puede descargar la cédula. **Pendiente migrar a signed URLs** (TTL 1h) usando `createSignedUrl()` en `src/lib/uploadHelpers.ts`. Mismo aplica con menor severidad a las otras dos. **Mitigación parcial aplicada** (`20260624_storage_quitar_listing_publico.sql`): el listing/enumeración de los 3 buckets quedó cerrado — ya no se puede listar el contenido, pero un objeto sigue accesible por su URL exacta.

Path pattern (todos):
- evidencias: `{solicitud_id}/{timestamp}_{index}.{ext}` o `{solicitud_id}/diagnostico_{timestamp}_{i}.{ext}`
- fotos/documentos técnicos: `{tecnico_id}/...`
- contratos: `{tecnico_id}/contrato_{version}_{timestamp}.{pdf|jpg|png}` (`rutaArchivoContrato` en `src/lib/utils/contrato-archivo.ts`)

### Patrones de query

#### Atomic update (anti race-condition) — **patrón modelo**
Cuando dos requests pueden mutar la misma fila, usa un `WHERE` adicional que actúe como guard. Ejemplo en `procesarAceptacion` (`src/lib/services/whatsapp.service.ts`):

```ts
// Solo el primer técnico que llega gana la asignación.
const { data: updated, error } = await supabase
  .from('solicitudes_servicio')
  .update({ tecnico_asignado_id: tecId, estado: 'asignada' })
  .eq('id', solicitudId)
  .is('tecnico_asignado_id', null)   // ← guard: solo si nadie ganó aún
  .select('*')
  .single()

if (error || !updated) {
  // alguien más ya ganó la carrera; tratar como "ya tomado"
}
```

Aplica también a transiciones de estado donde el actor anterior podría disparar dos veces. Patrón seguro:
```ts
.eq('estado', 'cotizacion_enviada')   // guard: solo si todavía está en este estado
```

**Lugares donde se necesita revisar este patrón** (audit 2026-05-07):
- `src/app/api/aprobar-cotizacion/route.ts:57-80` — hace dos UPDATEs separados sin guard, race posible.
- `src/app/api/confirmar-horario/route.ts:54` — agregar `.is('horario_confirmado_at', null)` al UPDATE.
- `src/app/api/cron/horario-recordatorio/route.ts:56,65` — UPDATE sin guard.

#### Filtros JSONB — **antipatrón a evitar**
**No** cargues toda la tabla y filtres en JS por un campo dentro de un JSONB. Hoy ocurren dos casos con `cotizacion->>'token'`:

```ts
// ❌ ANTIPATTERN — escala mal:
const { data: solicitudes } = await supabase
  .from('solicitudes_servicio')
  .select('*')
  .eq('estado', 'cotizacion_enviada')
const sol = solicitudes?.find(s => (s.cotizacion as { token?: string })?.token === token)
```

Lugares afectados (2026-05-07):
- `src/app/api/aprobar-cotizacion/route.ts:21-38`
- `src/app/cotizacion/[token]/page.tsx:58-67`

Fix preferido: **columna generada + índice único**:
```sql
ALTER TABLE solicitudes_servicio
  ADD COLUMN cotizacion_token uuid GENERATED ALWAYS AS ((cotizacion->>'token')::uuid) STORED;
CREATE UNIQUE INDEX idx_cotizacion_token ON solicitudes_servicio(cotizacion_token)
  WHERE cotizacion_token IS NOT NULL;
```
Luego: `.eq('cotizacion_token', token)`.

#### Tokens en columnas dedicadas
Usa columnas UUID dedicadas (con índice) para todo lo que se busque por token. Hoy: `horario_token`, `cliente_token`, `verificacion_paso_token`, `receptor_token` (2026-10-13), `portal_token` (en `tecnicos`), `confirmacion_token` (en `evidencias_servicio`). Todos tienen índices o son `UNIQUE`.

### Tablas append-only — crecimiento y limpieza

Tres tablas crecen indefinidamente sin política de borrado:

| Tabla | Volumen estimado/solicitud | Proyección 5 años (5k sol/año) |
|---|---|---|
| `gps_pings` | 4–20 rows | ~100k–500k rows |
| `notificaciones_whatsapp` | 1–20 rows | ~25k–500k rows |
| `solicitud_eventos` | 5–20 rows | ~125k–500k rows |

A escala actual no es problema. Para producción de largo plazo, agregar un cron de limpieza:
```sql
DELETE FROM gps_pings WHERE capturado_at < NOW() - INTERVAL '2 years';
DELETE FROM notificaciones_whatsapp
  WHERE enviado_at < NOW() - INTERVAL '6 months'
  AND estado IN ('expirado', 'invalidado', 'error');
```

### CHECK constraints
Cada migración que agrega un nuevo `estado` reemplaza el constraint completo (`DROP CONSTRAINT IF EXISTS ... ADD CONSTRAINT`). El vigente está en `20260802_repuesto_en_camino_guia.sql` (**19 estados**, 1:1 con `ESTADOS_VALIDOS` en `src/lib/constants/estados.ts` y con el union `EstadoSolicitud` en `src/types/solicitud.ts`). Si agregas un nuevo estado **debes**:
1. Sumarlo al union type en `solicitud.ts`.
2. Crear nueva migración con el constraint completo (no `ADD ... IN (...)` parcial).
3. Agregar label/color en `src/lib/constants/estados.ts`.
4. Aplicar en Supabase **antes** del deploy.

Otros constraints relevantes: `siguiente_paso`, `verificacion_paso_decision`, `cancelado_por`, `repuestos_pendientes.estado`, `gps_pings.fase`, `solicitud_eventos.tipo`. Todos en sus respectivas migraciones.

### Auth admin

> 🔒 **Doc canónico**: `docs/SEGURIDAD.md` — mapa de auth por endpoint, modelo de tokens, backlog (RLS, rate limit, MFA).

**Frontend** — `src/app/admin/layout.tsx` llama `supabase.auth.getSession()`; sin sesión redirect a `/admin/login`. Login usa `supabase.auth.signInWithPassword`. Las cuentas admin se crean manualmente desde el dashboard de Supabase (no hay self-signup).

**API routes admin** — todas validan `Authorization: Bearer ${session.access_token}` con el helper compartido `verificarAdmin()` de `src/lib/auth/admin.ts`. Llamadas UI obtienen el token con `supabase.auth.getSession()` y lo envían en el header.

La tabla completa de endpoints protegidos (export, editar/cambiar-estado, notas, supervisores, reagendar-solicitud, actualizar-valor, pedir-repuesto-supervisores, carga-masiva, whatsapp/notify, cotizacion-precios, repuesto-recibido, ...) vive en `docs/SEGURIDAD.md` § 2 — no duplicarla acá.

**Patrón nuevo** (cualquier endpoint admin futuro):
```ts
import { verificarAdmin } from '@/lib/auth/admin'

export async function POST(req: NextRequest) {
  const isAdmin = await verificarAdmin(req)
  if (!isAdmin) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  // ...
}
```

**Gotcha histórico** (2026-05-12): `/api/cotizacion-precios` y `/api/repuesto-recibido` se crearon sin auth check (asumiendo "solo el admin tiene la URL"). Cualquiera con la URL podía fijar precios y disparar cotizaciones, o transicionar estados marcando repuestos. Fix en este commit. **Cuando agregues un endpoint nuevo bajo `/api/admin/` o que muta estado admin, agrega `verificarAdmin` ANTES de cualquier parse de body.**

### Auditoría / observabilidad
Todo cambio relevante (cancelación, reagendamiento, cambio manual de admin) escribe a `solicitud_eventos` (append-only). Pattern:
```ts
await supabase.from('solicitud_eventos').insert({
  solicitud_id, tipo, estado_previo, estado_nuevo,
  actor: 'cliente' | 'tecnico' | 'admin' | 'sistema',
  motivo, payload: { ... }
})
```
Implementación en `logEvento()` de `src/lib/services/whatsapp.service.ts`. Los inserts NUNCA bloquean el flujo principal — siempre dentro de try/catch.
