# Baird Service

Marketplace for white-line appliance repair services in Colombia. Connects customers with verified technicians via AI triage and WhatsApp coordination. The platform handles two distinct service flows: **warranty repairs** (paid by the brand) and **non-warranty (particular) repairs** (paid by the customer after quote approval).

## Commands

```bash
npm run dev        # Next.js dev server
npm run build      # Production build
npm run lint       # ESLint
npm test           # Vitest (run once)
npm run test:watch # Vitest (watch mode)
```

## Tech Stack

- **Framework:** Next.js 16 (App Router) + React 19 + TypeScript 5 (strict)
- **Styling:** Tailwind CSS v4 (inline classes, no CSS modules)
- **Database:** Supabase (PostgreSQL) — **dos clientes**: `src/lib/supabase.ts` (anon key, SOLO páginas client-side/browser) y `src/lib/supabase-admin.ts` (`supabaseAdmin`, service_role, TODO el código server-side: API routes, services, crons — desde RLS Fase 1, 2026-07-11). Ver `docs/PLAN-RLS.md`.
- **AI:** Google Gemini 2.0 Flash (`@google/generative-ai`) — temporarily disabled
- **Messaging:** WhatsApp Business API (Meta Cloud API v22.0)
- **Validation:** Zod v4
- **Deploy:** Vercel (serverless/edge)

## Documentación de referencia

> 🧭 **Empezá siempre por `docs/INDEX.md`** — es el hub de navegación con la
> tabla "¿qué doc abro para...?" y el pipeline de actualización (qué docs
> tocar cuando cambias X). Diseñado para que iteraciones futuras
> (humanas o LLM) encuentren contexto sin duplicar.

Este `CLAUDE.md` quedó esbelto a propósito: solo lo esencial inline (commands,
stack, conventions, env vars). Todo el detalle vive en docs específicos:

- **`docs/INDEX.md`** — **HUB DE NAVEGACIÓN.** Tabla de tareas comunes ↔ doc específico, mapa completo de docs, pipeline de actualización (qué docs tocar para cada tipo de cambio), tags útiles para grep, health check.
- **`docs/ARQUITECTURA.md`** — Mapa de archivos: árbol de directorios completo, funciones de `whatsapp.service.ts`, API routes, páginas customer/technician/admin, exportación de resumen Excel.
- **`docs/MAQUINA-DE-ESTADOS.md`** — Cómo se parte el sistema en dos flujos (`es_garantia`), diagramas warranty/particular, payment model, admin pricing gate, customer self-service y la state machine completa de `solicitudes_servicio`.
- **`docs/SUPABASE.md`** — Capa de datos: tablas, columnas JSONB (`triaje_resultado`, `cotizacion`), clientes anon vs service_role, migraciones, RLS por tabla, storage buckets, patrones de query, tablas append-only, CHECK constraints, auth admin, auditoría.
- **`docs/GOTCHAS.md`** — Trampas conocidas. Léelo antes de tocar código sensible.
- **`docs/FLUJO-DESARROLLO.md`** — Ciclo de un cambio (rama → `tsc`/lint/test → dev local → PR → merge = deploy a Vercel), carpetas replicadas en el PC (`baird-app-main` para probar prod en local, `baird-app-backups/*.bundle` como respaldo), reglas con varias sesiones en el mismo repo y rollback. **Léelo antes de hacer push a `main`.**
- **`docs/TARIFAS.md`** — **Doc canónico de tarifas.** MABE garantía (Tipo D + bonos por días + encuesta + recargo weekend + margen Baird 22%) y particular multi-marca (técnico ingresa lo que quiere ganar; sistema multiplica × 1.13 utilidad Baird × 1.19 IVA = × 1.3447; visita de diagnóstico paga $35.000 fijos al técnico — cambio 2026-07-05). Apéndices: marco tributario 2026, pasarelas split-payment, decisión reseller vs marketplace. **Léelo antes de tocar cualquier cálculo de pago**.
- **`docs/PROTOCOLO-VISITA.md`** — **§ Fase 0 implementada 2026-10-22 (confirmación del TÉCNICO):** recordatorio diario de agenda a técnicos (5:15 pm CO, servicios Baird + compromisos propios), "✅ Confirmo" / "❌ No alcanzo" en la card del portal, alerta al equipo a las 8 pm con las visitas de mañana sin confirmar / sin técnico, y "Liberar técnico y reofertar" (reoferta URGENTE) en la ficha admin; **sin liberación automática** por decisión del user. Justificado con datos de incumplimiento de 60 días. Resto del doc (verificación del cliente T-24h / T-2h / llegada / no-show) sigue como **spec parcialmente implementada** (solo migración, `cumple_ta`, recargo weekend y estado `no_show_cliente` existen). Modelo "no-show: nadie paga" con evidencia obligatoria.
- **`docs/FLOWS.md`** — Flujos end-to-end (warranty + particular + side flows), todas las plantillas WhatsApp en contexto, puntos de decisión del cliente verificados línea-por-línea, gaps conocidos, plan de testing manual.
- **`docs/WHATSAPP_TEMPLATES.md`** — Catálogo canónico de las plantillas Meta (el conteo y el status reales salen de `node --env-file=.env.local scripts/upload-templates.mjs --check`; ojo: las 10 versiones bumpeadas por la migración de dominio viven en `scripts/upload-templates-v2.mjs`) + el **proceso obligatorio de cambio**: (1) revisar dónde está documentada → (2) actualizar en `scripts/upload-templates.mjs` + este doc → (3) subir a Meta para aprobación. Backlog de plantillas nuevas con JSON listo. **Léelo antes de tocar cualquier mensaje WhatsApp**.
- **`docs/SEGURIDAD.md`** — Mapa de autenticación y autorización: frontend admin, endpoints API (admin/cliente/cron), tokens UUID, RLS, storage, histórico de incidentes, backlog de hardening.
- **`docs/DAPTA.md`** — Segunda línea de voz IA (llamadas cuando WhatsApp no responde). Fase 0 desplegada pero apagada (`DAPTA_ENABLED=false`). Resume lo operativo; el doc de decisión/fases/costos es `docs/mejoras-futuras/segunda-linea-voz/README.md`.
- **`docs/mejoras-futuras/agente-whatsapp/README.md`** — Agente que contesta la línea de WhatsApp de la API (especificación aprobada 2026-11-24). **Fase 0 construida y apagada** (`AGENTE_WA_ENABLED`): respuesta fija sin IA según quién escribe, una sola vez por conversación, guardado de conversaciones y del anuncio de origen. § 18 dice qué se construyó y en qué se apartó de la especificación; fases con IA sin código. Código en `src/lib/services/agente-wa/`. **Léelo antes de tocar `/api/whatsapp/webhook` o los textos fijos.**
- **`docs/WOMPI.md`** — Pasarela de pagos (decisión 2026-08-18: Wompi única pasarela; Shopify solo repuestos). Anticipo de reserva post-aceptación del técnico, página `/pago/anticipo/{token}`, webhook, tabla `pagos`, reglas de seguridad y puesta en marcha. **Léelo antes de tocar cualquier cobro online**.
- **`docs/FACTURACION.md`** — Facturación y contabilidad: qué documento contable genera cada servicio (FV cliente particular, FV consolidada a MABE, documento soporte del técnico, ledger de pagos Wompi), campos que pide Siigo y gaps, export `tipo: 'facturacion'` en `/admin/liquidaciones`, liquidación quincenal de técnicos, opciones para venderle repuestos al técnico y fases de integración con Siigo. **Léelo antes de tocar liquidaciones o proponer algo de contabilidad**.
- **`docs/PLAN-RLS.md`** — Plan de cierre de la capa de datos (5 fases) + **bitácora de ejecución**: Fase 0, Fase 1 (server → service_role) y Fase 4.1 (cierre de `supervisores`, `llamadas`, `gps_pings`, `solicitud_eventos`, `connection_errors` + writes de `notificaciones`/`repuestos`) aplicadas en prod el 2026-07-11. Fases 2–4.2 pendientes (`tecnicos`, `evidencias_servicio`, `solicitudes_servicio`, `especialidades_tecnico`). **Léelo antes de tocar RLS o policies**.
- **`docs/PLAN-CIERRE-SEGURIDAD-Y-STAGING.md`** — Plan vigente (2026-10-24) para cerrar lo crítico de seguridad **sin romper producción**: evidencia verificada, ventana de cambios (22:00–23:00 Bogotá, lun–jue, con datos de actividad), ficha de impacto / verificación / rollback por cambio, ambiente de pruebas `baird-staging` (kit en `scripts/staging/`), reglas endurecidas de paso a producción (CI + checklist de PR) y bitácora. **Léelo antes de tocar la BD de prod, env vars de Vercel o montar staging.**
- **`docs/GUIA-OPERACION-LOGISTICA.md`** — Guía de operación del panel para operadores no técnicos (logística rol lectura + admin). Es la **única fuente** de la página `/admin/guia`: al cambiar una pantalla, botón, filtro o proceso del admin, actualizar este doc.
- **`docs/TEST_CARGA_MASIVA.md`** — Procedimiento de prueba de `/admin/carga-masiva`: Excel BITÁCORA y PDF de órdenes TALLER MABE (`pdf-orden-mapping.ts`), dedup por orden.
- **`supabase/migrations/README.md`** — Orden de aplicación, verificación SQL, hallazgos del audit + backlog de migraciones.
- **`docs/historico/`** — Snapshots deprecados (FLUJOS-USUARIO v1, COWORK, CONTEXTO, DIAGNOSTIC 2026-04-05). No actualizar.

