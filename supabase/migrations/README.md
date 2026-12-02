# Supabase migrations — Baird Service

Migraciones del proyecto. **Aplican manualmente** en el SQL editor del dashboard de Supabase (no usamos el CLI). Todas son idempotentes (`IF NOT EXISTS`, `DROP ... IF EXISTS` antes de `CREATE`).

> 🧭 **Ver también**:
> - `docs/INDEX.md` — hub de navegación. Tabla "¿qué doc abro para...?".
> - `CLAUDE.md` § "Supabase Architecture" — RLS, storage, atomic update pattern.
> - `docs/FLOWS.md` § "Verificación detallada del flujo" — qué cambia en estado en cada paso.

## Orden de aplicación (alfanumérico)

> ✅ **VERIFICADO 2026-07-05 CONTRA LA BD DE PRODUCCIÓN** (queries a
> `information_schema`/`pg_catalog` vía MCP): **TODAS las migraciones del repo
> están aplicadas.** Evidencia por artefacto: columnas de `20260506/07/08/10/13/23/29/0602/0609`
> presentes (3/3, 5/5, 2/2, 8/8), `completado_at` sin DEFAULT, 0 filas sin
> `horario_token` (backfill OK), función `normalizar_telefono_co` + 3 triggers,
> CHECK de `estado` con los **19 estados vigentes** (desde `20260802`; incl. `repuesto_recibido`, `repuesto_en_camino`,
> `no_show_cliente`, `pendiente_pricing`), `tiempo_estimado` nullable, tablas
> `llamadas`/`connection_errors`/`supervisores`/`cliente_historial` existentes,
> policies de Storage con role `public` (`20260521`) y sin policy de listing
> (`20260624`). Los estados "PENDIENTE" que queden en la tabla de abajo son
> **históricos** — no re-correr nada sin necesidad (todas son idempotentes igual).