## Architecture

```
src/app/         # Next.js App Router pages (customer, technician, admin, api)
src/components/  # Reusable UI components
src/lib/         # supabase client, services, utils, constants, validations
src/types/       # Domain types, state machine, constants
legal/           # Legal documents (Baird Service SAS) — .docx
docs/            # Documentación canónica (ver "Documentación de referencia")
supabase/        # Migrations + README
```

Mapa completo de archivos, rutas, páginas y funciones de servicio en `docs/ARQUITECTURA.md`.

## Flujos y estados

El sistema entero se parte en **dos flujos** según el booleano `es_garantia` de cada `solicitud_servicio`: **garantía** (la marca le paga a Baird, tarifa fija por código de complejidad) y **particular / no-garantía** (el cliente le paga a Baird tras aprobar la cotización del técnico). Este campo se fija al crear la solicitud y nunca cambia; toda función de servicio lo chequea para decidir qué camino seguir.

El detalle — "Key Difference", diagramas paso a paso de cada flujo, payment model, admin pricing gate, customer self-service y la state machine completa — está en `docs/MAQUINA-DE-ESTADOS.md`. Para los flujos narrativos con plantillas WhatsApp en contexto, ver `docs/FLOWS.md`.

## Gotchas

Trampas conocidas (Supabase client, atomic acceptance, phone format, WhatsApp 24h window, storage PII, RLS gap, etc.): ver `docs/GOTCHAS.md`. Léelo antes de tocar código sensible.

## WhatsApp Templates

Catálogo canónico de las plantillas Meta aprobadas, parámetros, disparo y el proceso obligatorio de cambio: `docs/WHATSAPP_TEMPLATES.md`. **Antes de tocar cualquier mensaje WhatsApp, lee ese archivo.** Subir nuevas plantillas: `node --env-file=.env.local scripts/upload-templates.mjs`.

## Database & Supabase

Tablas, columnas JSONB, migraciones, RLS, storage buckets, patrones de query, CHECK constraints, auth admin y auditoría: ver `docs/SUPABASE.md` y `supabase/migrations/README.md`.

## Code Conventions