| Archivo | Estado | Qué hace |
|---|---|---|
| `add_solicitud_fields.sql` | base | Tabla principal `solicitudes_servicio` |
| `add_whatsapp_fields.sql` | base | Tabla `notificaciones_whatsapp` |
| `add_verification_fields.sql` / `_safe.sql` | base | Campos de verificación de técnicos |
| `fix_especialidades_table.sql` | base | Tabla `especialidades_tecnico` |
| `20260327_portal_evidencias.sql` | aplicada | Bucket evidencias + portal_token |
| `20260427_customer_first_scheduling.sql` | aplicada | Customer-first flow + repuestos_pendientes + gps_pings |
| `20260428_verificacion_paso.sql` | aplicada | verificación de paso post-diagnóstico |
| `20260506_cliente_self_service.sql` | aplicada ✓ (verificado 2026-07-05 vs BD) | cliente_token + cancelar/reagendar + solicitud_eventos |
| `20260507_admin_pricing_gate.sql` | aplicada ✓ (verificado 2026-07-05 vs BD) | estado `pendiente_pricing` + repuestos_pendientes.tiempo_estimado nullable |
| **`20260508_fix_cotizacion_column.sql`** | **APLICADA** (verificado 2026-07-01 vía REST probe: `SELECT id,cotizacion` → HTTP 200 con datos) | Agrega columna faltante `cotizacion JSONB` en solicitudes_servicio (rompía POST /api/diagnostico no-garantía) |
| `20260508_fix_tecnicos_columns.sql` | aplicada ✓ (verificado 2026-07-05 vs BD) | Agrega `acepta_garantias` + `especialidad_principal` en tecnicos (rompía registro de técnicos). Incluye backfill desde especialidades_tecnico |
| `20260508_fix_completado_at_default.sql` | aplicada ✓ (verificado 2026-07-05: sin DEFAULT) | Drop DEFAULT NOW() de evidencias_servicio.completado_at + backfill rows mal seteadas (rompía botón "Completar servicio" tras diagnóstico) |
| `20260510_no_show_protocolo.sql` | aplicada ✓ (verificado 2026-07-05 vs BD) | Estado terminal `no_show_cliente`, columna `evidencia_no_show` JSONB, columnas auditoría de tarifa MABE (cumple_ta, cumple_encuesta, dias_solucion_efectivos, pago_tecnico_total, margen_baird, recargo_weekend_aplicado), tabla nueva `cliente_historial`, tipos extra en `solicitud_eventos`. Ver `docs/PROTOCOLO-VISITA.md` y `docs/TARIFAS.md` |
| `20260513_normalizar_telefonos.sql` | aplicada ✓ (verificado 2026-07-05: función + 3 triggers) | Función `normalizar_telefono_co()` + triggers BEFORE INSERT/UPDATE en `tecnicos.whatsapp` y `solicitudes_servicio.cliente_telefono`. Backfill: normaliza datos existentes a dígitos puros con prefijo 57 (strip `+`, espacios, guiones, pipe). Resuelve "técnico no recibe WhatsApp porque `whatsapp` quedó con +57" |
| `20260513_tracking_ta.sql` | aplicada ✓ (verificado 2026-07-05 vs BD) | Columnas `diagnosticado_at timestamptz` + `cumple_ta boolean` en `solicitudes_servicio`, con índices. Backfill desde `triaje_resultado` JSONB. Habilita tracking del SLA 24h y filtros admin por TA |
| `20260508_backfill_horario_token.sql` | aplicada ✓ (verificado 2026-07-05: 0 filas sin token) | Backfill de UUID a filas de `solicitudes_servicio` sin `horario_token`. Idempotente (solo toca filas NULL) |
| `20260516_connection_errors.sql` | aplicada | Tabla nueva `connection_errors` (log de errores de conexión del cliente: url, error_type, network_*, actor, ip) con RLS + 2 policies + 4 índices. Backend del panel `/admin/errores` |
| `20260523_geocoding_y_fecha_visita.sql` | aplicada (2026-05-23) | Mapa admin: columnas `direccion_lat`, `direccion_lng`, `direccion_geocodificada_at`, `direccion_geocoding_aproximada` (flag fallback centro ciudad) y `fecha_visita_at` (parsed de `horario_confirmado`; identidad del slot de agenda — ver `docs/GOTCHAS.md`) en `solicitudes_servicio` + 2 índices. Alimenta `/admin/mapa` y el cupo por franja |
| `20260624_storage_quitar_listing_publico.sql` | aplicada (2026-06-24) | Hardening de auditoría de seguridad: cierra el **listing** público de los buckets de Storage (`evidencias-servicio`, `tecnicos-fotos`, `tecnicos-documentos`) — los objetos siguen accesibles por URL directa, pero ya no se puede enumerar el contenido del bucket |
| `20260516_perf_fk_index_rls.sql` | aplicada (2026-05-16) | Mejoras de performance del advisor de Supabase: (a) índice FK `idx_solicitudes_tecnico_asignado` para `solicitudes_servicio.tecnico_asignado_id`, (b) wrap `auth.role()` en `(SELECT auth.role())` para las policies `service_role_all_*` (RLS initplan, 1 evaluación por query en vez de por fila), (c) re-scope `service_role_all_{gps,repuestos,eventos}` de role `{public}` → `{service_role}` para eliminar superposición con policies `anon_*` (multiple permissive), (d) drop policy duplicada `"Allow public update evidencias"` en `evidencias_servicio`. Aplicada vía MCP — ya no aparece en pendientes |
| `20260521_storage_policies_public_role.sql` | aplicada ✓ (verificado 2026-07-05: policies con role `public`) | Fix RLS Storage: amplía las policies de los buckets `evidencias-servicio`, `tecnicos-fotos` y `tecnicos-documentos` de role `{anon}` → `public`. Resuelve `new row violates row-level security policy` al subir evidencia desde el portal del técnico cuando el navegador tiene una sesión de admin activa (rol `authenticated` no matcheaba las policies `{anon}`). **NO se puede correr en el SQL Editor** — `postgres` no es dueño de `storage.objects`. Aplicar vía Dashboard → Storage → Policies (ver cabecera del archivo) |
| `20260529_supervisores_y_repuesto_recibido.sql` | aplicada (feature en producción desde 2026-05-29) | (1) Tabla nueva `supervisores` (destinatarios WhatsApp por cambio de estado; filtrable por ámbito `todos`/`garantia`/`particular`, `marca`, subconjunto de `estados[]`) con RLS + 4 policies anon CRUD + service_role + trigger de normalización de teléfono. (2) Estado nuevo `repuesto_recibido` en el CHECK constraint de `solicitudes_servicio.estado` (22 estados). (3) Columnas `reprogramacion_token uuid` + `repuesto_recibido_at timestamptz` + sus índices parciales. Idempotente. **No tiene backfill** — segura de re-correr. Ver sección dedicada abajo + `docs/MAQUINA-DE-ESTADOS.md` §4b/4c y §Supervisores |
| `20260602_dapta_llamadas.sql` | aplicada vía MCP (2026-06-12) | Segunda línea de voz IA (Dapta). (1) Tabla nueva `llamadas` (un intento por fila; auditoría + idempotencia del webhook por `dapta_call_id` vía índice UNIQUE parcial) con RLS + 4 policies anon CRUD + service_role. (2) Columnas en `solicitudes_servicio`: `llamada_intentos int DEFAULT 0`, `ultima_llamada_at timestamptz` (cerrojo de cooldown), `requiere_confirmacion_llamada boolean DEFAULT false`. **No toca** el CHECK de `estado` ni el enum `solicitud_eventos.tipo`. Idempotente. **No tiene backfill** — segura de re-correr. La Fase 2 (cierre + encuesta) además requiere la columna `cumple_encuesta` que vive en `20260510_no_show_protocolo.sql`. Ver `docs/DAPTA.md` |
| `20260609_tecnicos_ciudades_cobertura.sql` | aplicada vía MCP (2026-06-12) — backfill OK (13 técnicos) | Multi-ciudad por técnico: columna nueva `ciudades_cobertura text[]` (NOT NULL DEFAULT `'{}'`) en `tecnicos` + backfill `ARRAY[ciudad_pueblo]` para técnicos existentes. El matching de `notificarTecnicos` ahora compara la solicitud contra TODAS las ciudades de cobertura (fallback a `ciudad_pueblo`). Editable desde `/admin/tecnicos/[id]`. Idempotente; backfill seguro de re-correr (solo toca filas con cobertura vacía). Ver `docs/SUPABASE.md` |
| `20260701_reload_cotizacion_schema_cache.sql` | **aplicar vía SQL Editor si reaparece el error** | Recurrencia del error `Could not find the 'cotizacion' column ... in the schema cache` al diagnosticar (no-garantía). La columna YA existe (verificado 2026-07-01); el error es el **schema cache de PostgREST desactualizado** tras correr DDL. Re-asierta la columna `IF NOT EXISTS` + `NOTIFY pgrst, 'reload schema'` para forzar el refresco inmediato. Idempotente, sin backfill. Se autocura solo, pero esta migración lo resuelve al instante |
| `20260612_evento_cambio_estado.sql` | aplicada vía MCP (2026-06-12) — verificado: queda UN solo CHECK con 11 tipos | Historial de estados: agrega tipo `cambio_estado` al CHECK de `solicitud_eventos.tipo` (lo inserta `notificarCambioEstado()` en cada transición, con actor inferido cliente/tecnico/admin/sistema; lo muestra "Historial de estados" en `/admin/solicitudes/[id]`). **Fix incluido**: dropea el constraint viejo `chk_evento_tipo` (de `20260506`) que `20260510` no reemplazó por usar otro nombre — sin este fix, los tipos de no-show y `cambio_estado` violan el CHECK viejo aunque `20260510` esté aplicada. Idempotente, sin backfill. Si el código se deploya antes de aplicarla, las transiciones NO se rompen (insert best-effort) — solo no se llena el historial |
| `20260706_supervisor_portal.sql` | aplicada (2026-07-06) | Portal solo-lectura de supervisores: columna `portal_token uuid` en `supervisores` + índice. Link mágico `/supervisor/{portal_token}` con scope server-side |
| `20260709_renombrar_estados_expand.sql` | **PASO 1/2 — aplicar ANTES del deploy** | Renombre de estados confusos: `verificacion_pendiente → aprobacion_paso_pendiente`, `en_verificacion → confirmacion_pendiente`, `cancelada_cliente → reparacion_rechazada`. Expande el CHECK a viejos+nuevos, renombra filas existentes (3 en `cancelada_cliente` al 2026-07-09) y actualiza el COMMENT de `llamadas.proposito`. `solicitud_eventos` NO se toca (audit append-only; el código mantiene aliases legacy en labels). Ver `docs/MAQUINA-DE-ESTADOS.md` § tabla de renombre |
| `20260709_renombrar_estados_contract.sql` | aplicada (2026-07-09, deploy 8060df3 verificado READY antes) | Barre strays escritos por el código viejo durante la ventana de deploy y cierra el CHECK solo a los nombres nuevos |
| `20260709_purga_estados_contract.sql` | **aplicar DESPUÉS de verificar el deploy de la purga** (el UPDATE de filas `diagnostico_pendiente→asignada` se corre ANTES del deploy — es seguro con el código viejo) | Purga y fusión 22→18: `diagnostico_pendiente` fusionado en `asignada` (es_garantia distingue el flujo); eliminados los muertos `pendiente`, `cotizacion_aprobada` (aprobar salta directo a en_proceso/esperando_repuesto) y `reagendamiento_pendiente` (reagendar conserva estado). CHECK final = 18 estados = `ESTADOS_VALIDOS` |
| `20260709_supervisor_codigo_acceso.sql` | aplicada vía MCP (2026-07-09) | Entrada de autoservicio `/supervisor` con OTP por WhatsApp: columnas `codigo_acceso_hash` (sha256, nunca el código en claro), `codigo_acceso_expira_at` (10 min), `codigo_acceso_intentos` (máx 5) y `codigo_acceso_enviado_at` (cooldown 60s) en `supervisores`. Plantilla `supervisor_codigo_v1` (AUTHENTICATION, APPROVED). Ver `docs/SEGURIDAD.md` § "Entrada de autoservicio con OTP" |
| `20260802_repuesto_en_camino_guia.sql` | aplicada vía MCP (2026-08-02) | Flujo de repuestos v2: estado nuevo `repuesto_en_camino` (CHECK 18→19), columnas `guia_envio_url/numero/at/por` en `solicitudes_servicio` (guía de envío subida por el supervisor desde su portal) y `cantidad` en `repuestos_pendientes` (requerimiento exacto al supervisor). Garantía + esperar_repuesto pasa DIRECTO del diagnóstico a `esperando_repuesto` (se elimina el gate `pendiente_pricing`/tiempo de entrega). Ver `docs/MAQUINA-DE-ESTADOS.md` |
| `20260824_tecnicos_arl.sql` | aplicada vía MCP (2026-08-24) — verificada con INSERT/DELETE de prueba vía PostgREST | Pregunta "¿Tienes ARL?" en el registro de técnicos: columna `tiene_arl BOOLEAN` **nullable** en `tecnicos` (NULL = no informado, los 16 técnicos previos quedan así; el formulario nuevo siempre manda true/false). Incluye `NOTIFY pgrst, 'reload schema'` para evitar el PGRST204 del schema cache documentado en `20260701`. Aditiva e idempotente. Rollback: `ALTER TABLE public.tecnicos DROP COLUMN tiene_arl;` |
| `20261008_tecnicos_gasodomesticos_certificaciones.sql` | aplicada vía MCP (2026-10-08) | Gasodomésticos + certificaciones del técnico: `cubre_gasodomesticos BOOLEAN` **nullable** (NULL = no informado, los 26 técnicos previos quedan así), `certificaciones JSONB NOT NULL DEFAULT '{}'` (mapa por id de certificación con estado/entidad/nº/vencimiento/nota; CHECK `jsonb_typeof = 'object'`) y `perfil_actualizado_at TIMESTAMPTZ` (autoservicio `/tecnico/{token}/perfil`). Catálogo e ids en `src/lib/constants/certificaciones.ts`, doc `docs/CERTIFICACIONES.md`. El matching NO las lee todavía. Incluye `NOTIFY pgrst`. Aditiva e idempotente. Rollback: `ALTER TABLE public.tecnicos DROP COLUMN cubre_gasodomesticos, DROP COLUMN certificaciones, DROP COLUMN perfil_actualizado_at;` |
| `20261009_tecnicos_aceptacion_legal.sql` | aplicada vía MCP (2026-10-09, verificada por REST con `_verify-migrations.mjs`) | Prueba de aceptación legal del técnico (dictámenes CJI 492185/492186/458593): `tyc_version TEXT` + `tyc_aceptados_at`, `datos_version TEXT` + `datos_autorizados_at` (los escribe `/registro` client-side con anon — el INSERT falla si la columna no existe), `contrato_firmado BOOLEAN NOT NULL DEFAULT false`, `contrato_firmado_version`, `contrato_firmado_at`, `contrato_registrado_por` (los marca el admin en `/admin/tecnicos/[id]` al recibir el contrato firmado en físico; sin `contrato_firmado` el panel no deja verificar). Los técnicos ya verificados quedan en `false` y el listado los marca "sin contrato". Versiones en `src/lib/constants/legal.ts` + `TYC_VERSION`. Aditiva e idempotente. Rollback: `ALTER TABLE public.tecnicos DROP COLUMN tyc_version, DROP COLUMN tyc_aceptados_at, DROP COLUMN datos_version, DROP COLUMN datos_autorizados_at, DROP COLUMN contrato_firmado, DROP COLUMN contrato_firmado_version, DROP COLUMN contrato_firmado_at, DROP COLUMN contrato_registrado_por;` |
| `20261009_tecnicos_contrato_archivo.sql` | aplicada vía MCP (2026-10-09) | Copia escaneada del contrato firmado: `contrato_archivo_path TEXT` (ruta en el bucket, NO URL) + `contrato_archivo_subido_at` en `tecnicos`; crea el bucket **PRIVADO** `tecnicos-contratos` (PDF/JPG/PNG, 10 MB) con 4 policies sobre `storage.objects` solo para `authenticated` (admin logueado; self-signup apagado). El admin sube desde `/admin/tecnicos/[id]` (`uploadContratoFirmado`) y lee con `createSignedUrl` 1 h (`urlContratoFirmado`). Incluye `NOTIFY pgrst`. Aditiva e idempotente; rollback en el encabezado del archivo |
| `20260825_repuesto_recordatorios.sql` | aplicada vía MCP (2026-08-25) | Recordatorios del ciclo de repuesto: tipo `recordatorio_repuesto` en el CHECK de `solicitud_eventos` (14→15) + columnas `repuesto_recordatorio_count`/`repuesto_recordatorio_at` en `solicitudes_servicio` (tracking del cron `/api/cron/repuesto-recordatorio`, patrón de `horario_recordatorio_*` de `20260807`). Aditiva e idempotente. Si no se aplica, solo el cron falla (el endpoint `/api/supervisor/repuesto-entregado` y el resto del flujo no usan las columnas). Rollback: `ALTER TABLE solicitudes_servicio DROP COLUMN repuesto_recordatorio_count, DROP COLUMN repuesto_recordatorio_at;` + re-crear el CHECK sin el tipo nuevo |
| `20261011_resumen_pago_solicitud.sql` | aplicada vía MCP (2026-10-11) | Resumen de recaudo online en `solicitudes_servicio`: `abono_pagado_at` (guard "notificar una vez" del abono), `monto_pagado_online INTEGER NOT NULL DEFAULT 0` y `ultimo_pago_at`, con backfill desde `pagos` APPROVED. Las mantiene SOLO `pagos.service → actualizarResumenPago`. Alimentan la etiqueta de etapa de pago (`etapaPagoCliente`) en admin/técnico/supervisor, que no pueden leer `pagos` (cerrada al browser). Incluye `NOTIFY pgrst`. Aditiva. Rollback en el encabezado |
| `20261011_pagos_trigger_resumen_y_auditoria.sql` | aplicada vía MCP (2026-10-11), trigger probado con INSERT+DELETE en transacción revertida | Ledger de pagos autocontenido: trigger `pagos_resumen_aiud` (AFTER INSERT/UPDATE/DELETE) recalcula `monto_pagado_online`/`ultimo_pago_at` desde `pagos` — NUNCA `*_pagado_at` (guards de "avisar una vez" de `pagos.service`); `transaccion_id NOT NULL`; CHECK `tipo IN (anticipo,abono,saldo)`; CHECK formato `referencia` **NOT VALID** (2 filas históricas de la tienda Shopify quedan exentas); `auditar_pagos()` cruza ledger ↔ solicitud y deja evento ⚠️ `pago_registrado` con `auditoria:true` (máx 1/24 h por solicitud). Aditiva. Rollback en el encabezado |
| `20261011_pg_cron_conciliacion_pagos.sql` | aplicada vía MCP (2026-10-11); 1ª corrida 17:10 UTC registró 1 pago real | Habilita `pg_cron` + `pg_net` y programa `wompi-conciliar-5min` (GET `/api/cron/wompi-conciliar` cada 5 min con Bearer leído de Vault `cron_secret`) y `auditar-pagos-diario` (03:15 UTC). Motivo: Vercel Hobby solo permite crons diarios. El secreto NO está en el archivo. Rollback: `cron.unschedule(...)` |
| `20261011_tipo_solicitud_cambio_filtro.sql` | aplicada vía MCP (2026-10-11) | Amplía el CHECK `solicitudes_servicio_tipo_solicitud_check` (3→4) con `'Cambio de filtro'`, que el código ofrece desde 2026-08 (`TIPOS_SOLICITUD`, `TARIFA_CAMBIO_FILTRO`) pero la BD rechazaba con 23514 — todo pedido de cambio de filtro fallaba en `/api/solicitar` (clienta real perdida el 2026-10-10). Aditiva. Rollback: re-crear el CHECK con los 3 valores anteriores (solo si no hay filas con el valor nuevo) |
| `20261013_receptor_servicio.sql` | ✅ Aplicada en prod 2026-10-14 (vía MCP Supabase, 7 columnas verificadas) | Receptor del servicio: 7 columnas `receptor_*` nullable en `solicitudes_servicio` (`nombre`, `telefono`, `relacion` con CHECK de lista cerrada, `token` uuid con índice único parcial, `registrado_at`, `acepto_at`, `tyc_version`) + trigger `normalizar_telefono_receptor` (reusa `normalizar_telefono_co()`, no toca el trigger del titular). Aditiva e idempotente; con receptor NULL el sistema no cambia. Aplicar ANTES de deployar el código del receptor. Rollback en el encabezado |
| `20261015_tecnico_preferido.sql` | ✅ Aplicada en prod 2026-10-15 (vía MCP Supabase; verificadas 2 columnas + índice; Henry Mosquera y Juan David Guerrón en `visible_para_cliente=false`) | Técnico de preferencia del cliente: `tecnicos.visible_para_cliente boolean NOT NULL DEFAULT true` (false = perfil interno: no sale en el selector de `/solicitar` pero sigue recibiendo ofertas abiertas; el UPDATE del archivo deja en false a Henry Mosquera y Juan David Guerrón) + `solicitudes_servicio.tecnico_preferido_id uuid` FK a `tecnicos` ON DELETE SET NULL con índice parcial. Incluye `NOTIFY pgrst`. Aditiva e idempotente. Sin aplicar: el selector no aparece (`listarTecnicosElegibles` falla al seleccionar la columna → `[]`) y `/api/solicitar` no incluye la columna en el insert cuando no hay preferencia, así que nada se rompe. Rollback en el encabezado |
| `20261019_codigos_descuento.sql` | ✅ Aplicada en prod 2026-10-20 (vía MCP Supabase; verificadas tabla con RLS + 4 columnas; flujo /pago/saldo probado con una solicitud QA ya borrada) | Códigos de descuento (2026-10-19): tabla `codigos_descuento` (`codigo` UNIQUE con CHECK de formato, `tipo` porcentaje/valor, `valor` > 0 y ≤ 100 si es %, `activo`, `vigente_desde/hasta`, `max_usos`, `creado_por`; RLS habilitada sin policies = solo service_role) + columnas snapshot en `solicitudes_servicio`: `codigo_descuento_id uuid` FK ON DELETE SET NULL, `descuento_codigo text`, `descuento_tipo text` CHECK, `descuento_valor numeric(12,2)` + índice parcial. Incluye `NOTIFY pgrst`. Aditiva e idempotente; sin código el sistema no cambia. ⚠️ El select `CAMPOS_SOLICITUD_PAGO` de `pagos.service.ts` nombra las columnas nuevas: desplegar el código sin la migración rompe `/pago/anticipo`, `/pago/saldo` y la conciliación (PGRST204/42703). Rollback en el encabezado |
| `20261020_supervisor_resumenes.sql` | ✅ Aplicada en prod 2026-10-21 (vía MCP Supabase; verificado RLS on + 0 policies, 11 columnas, índice y CHECK de `canal`; INSERT de prueba en transacción revertida) | Resumen diario de movimientos a supervisores: tabla `supervisor_resumenes` (bitácora por supervisor + corte 17:00 CO: `canal` con CHECK texto/plantilla/filtrado/error/dry, conteos, `partes`, `error`, `texto`; FK a `supervisores` CASCADE; índice `(supervisor_id, corte_at DESC)`; RLS on sin policies = solo service_role). La lee/escribe `GET /api/cron/resumen-movimientos` para no reenviar el mismo corte si Vercel reintenta. Incluye `NOTIFY pgrst`. Aditiva e idempotente. **Sin aplicar el cron funciona igual** (loguea `supervisor_resumenes no disponible` y envía), solo pierde la idempotencia. Rollback: `DROP TABLE IF EXISTS public.supervisor_resumenes;` |
| `20261019_reparto_escalonado.sql` | ✅ Aplicada en prod 2026-10-22 (vía MCP Supabase; verificadas fila `config_reparto` activo/10 min/tope 3, RLS on, columna `oferta_abierta_at` y job `oferta-escalonada-1min` activo) | Reparto escalonado de ofertas: tabla `config_reparto` (1 fila, RLS sin policies; arranca `activo=true`, 10 min, tope 3 servicios/7 días) + `solicitudes_servicio.oferta_abierta_at timestamptz` con índice parcial + job pg_cron `oferta-escalonada-1min` (secreto desde Vault `cron_secret`). Aditiva e idempotente. Sin aplicar: ofertas a todos como antes y `/admin/reparto` muestra aviso. Rollback en el encabezado |
| `20261022_facturacion_estado.sql` | ✅ **Aplicada en prod 2026-10-22** (vía MCP Supabase; 5 columnas, CHECK e índice verificados; 54 completadas quedaron `pendiente`). Antes decía: aplicar ANTES de desplegar el código (vía MCP Supabase o SQL editor; verificación SQL en el encabezado del archivo) | Seguimiento de facturación (2026-10-22): 5 columnas en `solicitudes_servicio` — `facturacion_estado TEXT NOT NULL DEFAULT 'pendiente'` con CHECK `pendiente/facturada/no_aplica`, `factura_numero TEXT` (FV de Siigo, obligatorio al marcar facturada), `facturada_at`, `facturada_por` (email del panel), `facturacion_nota` — + índice parcial `idx_solicitudes_facturacion_pendiente (estado, facturacion_estado) WHERE completada AND pendiente`. Las escribe solo `POST /api/admin/facturacion-estado` (admin **o rol lectura**, con evento `nota_admin` origen `facturacion_estado`); las leen la lista/ficha admin, el KPI "Sin facturar" y los exports de liquidaciones. Incluye `NOTIFY pgrst`. Aditiva e idempotente. ⚠️ Sin aplicar, la lista y la ficha de `/admin/solicitudes` fallan al seleccionar `facturacion_estado` (42703). Rollback en el encabezado |
| `20261024_solicitudes_origen.sql` | ✅ Aplicada en prod 2026-10-24 (vía MCP Supabase; columna `origen jsonb` nullable verificada) | Origen del lead (2026-10-24): `solicitudes_servicio.origen jsonb` con `canal`, `canal_primera` y los toques `primera`/`ultima` (gclid, utm_*, dominio del referrer, landing). La escribe solo `/api/solicitar` (validada con `origen.schema.ts`). Incluye `NOTIFY pgrst`. Aditiva e idempotente. Sin aplicar, el insert recibe PGRST204 y se reintenta sin `origen`: el lead se crea, solo se pierde la atribución. Rollback en el encabezado |
| `20261026_restricciones_penalizacion_tecnicos.sql` | ⏳ **SIN aplicar en prod** · ✅ aplicada en `baird-staging` 2026-10-26 (e2e del cambio de técnico + penalización 23/23, suite e2e 32/32) | Bloqueo por flujo + penalización por incumplimiento: `tecnicos.bloqueado_garantia` / `bloqueado_particular` (boolean NOT NULL DEFAULT false) + `bloqueo_nota`; `config_reparto.penalizacion_activa` (default true), `penalizacion_minutos` (5), `penalizacion_dias` (30), `penalizacion_max_minutos` (60) con CHECKs; `solicitudes_servicio.oferta_pendientes jsonb` (técnicos retenidos + hora de liberación, los procesa el cron `oferta-escalonada`). Aditiva e idempotente. **Fail-soft**: sin aplicar no hay bloqueos ni penalización y las ofertas salen como antes (el código detecta las columnas), solo los botones de guardar responden 503. Al aplicarla la penalización queda ENCENDIDA. Ver `docs/PROTOCOLO-VISITA.md` § "Cambio manual de técnico, penalización y bloqueo". Rollback en el encabezado |
| `20261013_tecnico_auxiliares.sql` | ✅ Aplicada en prod 2026-10-14 (vía MCP Supabase; primer auxiliar insertado a mano: Lynn Mari Bonilla → Néstor Castro, pendiente de verificar) | Equipo que visita: tabla `tecnico_auxiliares` (auxiliares del técnico: nombre, tipo/número de documento con CHECK, `foto_perfil_url` NOT NULL, `whatsapp`, `estado_verificacion` CHECK pendiente/verificado/rechazado + `fecha_verificacion`/`verificado_por`/`nota_verificacion`, `acompana_por_defecto`, `activo` (baja lógica), `autorizacion_datos_at` NOT NULL + `autorizacion_version`; FK a `tecnicos` CASCADE; índice por técnico; único parcial `(tecnico_id, numero_documento) WHERE activo`; RLS on sin policies — solo service_role) + columna `solicitudes_servicio.auxiliares_ids UUID[]` (NULL = nunca definido, `{}` = va solo). Incluye `NOTIFY pgrst`. Aditiva e idempotente. Sin aplicar, todo degrada a "sin equipo" (solo `POST /api/tecnico/equipo` responde 503). Rollback en el encabezado |
| `20261013_liquidaciones_tecnico.sql` | ✅ Aplicada en prod 2026-10-13 (vía MCP Supabase, verificado RLS on + índice único) | Pagos a técnicos: tablas `liquidaciones_tecnico` (cabecera: técnico, estado pendiente/pagada/anulada con CHECK, servicios, total, nota, `referencia_pago`, `pagada_at`/`anulada_at`/`anulada_detalle`, quién creó/pagó/anuló) y `liquidaciones_tecnico_items` (un renglón por servicio completado con `monto` snapshot, `es_garantia`, `fecha_cierre`, `detalle` JSONB del cálculo; FK a cabecera CASCADE y a `solicitudes_servicio`/`tecnicos` RESTRICT; **índice único por `solicitud_id`** = un servicio no se liquida dos veces). RLS on sin policies (solo service_role). Incluye `NOTIFY pgrst`. Aditiva e idempotente. Sin aplicar, `/admin/pagos-tecnicos` responde error al cargar (el resto del sistema no cambia). Rollback en el encabezado |
| `20261011_agenda_tecnico_bloqueos.sql` | aplicada vía MCP (2026-10-11; verificado rls_on=true, 0 policies) | Agenda del técnico: tabla `agenda_tecnico_bloqueos` (compromisos fuera de la plataforma por día + franja: `tecnico_id` FK CASCADE, `fecha DATE`, `franja` CHECK con los 4 valores de `FRANJAS_HORARIO`, `titulo` ≤ 80, `nota` ≤ 300, `bloquea_franja`). Índice `(tecnico_id, fecha)`. RLS on sin policies — solo service_role (`/api/tecnico/agenda`, `agenda.service`). Si la lectura de bloqueos falla, `/api/tecnico/agenda` responde `bloqueosDisponibles:false` (el calendario sigue mostrando los servicios Baird) y `tecnicoOcupadoEnSlot` cuenta 0 bloqueos (fail-open). Incluye `NOTIFY pgrst`. Aditiva e idempotente. Rollback: `DROP TABLE public.agenda_tecnico_bloqueos;` |
| `20261124_agente_wa_conversaciones.sql` | ⏳ **SIN aplicar** (ni prod ni staging; la autoriza Juan) | Agente de WhatsApp, fase 0 (2026-11-24): tablas `wa_conversaciones` (una conversación abierta por teléfono: `telefono`, `tipo_contacto` CHECK cliente_nuevo/cliente_con_servicio/tecnico/supervisor/interno, `estado` CHECK, `modo` CHECK fijo/agente/persona, `datos` jsonb, `anuncio` jsonb con el bloque `referral` de Meta, `token` uuid único, `solicitud_id` FK SET NULL, columnas de turnos/tokens/escalamiento para la fase 1, `ultimo_entrante_at`/`ultimo_saliente_at`) y `wa_mensajes` (`conversacion_id` FK CASCADE, `wamid`, `direccion` CHECK, `autor` CHECK, `tipo`, `texto`, `detalle` jsonb, `procesado_at`). **Índice único en `wa_mensajes.wamid`** (deduplica los reintentos de Meta; los NULL conviven) e **índice único parcial `(telefono) WHERE estado <> 'cerrada'`** (una conversación abierta por teléfono). RLS on **sin policies** en las dos = solo service_role (`src/lib/services/agente-wa/conversacion.repo.ts`). No toca ninguna tabla existente. Incluye `NOTIFY pgrst`. Aditiva e idempotente. **Orden de despliegue:** el código puede ir a prod sin la migración mientras `AGENTE_WA_ENABLED` siga apagado (no toca las tablas); aplicarla ANTES de encender el interruptor — sin ella el agente loguea el error y no responde (el receptor sigue en 200 y la alerta sale igual). Verificación SQL al final del archivo. Rollback: `DROP TABLE IF EXISTS public.wa_mensajes; DROP TABLE IF EXISTS public.wa_conversaciones;`. Ver `docs/mejoras-futuras/agente-whatsapp/README.md` § 10 y § 18 |