- **Language:** Spanish for domain terms (`solicitud`, `tecnico`, `ciudad_pueblo`), English for technical terms
- **Phone format:** Hay drift histórico. `tecnicos.whatsapp` se guarda como dígitos puros (`573134951164`) vía `phoneToDigits` en `/registro`. `solicitudes_servicio.cliente_telefono` se guardaba en formato pipe (`57|3134951164`) sin normalizar — fixado el 2026-05-13. Desde la migración `20260513_normalizar_telefonos.sql`, **ambas columnas pasan por un trigger BD `normalizar_telefono_co()`** que limpia `+`, espacios, guiones, pipe y asegura prefijo `57` para móviles colombianos. **Para enviar a Meta, usar siempre `phoneToDigits()`** (o `formatearTelefono`, alias del mismo). Si tocas el algoritmo de normalización, sincroniza el código TS (`src/lib/utils/phone.ts`) con la función SQL (`supabase/migrations/20260513_normalizar_telefonos.sql`). Detección de drift: `isMobileColombiano(digits)` retorna `true` solo si matchea `573XXXXXXXXX` — `enviarPlantilla` ya emite warn si el destino no es móvil válido.
- **Components:** PascalCase filenames. `'use client'` directive where needed.
- **Hooks:** camelCase with `use` prefix
- **Services:** camelCase + `.service.ts` suffix
- **Constants:** SCREAMING_SNAKE_CASE
- **Flow branching:** Always use `sol.es_garantia` to determine which flow to follow. Never hardcode state transitions without checking this field.

## Environment Variables