> **Nota 2026-06-12**: al aplicar `20260612` se verificó contra la BD real que los
> constraints de `20260506` Y `20260510` ya existían (ambos CHECK activos a la vez —
> bug corregido por `20260612`). Es decir: varias filas marcadas **PENDIENTE** arriba
> probablemente ya fueron aplicadas y el doc quedó desactualizado. Antes de re-aplicar
> una "pendiente", verificar contra la BD (`information_schema`) — todas son
> idempotentes, pero conviene saber el estado real.

## Cómo aplicar las pendientes (histórico — a 2026-07-05 no hay pendientes)

1. Abre Supabase → **SQL Editor** → **New query**
2. Pega el contenido de `20260506_cliente_self_service.sql` y ejecuta. Espera "Success".
3. Pega el contenido de `20260507_admin_pricing_gate.sql` y ejecuta.
4. Pega el contenido de `20260508_fix_cotizacion_column.sql` y ejecuta. **(HOTFIX urgente — sin esto, todo diagnóstico no-garantía falla.)**
5. Pega el contenido de `20260508_fix_tecnicos_columns.sql` y ejecuta. **(HOTFIX urgente — sin esto, el registro de técnicos falla.)**
6. Pega el contenido de `20260508_fix_completado_at_default.sql` y ejecuta. **(HOTFIX urgente — sin esto, el técnico no puede completar servicios tras hacer diagnóstico.)**
7. Pega el contenido de `20260510_no_show_protocolo.sql` y ejecuta. (No es hotfix urgente; sin esto, el protocolo de visita queda en modo manual y la auditoría detallada de tarifas no se persiste.)
8. Pega el contenido de `20260513_normalizar_telefonos.sql` y ejecuta. (No es hotfix urgente, pero recomendado: limpia inconsistencias de `+57`, espacios y formato pipe que pueden hacer que WhatsApp no llegue.)
9. Corre la verificación de abajo.

> **Importante**: el orden importa. `20260507` espera la columna y constraint reagendados por `20260506`. `20260510` extiende el CHECK constraint de `solicitud_eventos` y `solicitudes_servicio.estado` reemplazándolos completos — debe ir después de `20260507`.

## Verificación post-aplicación

Pega esto en el SQL Editor — todas las filas deben devolver `OK`:

```sql
-- 1. Columnas nuevas en solicitudes_servicio
SELECT
  CASE WHEN COUNT(*) = 7 THEN 'OK ✅' ELSE 'FALTA ❌ ' || (7 - COUNT(*))::text END AS check_columnas
FROM information_schema.columns
WHERE table_name = 'solicitudes_servicio'
  AND column_name IN (
    'cliente_token','cancelado_at','cancelado_por','motivo_cancelacion',
    'cancelado_tarde','reagendamientos_count','ultimo_reagendado_at'
  );

-- 2. Estado pendiente_pricing permitido
SELECT
  CASE WHEN check_clause LIKE '%pendiente_pricing%' AND check_clause LIKE '%reagendamiento_pendiente%'
       THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_estado_constraint
FROM information_schema.check_constraints
WHERE constraint_name = 'solicitudes_servicio_estado_check';

-- 3. Tabla solicitud_eventos existe
SELECT
  CASE WHEN COUNT(*) = 1 THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_tabla_eventos
FROM information_schema.tables
WHERE table_name = 'solicitud_eventos';

-- 4. RLS habilitado en solicitud_eventos
SELECT
  CASE WHEN relrowsecurity THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_rls_eventos
FROM pg_class WHERE relname = 'solicitud_eventos';

-- 5. tiempo_estimado nullable
SELECT
  CASE WHEN is_nullable = 'YES' THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_tiempo_nullable
FROM information_schema.columns
WHERE table_name = 'repuestos_pendientes' AND column_name = 'tiempo_estimado';

-- 6. Backfill de cliente_token (no debe haber NULLs)
SELECT
  CASE WHEN COUNT(*) = 0 THEN 'OK ✅'
       ELSE 'FALTA ❌ ' || COUNT(*)::text || ' filas sin cliente_token' END AS check_backfill
FROM solicitudes_servicio
WHERE cliente_token IS NULL;

-- 7. Columna cotizacion existe (HOTFIX 20260508)
SELECT
  CASE WHEN COUNT(*) = 1 THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_cotizacion_column
FROM information_schema.columns
WHERE table_name = 'solicitudes_servicio' AND column_name = 'cotizacion';

-- 8. Columnas tecnicos existen (HOTFIX 20260508)
SELECT
  CASE WHEN COUNT(*) = 2 THEN 'OK ✅' ELSE 'FALTA ❌ ' || (2 - COUNT(*))::text END AS check_tecnicos_columns
FROM information_schema.columns
WHERE table_name = 'tecnicos'
  AND column_name IN ('acepta_garantias', 'especialidad_principal');

-- 9. completado_at YA NO tiene DEFAULT NOW() (HOTFIX 20260508)
SELECT
  CASE WHEN column_default IS NULL THEN 'OK ✅'
       ELSE 'FALTA ❌ default todavía es: ' || column_default END AS check_completado_at_default
FROM information_schema.columns
WHERE table_name = 'evidencias_servicio' AND column_name = 'completado_at';

-- 10. Backfill de completado_at: filas activas no deben tener completado_at
SELECT
  CASE WHEN COUNT(*) = 0 THEN 'OK ✅'
       ELSE 'INVESTIGAR: ' || COUNT(*)::text || ' filas activas con completado_at seteado' END
       AS check_completado_at_backfill
FROM evidencias_servicio e
JOIN solicitudes_servicio s ON s.id = e.solicitud_id
WHERE e.completado_at IS NOT NULL
  AND e.firma_url IS NULL
  AND (e.fotos IS NULL OR array_length(e.fotos, 1) IS NULL)
  AND s.estado IN ('asignada','diagnostico_pendiente','pendiente_pricing',
                   'aprobacion_paso_pendiente','cotizacion_enviada','cotizacion_aprobada',
                   'esperando_repuesto','reagendamiento_pendiente','en_proceso');
-- (nombre pre-renombre 2026-07-09: 'verificacion_pendiente')
```