```
NEXT_PUBLIC_SUPABASE_URL          # Supabase project URL
NEXT_PUBLIC_SUPABASE_ANON_KEY     # Supabase anon key (public) — browser / páginas client-side
SUPABASE_SERVICE_ROLE_KEY         # OBLIGATORIA — service_role para TODO el server-side (src/lib/supabase-admin.ts
                                  # lanza si falta; ~35 rutas API/services la usan desde RLS Fase 1, 2026-07-11).
                                  # Nunca con prefijo NEXT_PUBLIC. Ver docs/PLAN-RLS.md.
GEMINI_API_KEY                    # Google Generative AI
WHATSAPP_API_TOKEN                # Meta WhatsApp Business permanent token
WHATSAPP_PHONE_ID                 # WhatsApp phone number ID (1148716061648720)
WHATSAPP_WEBHOOK_VERIFY_TOKEN     # Webhook handshake token
WHATSAPP_WEBHOOK_SECRET           # App Secret for HMAC verification
NEXT_PUBLIC_APP_URL               # Base URL (https://lineablanca.bairdservice.com)
                                  # baird-app.vercel.app sigue vivo como alias del mismo deployment
                                  # (red de seguridad post-cutover 2026-05-23 — ver docs/mejoras-futuras/migracion-dominio/runbook-cutover-2026-05-23.md)
WHATSAPP_ALERT_PHONE              # OPCIONAL — número (digits con país) que recibe una alerta
                                  # por cada mensaje entrante al webhook (default 573153019192).
                                  # Mensaje libre: requiere ventana de 24h abierta con la línea.
BAIRD_TEST_PHONE_WHITELIST        # OPCIONAL — CSV de digits con país (p.ej. "573134951164").
                                  # Si está definida, las primitivas WhatsApp omiten cualquier
                                  # envío a un número fuera de la lista. Útil en dev para no
                                  # alertar a técnicos reales. Vacío/no definido = comportamiento
                                  # normal (envía a todos). La 2ª línea de voz (Dapta) reusa
                                  # esta misma whitelist vía isPhoneAllowed.
NEXT_PUBLIC_EVIDENCIA_VIDEO_MAX_MB # OPCIONAL — tope por video de evidencia en MB (default 50 = "Global file size
                                  # limit" que hoy tiene el proyecto en Supabase). Para subirlo (proyecto en Pro
                                  # desde 2026-10-29): (1) apagar el spend cap de la organización (si no, el panel
                                  # no deja pasar el límite), (2) Supabase → Storage → Settings → "Global file size
                                  # limit" ≥ el valor (sugerido 500 MB), (3) esta env en Vercel, (4) redeploy.
                                  # Los archivos > 6 MB suben por TUS reanudable. Ver docs/GOTCHAS.md.
NEXT_PUBLIC_EVIDENCIA_MAX_ARCHIVOS # OPCIONAL — archivos por formulario del técnico (diagnóstico / completar;
                                  # el admin usa el mayor entre 30 y este valor). Default 30, rango 5–100.
                                  # El límite real es el storage del proyecto Supabase (docs/GOTCHAS.md).
AGENDA_TECNICOS_ENABLED           # OPCIONAL — 'false' apaga los crons /api/cron/agenda-tecnicos (recordatorio
                                  # diario de agenda a técnicos, 5:15 pm CO) y /api/cron/alerta-visitas (alerta
                                  # al equipo 8 pm CO con visitas de mañana sin confirmar). Default: encendido.
                                  # Ver docs/PROTOCOLO-VISITA.md § Fase 0.

# Agente de WhatsApp — fase 0, respuesta fija sin IA. Ver docs/mejoras-futuras/agente-whatsapp/README.md § 18.
AGENTE_WA_ENABLED                 # OPCIONAL — interruptor general. SOLO 'true' lo enciende. Apagado o sin definir
                                  # (default) el webhook de WhatsApp se comporta exactamente como antes del agente:
                                  # no clasifica, no guarda y no responde (hay test). Antes de encenderlo hay que
                                  # aplicar la migración 20261124_agente_wa_conversaciones.sql; sin ella el agente
                                  # loguea el error y no responde (el 200 a Meta y la alerta salen igual).
AGENTE_WA_MODO                    # OPCIONAL — 'fijo' (default) = respuesta fija sin IA. Es el único modo que existe:
                                  # cualquier otro valor ('ia' queda reservado para la fase 1) cae a 'fijo' con warning.
AGENTE_WA_WHITELIST               # OPCIONAL — CSV de teléfonos (digits con país) a los que el agente SÍ atiende
                                  # (guardar + responder) durante la prueba. Vacío/no definido = todos. Los números
                                  # fuera de la lista siguen por el camino de siempre, sin tocar la base. Además el
                                  # envío respeta BAIRD_TEST_PHONE_WHITELIST vía isPhoneAllowed.
AGENTE_WA_ALERTAR_TODO            # OPCIONAL — default 'true': se mantiene la alerta a WHATSAPP_ALERT_PHONE por cada
                                  # mensaje entrante, como hoy. 'false' en modo fijo quita la alerta SOLO de
                                  # supervisores, números internos y reintentos de Meta; clientes y técnicos siguen
                                  # alertando (la fase 0 no tiene escalamiento ni bandeja) y si el turno falla se alerta.
AGENTE_WA_INTERNOS                # OPCIONAL — CSV de teléfonos del equipo a los que el agente nunca les responde.
                                  # WHATSAPP_ALERT_PHONE y la línea de atención (WHATSAPP_ATENCION) ya son internos.

# Admin, cron, mapas y analítica
ADMIN_EMAILS                      # CSV de emails admin (server). Default jdguerron@bairdservice.com. Ver docs/SEGURIDAD.md.
NEXT_PUBLIC_ADMIN_EMAILS          # Mismo CSV para el cliente (login + guard del layout /admin).
LECTURA_EMAILS                    # CSV de emails con rol LECTURA (logística): entran al mismo panel admin
                                  # pero no pueden modificar nada (server rechaza escrituras + guard de
                                  # fetch en el navegador). Default logistica@encompasslatam.com.
NEXT_PUBLIC_LECTURA_EMAILS        # Mismo CSV para el cliente. Ver docs/SEGURIDAD.md § "Rol lectura".
CRON_SECRET                       # Bearer que exigen /api/cron/* (src/lib/auth/cron.ts) y /api/test-whatsapp.
                                  # Debe ser el MISMO valor que Supabase Vault `cron_secret` (lo usa el job
                                  # pg_cron wompi-conciliar-5min). Sin ella los crons quedan ABIERTOS (warning).
ENABLE_TEST_ENDPOINTS             # 'true' habilita /api/test-whatsapp en prod (default apagado).
GOOGLE_MAPS_API_KEY               # Geocoding de direcciones para /admin/mapa (geocoding.service.ts).
NEXT_PUBLIC_GA_MEASUREMENT_ID     # OPCIONAL — GA4 "Baird1" (default G-DXSC4J9RGF hardcodeado).
NEXT_PUBLIC_GA_LINEABLANCA_ID     # OPCIONAL — 2ª propiedad GA4 "Línea Blanca" (default G-ZPGP3D68XP); recibe lo mismo.
NEXT_PUBLIC_GOOGLE_ADS_LEAD_LABEL # OPCIONAL — label de conversión Ads (default hardcodeado en googleAds.ts).
NEXT_PUBLIC_ADS_ENHANCED_CONVERSIONS # OPCIONAL — 'true' manda el teléfono hasheado con la conversión de Ads.
                                  # Default apagado: encender SOLO tras actualizar la política de privacidad.
NEXT_PUBLIC_ANALYTICS_HOSTS       # OPCIONAL — CSV de hosts donde carga GA4/Ads (default lineablanca.bairdservice.com;
                                  # previews de Vercel y localhost no miden). 'localhost' en .env.local para probar.
                                  # Analítica completa (rutas medidas, eventos, origen del lead): docs/ARQUITECTURA.md § Analítica.

# Wompi — pasarela de pagos (anticipo de reserva + recaudo online). Ver docs/WOMPI.md.
WOMPI_PUBLIC_KEY                  # pub_prod_… / pub_test_… (test → sandbox automático)
WOMPI_INTEGRITY_SECRET            # Firma SHA-256 del Web Checkout (Sensitive)
WOMPI_EVENTS_SECRET               # Verificación del webhook /api/wompi/webhook (Sensitive)
WOMPI_PRIVATE_KEY                 # Conciliación por cron /api/cron/wompi-conciliar (consulta por
                                  # referencia) + Bearer en consultarTransaccion. Sin ella el cron
                                  # es no-op. Necesaria porque la URL de eventos de Wompi la ocupa
                                  # Shopify/Conexa y el webhook nunca llega (2026-10-11, docs/WOMPI.md).
                                  # Sin PUBLIC_KEY + INTEGRITY_SECRET todo Wompi es no-op
                                  # (kill-switch, mismo patrón que Dapta).

# Resend — correos transaccionales (correo de facturación al completar servicio).
RESEND_API_KEY                    # API key de Resend. Ausente = correos no-op (kill-switch).
FACTURACION_EMAIL                 # Destino del correo de facturación al completar
                                  # (default logistica@encompasslatam.com)
EMAIL_FROM                        # Remitente verificado en Resend
                                  # (default "Baird Service <facturacion@bairdservice.com>")

# Facturación — ver docs/FACTURACION.md
SIIGO_USERNAME                    # Usuario de la API de Siigo (mismo que usa el skill siigo-tools /
SIIGO_ACCESS_KEY                  # credentials.env). Sin ambas, POST /api/admin/siigo-cotizacion responde 503
                                  # (kill-switch). Se obtienen en Siigo Nube → Configuración → Integraciones / API.
SIIGO_PARTNER_ID                  # OPCIONAL — header Partner-Id, solo letras/números (default BairdApp)
SIIGO_SELLER_ID                   # OPCIONAL — vendedor de la cotización (default 808 = Henry Mosquera)
SIIGO_COTIZACION_DOC_ID           # OPCIONAL — id del tipo de comprobante "Cotización"; si falta usa el primer type=C
FACTURACION_MABE_NIT              # OPCIONAL — NIT de la marca a la que se factura la garantía (hoja "FV MABE")
FACTURACION_MABE_NOMBRE           # OPCIONAL — razón social (default "MABE COLOMBIA S.A.S.")

# Dapta — segunda línea de voz IA (llamadas automatizadas). Ver docs/DAPTA.md.
DAPTA_ENABLED                     # Kill-switch global: 'true' habilita disparar llamadas. Default off.
DAPTA_PUBLIC_ROUTE_URL            # Public Route URL del Flow de Dapta (POST con variables + metadata)
DAPTA_WEBHOOK_SECRET              # Secreto para verificar firma HMAC / token del webhook POST-CALL
DAPTA_MAX_INTENTOS                # Tope de llamadas por solicitud (default 2)
DAPTA_REINTENTO_COOLDOWN_HORAS    # Horas entre reintentos a la misma solicitud (default 4)
DAPTA_HORARIO_INICIO              # Hora hábil inicio, TZ America/Bogota 0–23 (default 8)
DAPTA_HORARIO_FIN                 # Hora hábil fin, TZ America/Bogota 0–23 (default 19)
# RESERVADAS (Fase 1 del plan de voz) — hoy NINGÚN código las lee (auditoría 2026-10-07):
DAPTA_SILENCIO_AGENDAR_HORAS      # Silencio WhatsApp antes de escalar — agendar (default 12)
DAPTA_SILENCIO_CIERRE_HORAS       # Silencio WhatsApp antes de escalar — cierre (default 24)
DAPTA_SILENCIO_COTIZACION_HORAS   # Silencio WhatsApp antes de escalar — cotización (default 24)
DAPTA_SILENCIO_REPUESTO_HORAS     # Silencio WhatsApp antes de escalar — repuesto (default 24)
```