Si alguna fila vuelve `FALTA ❌`, vuelve a ejecutar la migración correspondiente — son idempotentes.

## Aplicar `20260529_supervisores_y_repuesto_recibido.sql` (ya aplicada — guía histórica)

> ✅ Aplicada — el feature de supervisores está en producción. Se conserva la guía
> y la verificación por si hay que re-aplicar en otro entorno. **No tiene
> backfill ni dependencias de orden** con las anteriores (solo asume que
> `normalizar_telefono_co()` ya existe — creada por `20260513_normalizar_telefonos.sql`).
> Es 100% idempotente: segura de re-correr.

1. Abre Supabase → **SQL Editor** → **New query**.
2. Pega el contenido completo de `20260529_supervisores_y_repuesto_recibido.sql` y ejecuta. Espera "Success".
3. Corre la verificación de abajo (debe devolver todo `OK ✅`).
4. **Antes de tocar producción**, lee el plan de despliegue completo en
   `docs/mejoras-futuras/supervisores-y-repuesto-recibido/plan-despliegue-2026-05-29.md`
   — incluye el orden migración → plantillas Meta → deploy y la decisión de
   producto pendiente (¿notificar a supervisores en la *creación* de solicitudes?).

### Verificación de `20260529`

```sql
-- 1. Tabla supervisores existe
SELECT
  CASE WHEN COUNT(*) = 1 THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_tabla_supervisores
FROM information_schema.tables
WHERE table_name = 'supervisores';

-- 2. RLS habilitado en supervisores
SELECT
  CASE WHEN relrowsecurity THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_rls_supervisores
FROM pg_class WHERE relname = 'supervisores';

-- 3. Las 5 policies de supervisores existen (4 anon CRUD + service_role)
SELECT
  CASE WHEN COUNT(*) = 5 THEN 'OK ✅' ELSE 'FALTA ❌ ' || COUNT(*)::text || '/5' END AS check_policies_supervisores
FROM pg_policies
WHERE tablename = 'supervisores';

-- 4. Trigger de normalización de teléfono existe
SELECT
  CASE WHEN COUNT(*) = 1 THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_trigger_supervisor
FROM pg_trigger
WHERE tgname = 'normalizar_whatsapp_supervisor';

-- 5. Estado repuesto_recibido permitido en el CHECK constraint
SELECT
  CASE WHEN check_clause LIKE '%repuesto_recibido%' THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_estado_repuesto_recibido
FROM information_schema.check_constraints
WHERE constraint_name = 'solicitudes_servicio_estado_check';

-- 6. Columnas nuevas en solicitudes_servicio
SELECT
  CASE WHEN COUNT(*) = 2 THEN 'OK ✅' ELSE 'FALTA ❌ ' || (2 - COUNT(*))::text END AS check_columnas_reprogramacion
FROM information_schema.columns
WHERE table_name = 'solicitudes_servicio'
  AND column_name IN ('reprogramacion_token', 'repuesto_recibido_at');

-- 7. Índices nuevos existen
SELECT
  CASE WHEN COUNT(*) = 3 THEN 'OK ✅' ELSE 'FALTA ❌ ' || COUNT(*)::text || '/3' END AS check_indices
FROM pg_indexes
WHERE indexname IN (
  'idx_supervisores_activo',
  'idx_solicitudes_reprogramacion_token',
  'idx_solicitudes_repuesto_recibido'
);
```

## Aplicar `20260609_tecnicos_ciudades_cobertura.sql` (multi-ciudad por técnico)

> Idempotente y con backfill seguro (solo setea `ciudades_cobertura` donde está
> vacío). No depende de otras migraciones. Sin esto, el editor de ciudades en
> `/admin/tecnicos/[id]` falla al guardar (la columna no existe) y el matching
> cae al fallback de `ciudad_pueblo` (comportamiento previo, una sola ciudad).

1. Abre Supabase → **SQL Editor** → **New query**.
2. Pega el contenido de `20260609_tecnicos_ciudades_cobertura.sql` y ejecuta. Espera "Success".
3. Corre la verificación de abajo.

### Verificación de `20260609`

```sql
-- 1. Columna ciudades_cobertura existe y es text[]
SELECT
  CASE WHEN data_type = 'ARRAY' THEN 'OK ✅' ELSE 'FALTA ❌' END AS check_columna_cobertura
FROM information_schema.columns
WHERE table_name = 'tecnicos' AND column_name = 'ciudades_cobertura';

-- 2. Backfill: ningún técnico con ciudad base queda sin cobertura
SELECT
  CASE WHEN COUNT(*) = 0 THEN 'OK ✅'
       ELSE 'FALTA ❌ ' || COUNT(*)::text || ' técnico(s) sin cobertura' END AS check_backfill_cobertura
FROM tecnicos
WHERE coalesce(array_length(ciudades_cobertura, 1), 0) = 0
  AND ciudad_pueblo IS NOT NULL AND btrim(ciudad_pueblo) <> '';
```