## Testing

Vitest con **71 archivos de test (1009 casos) en `src/__tests__/`** (utils, validations, services, lib/wompi, pdf, api; conteo 2026-11-24). `npm test` corre todo en ~3 s. Un fallo SÍ es regresión (verificado 2026-10-19). Tests nuevos van en `src/__tests__/<area>/`. Ciclo completo (rama → `tsc`/lint/test → dev → PR → merge = deploy), réplica `baird-app-main` y respaldo: `docs/FLUJO-DESARROLLO.md`.

## Legal Framework

**Fuente vigente (desde 2026-10-09): las páginas públicas** `/terminos` (`TYC_VERSION` en `src/types/solicitud.ts`), `/politica-privacidad` (`PRIVACIDAD_VERSION`) y `/contrato-tecnico` (`CONTRATO_TECNICO_VERSION`), ajustadas a los dictámenes del Centro Jurídico Internacional (órdenes 492185/492186/458593). Datos de la empresa (razón social, NIT, domicilio, correos) en `src/lib/constants/legal.ts`. Los `.docx` de `legal/` son el borrador original (2026-04-13) y están **desactualizados** — `legal/README.md` lo advierte. Al cambiar el texto de una política, sube su versión: la versión aceptada se persiste (`solicitudes_servicio.tyc_version`, `tecnicos.tyc_version/datos_version/contrato_firmado_version`).

- **Entity:** Baird Service S.A.S., NIT 830.024.646-2, Carrera 80C # 24D-74, Bogotá D.C. (en `legal.ts`; el footer de la home lo muestra por Ley 1480 art. 50).
- **Technician onboarding:** `/registro` exige aceptar T&C + autorizar datos (se guarda versión y fecha). El contrato de prestación de servicios se **firma en físico**: imprimir `/contrato-tecnico`, recoger firma y documentos, y el admin lo marca en `/admin/tecnicos/[id]` (`contrato_firmado`, requisito para verificar) y sube la copia escaneada al bucket privado `tecnicos-contratos`.
- **Platform role:** Marketplace intermediary — NOT the service provider. Critical for liability.
- **Data protection:** Ley 1581 de 2012 + Decreto 1377 de 2013.
- **Technician relationship:** Independent contractor (contrato de prestacion de servicios), NOT employment.
- **Data processors:** Supabase (AWS), Meta/WhatsApp, Google (Gemini AI), Vercel — documented as international data transfers.
- **Dispute resolution:** Service disputes go through `en_disputa` state with evidence review before escalation.

## Current Status