## Correcciones manuales de datos (sin migración)

Ajustes puntuales a filas de producción que NO cambian el schema. Se aplican a
mano en el SQL Editor **solo con OK explícito de Juan**; quedan aquí como
registro y para poder repetir la verificación.

### 2026-10-22 — `fecha_visita_at` con año imposible (3 solicitudes)

**Causa.** Dos vías dejaban un año absurdo en `solicitudes_servicio.fecha_visita_at`
(la fecha materializada de la visita: alimenta el cupo por franja, el calendario
admin, `/admin/incumplidos` y el resumen diario a supervisores):

1. `POST /api/admin/reagendar-solicitud` solo validaba el formato `YYYY-MM-DD` y
   `materializarFechaVisita` acepta cualquier año → un año mal tecleado en el
   `<input type="date">` de `/admin/solicitudes/[id]` pasaba derecho
   (órdenes 9415695001 → `2006-10-20` y 9415696056 → `2008-10-21`, ambas con
   evento `nota_admin` / `payload.origen='reagendamiento_admin'` del 2026-10-16).
2. `parsearFechaVisita` sumaba +1 año a cualquier fecha ya pasada → una opción
   vencida del formulario confirmada semanas después quedaba un año adelante
   (orden 9415568723: "sábado, 29 de agosto · 8am-12pm", creada 2026-08-25,
   quedó `2027-08-29`).

**Código (mismo PR):** una sola función `validarFechaVisita`
(`src/lib/utils/fecha-visita.ts`: no anterior a hoy CO, no > 180 días, día
real) usada por `validarHorarioAgendable` (todas las vías del cliente y la
aceptación del técnico) y por el route admin (400 + `motivo`); la página pone
`rangoFechaVisita()` como `min`/`max`. `parsearFechaVisita` solo rota al año
siguiente si la fecha pasó Y el año siguiente la deja a < 180 días (cruce
dic → ene); si no, conserva el año de la referencia y se rechaza como pasada.

**Corrección de datos — APLICADA en prod el 2026-10-22 vía MCP con OK explícito
de Juan.** Antes: 9415568723 `2027-08-29` (completada), 9415695001 `2006-10-20`
(completada), 9415696056 `2008-10-21` (esperando_repuesto). Después: las 3 en
2026, la consulta de verificación devolvió 0 filas y ninguna de las 101
solicitudes con `fecha_visita_at` queda a más de 180 días (rango
2026-05-30 … 2026-10-31). Se deja el SQL para repetir la verificación:

```sql
-- Antes: ver el estado actual de las 3 filas
SELECT numero_serie_factura, horario_confirmado, fecha_visita_at, estado, created_at
FROM solicitudes_servicio
WHERE numero_serie_factura IN ('9415695001', '9415696056', '9415568723');

-- Corrección (el horario_confirmado ya dice el día correcto; solo se arregla el año)
UPDATE solicitudes_servicio SET fecha_visita_at = '2026-10-20T13:00:00Z' WHERE numero_serie_factura = '9415695001';
UPDATE solicitudes_servicio SET fecha_visita_at = '2026-10-21T13:00:00Z' WHERE numero_serie_factura = '9415696056';
UPDATE solicitudes_servicio SET fecha_visita_at = '2026-08-29T13:00:00Z' WHERE numero_serie_factura = '9415568723';

-- Verificación: no debe quedar ninguna fila con año fuera de 2026
SELECT id, numero_serie_factura, horario_confirmado, fecha_visita_at, estado
FROM solicitudes_servicio
WHERE fecha_visita_at < '2026-01-01' OR fecha_visita_at >= '2027-01-01';
```

> Los tres timestamps son las 8:00 hora Colombia (franja `8am-12pm`) del día
> que dice `horario_confirmado`, igual que los materializa el código (hora de
> inicio de franja + 5 h). La consulta de verificación hay que ajustarla al
> cambiar de año (en enero de 2027 la ventana válida pasa a `2026-07-01` /
> `2027-07-01`, por ejemplo).

## Rollback

Las migraciones no traen rollback automático. Si necesitas revertir una columna, hazlo manualmente. **No revertir** mientras haya filas `pendiente_pricing` o `reagendamiento_pendiente` en producción.

## Nota sobre RLS (actualizada 2026-10-07 — estado tras Fase 4.1 del 2026-07-11)

- Tablas con RLS habilitado: `tecnicos`, `notificaciones_whatsapp`, `evidencias_servicio`, `solicitud_eventos`, `repuestos_pendientes`, `gps_pings`, `cliente_historial`, `supervisores` (desde `20260529`), `llamadas` (desde `20260602`), `connection_errors` (desde `20260516`), `pagos` (desde `20260818` — nace CERRADA: solo service_role, sin policy anon).
- Tablas **sin** RLS: `solicitudes_servicio` (la principal) y `especialidades_tecnico`.
- **Fase 4.1 (`20260711_rls_fase4_1_cierre_tablas_server.sql`, aplicada en prod)** cerró al anon `supervisores`, `llamadas`, `gps_pings`, `solicitud_eventos` (SELECT solo authenticated) y `connection_errors` (idem), y quitó los writes anon de `notificaciones_whatsapp` y `repuestos_pendientes` (conservan SELECT). El server entero escribe con `service_role` desde Fase 1. **Siguen con writes anon `USING(true)`**: `tecnicos` (`/registro` client-side) y `evidencias_servicio` (uploads client-side) — Fases 2–3 de `docs/PLAN-RLS.md`. Rollback exacto: `supabase/rls-rollback-snapshot-2026-07-11.sql`.

## Hallazgos del audit (2026-05-07) — backlog de migraciones futuras

El audit detectó issues que requieren cambios de schema. Cuando se prioricen, crear migraciones nuevas:

### Crítico

```sql
-- M-NEXT-A: Storage privado para documentos de identidad (PII).
-- Hoy `tecnicos-documentos` es público. Cualquier URL filtra la cédula.
-- Acción manual en Dashboard:
--   Storage → tecnicos-documentos → Settings → toggle "Public" OFF.
--   Cambiar uploadHelpers.ts a createSignedUrl(filename, 3600).
-- Idem (severidad menor) para tecnicos-fotos y evidencias-servicio.

-- M-NEXT-B: RLS en notificaciones_whatsapp (riesgo: token público + sin RLS).
ALTER TABLE notificaciones_whatsapp ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "service_role_all_notifs" ON notificaciones_whatsapp;
CREATE POLICY "service_role_all_notifs" ON notificaciones_whatsapp
  FOR ALL USING (auth.role() = 'service_role') WITH CHECK (auth.role() = 'service_role');

-- Mientras la app use anon_key sin JWT-claims, la única política viable
-- es permitir lectura/UPDATE solo cuando el filtro por token coincide.
-- PostgREST evalúa esto con `current_setting('request.jwt.claims', true)`,
-- pero como no usamos JWT custom, la opción práctica es mover los endpoints
-- afectados a un service_role server-side y dejar la tabla cerrada al anon.
-- Mientras tanto, no habilitar RLS sin migrar los endpoints.
```

### Alta

```sql
-- M-NEXT-C: Columna generada para cotizacion.token con índice único.
-- Elimina antipatrón "load all + filter in JS" en aprobar-cotizacion y /cotizacion/[token].
ALTER TABLE solicitudes_servicio
  ADD COLUMN cotizacion_token uuid GENERATED ALWAYS AS ((cotizacion->>'token')::uuid) STORED;

CREATE UNIQUE INDEX idx_solicitudes_cotizacion_token
  ON solicitudes_servicio(cotizacion_token)
  WHERE cotizacion_token IS NOT NULL;

-- Tras aplicar, refactor en código:
--   src/app/api/aprobar-cotizacion/route.ts:21-38
--   src/app/cotizacion/[token]/page.tsx:58-67
-- Reemplazar load-all + .find() por .eq('cotizacion_token', token).
```

### Media

```sql
-- M-NEXT-D: Índices secundarios faltantes.
CREATE INDEX IF NOT EXISTS idx_tecnicos_portal_token
  ON tecnicos(portal_token) WHERE portal_token IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_solicitudes_tecnico_asignado
  ON solicitudes_servicio(tecnico_asignado_id)
  WHERE tecnico_asignado_id IS NOT NULL;
```

### Baja

```sql
-- M-NEXT-E: TTL / cleanup de tablas append-only.
-- Programar como cron job (pg_cron en Supabase requiere extension):
DELETE FROM gps_pings
  WHERE capturado_at < NOW() - INTERVAL '2 years';

DELETE FROM notificaciones_whatsapp
  WHERE enviado_at < NOW() - INTERVAL '6 months'
  AND estado IN ('expirado', 'invalidado', 'error');

-- solicitud_eventos NO se purga — es audit log permanente para soporte/disputas.
```

## Race conditions identificadas (cambios de código, no schema)

No requieren migración — solo refactor. Documentado para no olvidar:

- `src/app/api/aprobar-cotizacion/route.ts:57-80` — dos UPDATEs secuenciales sin guard. Fix: combinar en uno solo o agregar `.eq('estado', 'cotizacion_enviada')` al primer UPDATE.
- `src/app/api/confirmar-horario/route.ts:54` — UPDATE acepta cualquier estado previo. Fix: `.is('horario_confirmado_at', null)` como guard atómico.
- `src/app/api/cron/horario-recordatorio/route.ts:56,65` — UPDATEs sin guard. Fix similar.

**Patrón modelo**: `procesarAceptacion` en `src/lib/services/whatsapp.service.ts` usa `.is('tecnico_asignado_id', null)` como guard atómico — copiarlo cuando aplique.


## Aplicadas el 2026-10-24

| Migración | Qué hace | Estado |
|---|---|---|
| `20261024_hardening_funciones_pagos_search_path.sql` | Quita EXECUTE a PUBLIC/anon/authenticated en `auditar_pagos`, `recalcular_resumen_pago`, `trg_pagos_resumen` (advisors 0028/0029) y fija `search_path = public` en las 6 funciones con search_path mutable (advisor 0011). Rollback y verificación en el archivo. | ✅ **Aplicada en prod 2026-10-24 23:04** (ensayada antes con bloque `DO` + `RAISE EXCEPTION` porque staging no existe; resultados en `docs/PLAN-CIERRE-SEGURIDAD-Y-STAGING.md` § 7) |