MVP deployed on Vercel with full dual-flow lifecycle — both warranty and non-warranty flows operational end-to-end. WhatsApp Cloud API v22.0 operational with permanent System User token and own number (+57 313 4951164); plantillas Meta: 51 definiciones en `scripts/upload-templates.mjs` + 10 versiones vigentes en `scripts/upload-templates-v2.mjs` (el código envía ~43 distintas; status real con `--check`, catálogo en `docs/WHATSAPP_TEMPLATES.md`). Supervisores con avisos por cambio de estado + resumen semanal PDF (manual, cron pendiente). Particular con auto-agendamiento (2026-07-06): `/api/solicitar` confirma la opción 1 del formulario y notifica técnicos inline — `pendiente_horario` solo persiste en garantía o si ambas opciones quedaron sin cupo (ver `docs/MAQUINA-DE-ESTADOS.md` y `docs/FLOWS.md`). Segunda línea de voz IA en Fase 0 apagada (`docs/DAPTA.md`). RLS (Fase 1 + 4.1 aplicadas 2026-07-11, ver `docs/PLAN-RLS.md`): todo el server-side escribe con service_role; `supervisores`, `llamadas`, `gps_pings`, `solicitud_eventos`, `connection_errors` y `pagos` cerradas al anon; `notificaciones_whatsapp` y `repuestos_pendientes` solo SELECT anon. Sigue **off** en `solicitudes_servicio` y `especialidades_tecnico`, y `tecnicos`/`evidencias_servicio` conservan writes anon (`/registro` y evidencias client-side) — Fases 2–4.2 pendientes. Admin de solicitudes con filtro "Sin técnico" + reenvío masivo de la oferta a técnicos (2026-10-07). Reservas incumplidas (2026-10-19): `/admin/incumplidos` + KPI "Sin atender" en `/admin` muestran las visitas con `fecha_visita_at` vencida que no se atendieron el día reservado (sin atender / sin técnico / atendidas tarde) y el cumplimiento por técnico; evidencia = ping GPS, diagnóstico o cierre el mismo día CO (`GET /api/admin/incumplidos`, `incumplidos.service.ts`). Priorización de incumplidos (EN PROD 2026-10-21, bc0da74): la lista sale ordenada por reagendamientos (máximo entre `reagendamientos_count` y los eventos de reagendamiento) y días desde la solicitud, con nivel alta/media/baja (`PRIORIDAD_UMBRALES`). Serviplus en diagnóstico (EN PROD 2026-10-21, bc0da74): en "Productos necesarios" del diagnóstico del técnico, para MABE/GE/Centrales hay un bloque destacado con botón al buscador de partes `visualizador.serviplus.com.mx/proce/search.html` y link secundario al despiece por modelo (`ProductosNecesariosForm`). Legal v2026.10.16 (2026-10-16: correo de atención y de datos personales → baird@bairdservice.com; base v2026.10.09 del 2026-10-09): T&C y privacidad alineados a dictámenes CJI, `/contrato-tecnico` imprimible firmado en físico, gate `contrato_firmado` para verificar técnicos y copia escaneada en bucket privado `tecnicos-contratos` (migraciones `20261009_*` aplicadas). Wompi activo en prod (anticipo, abono y saldo). Desde 2026-10-11: etiqueta de etapa de pago en admin/técnico/supervisor, avisos de cada cobro a cliente + técnico + equipo, conciliación por cron (requiere `WOMPI_PRIVATE_KEY`) y tarifa fija sin cotización en Mantenimiento/Cambio de filtro — ver `docs/WOMPI.md`. Devoluciones desde el admin (2026-10-21; EN PROD 2026-10-22 vía PR jdguerron-lgtm/baird-app#5, sin migración; instructivo admin/cliente en `docs/DEVOLUCIONES.md`): la ficha lista el ledger de pagos online (`GET /api/admin/pagos`) y cada pago aprobado se puede devolver con "↩️ Devolver por Wompi" (`POST /api/admin/pagos/devolver` → reembolso V2 `POST /v1/refunds`, cualquier método, con fallback a `/void` si es tarjeta; requiere `WOMPI_PRIVATE_KEY`) o dejar constancia de una devolución manual; la misma fila de `pagos` pasa a `VOIDED`, se limpia el guard `{tipo}_pagado_at` y el cliente recibe `devolucion_confirmada_cliente_v1` (subida a Meta 2026-10-21 — verificar APPROVED con `--check`) — ver `docs/WOMPI.md` § Devoluciones `[pagos]`. Agenda del técnico (2026-10-11): cupo por técnico de 5 servicios por franja desde 2026-10-12 (`MAX_SERVICIOS_TECNICO_POR_FRANJA`, era 3; el cupo global `MAX_RESERVAS_POR_FRANJA` subió 2→3→5 para que sea alcanzable) y calendario semanal `/tecnico/{token}/agenda` con servicios Baird + compromisos externos (`agenda_tecnico_bloqueos`, migración `20261011_agenda_tecnico_bloqueos.sql` ya en la BD) que cuentan contra el cupo al aceptar — ver `docs/GOTCHAS.md`. Receptor del servicio (2026-10-13, en prod 2026-10-16, migración `20261013_receptor_servicio.sql` aplicada 2026-10-14): el técnico registra al comenzar el diagnóstico (y en completar, para tarifa fija) a la persona que recibe cuando no es el titular; recibe `receptor_bienvenida_v1` (APPROVED 2026-10-15), acepta T&C en `/receptor/{token}` y desde ahí se le espejan todas las plantillas post-diagnóstico al cliente, cobros incluidos (`enviarPlantillaCliente`); privacidad v2026.10.13 — ver `docs/FLOWS.md` § Receptor. Equipo que visita / auxiliares (2026-10-13, en prod 2026-10-16, migración `20261013_tecnico_auxiliares.sql` aplicada 2026-10-14): el técnico registra a sus auxiliares en `/tecnico/{token}/equipo` (foto + documento obligatorios, autorización de datos), Baird los verifica en `/admin/tecnicos/[id]` y solo los verificados llegan al cliente — en el parámetro del nombre de `tecnico_asignado_*` (sin plantilla nueva), en el PNG del carnet (`?aux=`), en `/servicio/{token}` § "Quién te visita", receptor y supervisor; el técnico ajusta por servicio desde la card ("¿Quién va?") y el cliente recibe `equipo_servicio_actualizado_v1` (APPROVED 2026-10-15) — ver `docs/FLOWS.md` § Equipo. Técnico de preferencia (en prod 2026-10-16, migración `20261015_tecnico_preferido.sql` aplicada 2026-10-15): el cliente puede elegir en `/solicitar` a uno de los técnicos verificados y `visible_para_cliente` que cubren su ciudad + tipo de equipo (`GET /api/tecnicos-disponibles`, `TecnicoPreferidoSelector`); la primera oferta va solo a él y los reenvíos del admin a todos; Henry Mosquera, Juan David Guerrón y Lynn Mari Bonilla (auxiliar de Néstor con perfil propio) quedan ocultos del selector (toggle en `/admin/tecnicos/[id]`) — ver `docs/GOTCHAS.md`. Desde 2026-10-22 (SIN desplegar): el selector arranca con el check "Sin preferencia de técnico" marcado y la lista oculta, solo existe en particular (en garantía el servidor ignora el id), y el admin puede **dirigir la oferta a un solo técnico** desde la ficha ("Enviar a: Solo a X — invitación prioritaria" → `POST /api/whatsapp/notify { soloTecnicoId }`, candidatos de `GET /api/admin/candidatos-oferta` incluyendo perfiles ocultos): le llega solo a él con prefijo "⭐ PRIORIDAD PARA TI", sin asignarlo (acepta con su token) y con evento `nota_admin` `payload.origen='oferta_dirigida'`; si no responde, "Todos los candidatos" reabre la oferta. Códigos de descuento (2026-10-19; migración `20261019_codigos_descuento.sql` aplicada en prod 2026-10-20, código SIN desplegar): el cliente particular escribe un código en `/solicitar` (`CodigoDescuentoInput` + `GET /api/descuentos/validar`; `/api/solicitar` revalida y guarda snapshot `descuento_codigo/tipo/valor`), el descuento (% del total o valor fijo) se resta **solo en el saldo final** (`descuentoClienteParaCobro` → `calcularMontoSaldo` `[pagos]`), Baird lo asume (pago al técnico intacto), tope en lo que falta por pagar; admin en `/admin/descuentos` (tabla `codigos_descuento`) — reglas en `docs/TARIFAS.md` § "Códigos de descuento". Evidencia ampliada (2026-10-20, en prod; 2026-10-24 topes 20 / 20 / 30 y video por env; **2026-10-29, SIN desplegar: 30 / 30 / 30 vía `NEXT_PUBLIC_EVIDENCIA_MAX_ARCHIVOS`, fotos a JPEG 0.85, subida EN SEGUNDO PLANO al elegir cada archivo** — `ColaSubida`/`useColaSubida` con carriles miniatura 1 / compresión 1 / subida 3, tiles con ✓ / barra / Reintentar, al enviar solo se espera lo que falte —, **compresión con decodificación reducida** (`leerDimensionesImagen` + `createImageBitmap` con `resizeWidth/Height`: arregla la galería de Android con originales de 50–108 MP) y **subida reanudable TUS** (`tus-js-client`, host directo de Storage) para archivos > 6 MB; proyecto en **Supabase Pro** desde 2026-10-29 pero el límite global sigue en 50 MB hasta apagar el spend cap y subirlo en el panel): fotos a 4000 px (tope 20 MB), 30 archivos en diagnóstico, 30 en completar y 30 por carga del admin (video 50 MB c/u por defecto = techo plan Free de Supabase, configurable con `NEXT_PUBLIC_EVIDENCIA_VIDEO_MAX_MB` una vez el proyecto pase a Supabase Pro; el plan Pro de Vercel no cambia nada porque los archivos no pasan por Vercel; videos largos en varios clips; **subida con progreso real, corte por inactividad y reintentos** vía `subida-evidencia.ts` + miniaturas de 320 px en las vistas previas, porque a varios técnicos "se les quedaba pensando" al subir de la biblioteca), galerías admin/supervisor/cotización reproducen video (`MediaEvidencia`), y el admin sube evidencia adicional (fotos/videos/PDF, hasta 20 por carga) en `/admin/solicitudes/[id]` → `POST /api/admin/evidencias` (evento `nota_admin` con `payload.origen='evidencia_admin'`) — ver `docs/GOTCHAS.md`. Supervisión diaria + filtros admin (2026-10-20; EN PROD 2026-10-21 vía PR jdguerron-lgtm/baird-app#3; migración `20261020_supervisor_resumenes.sql` aplicada 2026-10-21; plantilla `supervisor_resumen_diario_v1` subida a Meta 2026-10-21 — verificar APPROVED con `--check`): `/admin/solicitudes` filtra por técnico asignado y tiene el chip "🔩 Pendientes por repuesto" (estados de repuesto + SKU/descripción de `repuestos_pendientes` bajo el estado); cron diario `GET /api/cron/resumen-movimientos` (`vercel.json`, 22:00 UTC = 5 pm Bogotá) manda a cada supervisor activo un TEXTO con los cambios de estado del día de SOLO sus servicios (`solicitudEnAlcance`), repuesto en espera incluido, con fallback a la plantilla cuando la ventana 24h está cerrada y bitácora en `supervisor_resumenes` — ver `docs/FLOWS.md` § Supervisores. "Cerrar para abrir después" (2026-10-22, SIN desplegar): el resumen marca con ⏸️ (sección al inicio + línea en el bloque + conteo) toda garantía agendada con la visita a más de 4 días del día del agendamiento (`DIAS_AGENDA_CERRAR_PARA_ABRIR`), reagendamientos del admin incluidos, para que el supervisor MABE cierre la orden y la reabra cerca de la fecha. Guía de operación en el admin (2026-10-22, SIN desplegar): `docs/GUIA-OPERACION-LOGISTICA.md` (paso a paso para logística: roles, estados, lista y ficha, garantía vs particular, repuestos, incumplidos, cobros/devoluciones, facturación y cierre quincenal, fallas frecuentes, glosario) se renderiza en `/admin/guia` (ítem 📘 Guía, admin + rol lectura) con `GuiaViewer` (react-markdown + remark-gfm, índice lateral y buscador); el `.md` se incluye en el bundle de Vercel con `outputFileTracingIncludes`. Reparto escalonado de ofertas (EN PROD 2026-10-22 vía PR jdguerron-lgtm/baird-app#2; migración `20261019_reparto_escalonado.sql` aplicada el mismo día): en la primera oferta de cada solicitud (= sin filas previas en `notificaciones_whatsapp`) los técnicos con menos de `max_servicios_semana` (3) servicios aceptados en 7 días la reciben primero y, si nadie acepta en `minutos_ventaja` (10), el job pg_cron `oferta-escalonada-1min` → `GET /api/cron/oferta-escalonada` la abre al resto; con técnico de preferencia va solo a él y también se abre al resto tras ese tiempo; reenvíos del admin a todos. Configurable/apagable en `/admin/reparto` (tabla `config_reparto`) — ver `docs/GOTCHAS.md`. Bonos garantía (2026-10-24, `src/lib/utils/bono-garantia.ts` = única regla para liquidación, finanzas, ficha admin y portal técnico): días de solución descuentan la pausa por repuesto desde el diagnóstico hasta que se recibe en el sistema (`repuesto_recibido_at`) o hasta la salida del ciclo (`mapaFinPausaRepuesto` sobre `solicitud_eventos`), pausa abierta si sigue esperando; recargo finde/festivo por **trabajo real** (diagnóstico o cierre en sáb/dom/festivo — antes se leía `recargo_weekend_aplicado`, que en garantía nunca se escribe, así que no se liquidaba); la ficha admin muestra la tira compacta `BonoGarantiaResumen` (TA, días, pausa, finde, encuesta) y el export de liquidaciones suma la columna "Pausa repuesto (días)" — ver `docs/TARIFAS.md` § Garantía MABE. Receptor compacto (2026-10-24): en Diagnóstico y Completar el bloque "¿Quién recibe?" es compacto, default el titular, campos nombre + celular solo con "Otra persona", relación opcional (NULL) y sin casilla de consentimiento (`ReceptorServicio`, `validarReceptor`). Repuesto desde el portal del técnico (EN PROD 2026-10-24 vía PR jdguerron-lgtm/baird-app#13, sin migración): la card muestra "📦 Llegó el repuesto" junto a "📞 Llamar" en `esperando_repuesto`/`repuesto_en_camino` (`POST /api/tecnico/repuesto-recibido` → `marcarRepuestoRecibidoPorTecnico`, mismos efectos que el supervisor, evento actor `tecnico`) y esperar un repuesto **ya no bloquea "Completar servicio"** en los tres estados de repuesto (`ESTADOS_REPUESTO_COMPLETABLES`; `/api/completar-servicio` recibe `estadoPrevio` y cierra los `repuestos_pendientes`) — ver `docs/FLOWS.md` § 6b. Seguimiento de facturación (2026-10-22, PR pendiente; migración `20261022_facturacion_estado.sql` SIN aplicar en prod): cada servicio completado tiene `facturacion_estado` pendiente/facturada/no_aplica + N° de FV, que se marca desde el bloque 🧾 de `/admin/solicitudes/[id]` (`POST /api/admin/facturacion-estado`, **única escritura permitida al rol lectura/logística**), se filtra en `/admin/solicitudes` (chip "🧾 Sin facturar" + selector Facturación), suma el KPI "Sin facturar" en `/admin` y sale como columna "Facturación" en los exports de liquidaciones — ver `docs/FACTURACION.md` § 11. Medición GA4/Ads + origen del lead (2026-10-24, migración `20261024_solicitudes_origen.sql` aplicada): sin analítica en portales internos (`/admin`, `/tecnico`, `/aceptar`, `/supervisor`), URLs con token saneadas, `solicitudes_servicio.origen` (gclid/utm/referrer + canal), conversión de Ads con `transaction_id`/valor y eventos del embudo (`form_start`, `whatsapp_click`, `cta_click`, `sign_up`, …); `purchase` en pausa (no tocar pagos) — ver `docs/ARQUITECTURA.md` § Analítica y `docs/mejoras-futuras/seo-conversion-analitica/`. Cambio manual de técnico + bloqueo por flujo + penalización (2026-10-26, SIN desplegar; migración `20261026_restricciones_penalizacion_tecnicos.sql` SIN aplicar, todo fail-soft): "🔁 Cambiar técnico" en la ficha admin (`POST /api/admin/cambiar-tecnico` → `reasignarTecnicoManual`, reusa `avisarAsignacionTecnico` extraído de `procesarAceptacion`), bloqueo "no recibe garantías / particulares" en `/admin/tecnicos/[id]` y retraso de 5 min por incumplimiento en las ofertas (`oferta_pendientes` + cron oferta-escalonada, config en `/admin/reparto`) — ver `docs/PROTOCOLO-VISITA.md`. Anticipo solo con técnico asignado (2026-10-29, SIN desplegar, `[pagos]`): `/solicitar` ya no ofrece pagar (tarjeta de precio "Hoy pagas $0" + aviso en la pantalla de éxito para todo particular), la home y `/terminos` (TYC v2026.10.29) dicen que el anticipo del 50 % se pide cuando un técnico acepta, `/pago/anticipo/{token}` responde "Aún no tienes técnico asignado" si `tecnico_asignado_id` está vacío y se retiró `URL_PAGO_ANTICIPO_DIAGNOSTICO` (Shopify); el único camino es `pago_anticipo_cliente_v2` desde `avisarAsignacionTecnico` — ver `docs/WOMPI.md`. Clientes y órdenes duplicadas (EN PROD 2026-10-29 vía PR jdguerron-lgtm/baird-app#31, c1e5f29, sin migración): `/admin/clientes` agrupa órdenes por `cliente_telefono`, marca posibles duplicados (mismo teléfono + mismo equipo abiertas, o mismo número de orden ≤ 30 días; regla única `clientes-duplicados.ts`), etiqueta 🔁 en `/admin/solicitudes`, aviso en la ficha y "Cancelar como duplicado" (`POST /api/admin/cancelar-duplicado`, sin mensaje al cliente, aviso al técnico, bloquea si hay pago) — ver `docs/GOTCHAS.md`; Fases 2 (retener oferta al crear) y 3 (actualizar N° de orden) pendientes. Cotización enviada al cliente en la ficha (2026-10-29, PR jdguerron-lgtm/baird-app#34 SIN merge): bloque `CotizacionClienteResumen` con lo que vio el cliente en `/cotizacion/{token}` + aprobada/rechazada + cambios de valor. Agente de WhatsApp fase 0 (2026-11-24, **en rama, SIN desplegar, apagado por defecto**; migración `20261124_agente_wa_conversaciones.sql` SIN aplicar): con `AGENTE_WA_ENABLED=true` el webhook, además de la alerta de siempre, programa con `after()` un turno que clasifica al remitente por teléfono (interno / supervisor / técnico / cliente con servicio / cliente nuevo), guarda la conversación (`wa_conversaciones`, `wa_mensajes`, dedupe por `wamid`) y el `referral` del anuncio, y envía una respuesta fija sin IA una sola vez por conversación (enlace a `/solicitar` con UTM de canal `whatsapp` o `meta_ads`, a `/servicio/{cliente_token}` o a `/tecnico/{portal_token}`); supervisores e internos no reciben nada; `AGENTE_WA_WHITELIST` para probar con números propios — ver `docs/mejoras-futuras/agente-whatsapp/README.md` § 18 y `docs/GOTCHAS.md`. See TODO.md for full roadmap.
