# Plantillas WhatsApp — Baird Service

> Documento canónico de TODAS las plantillas WhatsApp del proyecto.
> Última actualización: 2026-10-21 (nueva `supervisor_resumen_diario_v1` — fallback del resumen diario de movimientos a supervisores, que sale primero como TEXTO LIBRE desde el cron `/api/cron/resumen-movimientos`; **subida a Meta 2026-10-21, status PENDING**, id `1730469008061928`). Anterior: 2026-10-15 (nueva `tecnico_portal_v1` — link personal al portal del técnico, envío manual con `scripts/enviar-portal-tecnicos.mjs`). Anterior: 2026-10-13 (nueva `receptor_bienvenida_v1` — link de aceptación para la persona que recibe el servicio cuando no es el titular; APPROVED 2026-10-15 junto con `equipo_servicio_actualizado_v1`). Anterior: 2026-10-08 (nueva `tecnico_actualizar_perfil_v1` — pide al técnico completar gasodomésticos y certificaciones desde su portal; botón URL dinámico al final de la URL). Anterior: 2026-07-11 (`supervisor_actualizaciones_v1`).

> 🆕 **Cambios 2026-06-24 (resumen semanal → supervisores):** nueva plantilla **`resumen_semanal_supervisores_v1`** (UTILITY, **header de DOCUMENTO/PDF**, sin botón), **pendiente de aprobación Meta** (subida 2026-06-24, id `1321576059565776`). Es la **primera plantilla del proyecto con header de documento**: el PDF real se adjunta en el **envío** como `header.document.link` (URL pública del Storage, bucket `evidencias-servicio/informes/`); para **crearla** en Meta se sube una *muestra* vía Resumable Upload API y se inyecta el `header_handle` al vuelo desde el campo privado `_sampleDoc` (ver `getHeaderHandle`/`uploadOne` en `scripts/upload-templates.mjs`). Params: `{{1}}`=nombre supervisor, `{{2}}`=semana/corte. El PDF lo genera `scripts/resumen-semanal-pdf.py` y el envío (solo a supervisores `activo=true`) lo hace `scripts/enviar-resumen-supervisores.mjs`. Funciona fuera de la ventana 24h. Pendiente: automatizar semanal (cron/endpoint).

> 🆕 **Cambios 2026-06-19:** TODOS los mensajes de actualización del flujo **garantía** (supervisor, técnico y cliente) ahora incluyen el **No. de garantía** (`numero_serie_factura`), anexado al parámetro `equipo`: `"Nevera Mabe · Garantía 9415091231"`. Implementado con el helper `equipoConGarantia(sol)` en `whatsapp.service.ts` — **sin re-aprobar plantillas en Meta** (el número viaja dentro de un parámetro que las plantillas ya tienen). En **particular** los mensajes quedan igual (solo `"Nevera Mabe"`). NO se aplica a `esperando_repuesto_tecnico_v1` ni a `supervisor_repuesto_garantia_v1`, que ya llevan el número en su propia línea (se evita duplicarlo).

> 🆕 **Cambios 2026-06-16:** `supervisor_repuesto_garantia_v1` ampliada de **7 a 9 params** — ahora incluye **Modelo** del equipo (prefijo `[Modelo: X]` de `novedades_equipo`) y **Diagnóstico del técnico** (`triaje_resultado.diagnostico_tecnico`), además de SKU y dirección que ya tenía. Verificado con `--check`: la plantilla **nunca llegó a Meta** (solo están `supervisor_bienvenida_v1` y `supervisor_cambio_estado_v1`), así que se amplió en sitio en vez de crear `_v2`. `notificarCambioEstado()` sigue cayendo a la genérica mientras Meta no apruebe → **sin regresión**. Falta subir a Meta para que el aviso enriquecido salga en vivo.

> 🆕 **Cambios 2026-06-12 (repuestos → técnico + supervisor):** tres plantillas nuevas, **pendientes de subir a Meta** (no deployar sin `APPROVED`):
> - `esperando_repuesto_tecnico_v1` (NUEVA) — al aprobarse la espera del repuesto (garantía), el técnico recibe No. de garantía + SKU + dirección del cliente. Disparada por `enviarEsperandoRepuestoTecnico()`.
> - `repuesto_llegado_tecnico_v1` (NUEVA) — al marcar el repuesto como recibido, el técnico se entera de inmediato (ambos flujos). Disparada por `enviarRepuestoLlegadoTecnico()`.
> - `supervisor_repuesto_garantia_v1` (NUEVA) — en garantía, las transiciones a `esperando_repuesto` / `repuesto_recibido` llegan al supervisor con No. de garantía + SKU + dirección en vez de la genérica. `notificarCambioEstado()` hace fallback a `supervisor_cambio_estado_v1` mientras Meta no apruebe. Particular se mantiene con la genérica.

> 🆕 **Cambios 2026-05-29 (supervisores + bug repuesto):** tres plantillas nuevas/bumpeadas, **pendientes de subir a Meta** (no invocar en prod hasta `APPROVED`):
> - `supervisor_cambio_estado_v1` (NUEVA) — notifica a supervisores en cada cambio de estado. Disparada por `notificarCambioEstado()`.
> - `repuesto_recibido_cliente_v2` (BUMP de `_v1`) — ahora con botón URL → `/reprogramar-repuesto/{token}` para que el cliente elija una nueva fecha **tentativa** tras llegar el repuesto.
> - `repuesto_recibido_tecnico_v1` (NUEVA) — notifica al técnico la nueva fecha tentativa cuando el cliente reprograma tras el repuesto. Reemplaza el texto libre de `notificarTecnicoVisitaReprogramada()` (que fallaba fuera de la ventana 24h, cerrada tras semanas de espera del repuesto).

> 🆕 **Migración de dominio (2026-05-23):** las 10 plantillas con URLs en su contenido (botones o body) fueron re-subidas con versión incrementada (`_v1` → `_v2`, `_v3` → `_v4`, `_v5` → `_v6`) apuntando a `lineablanca.bairdservice.com`. Las 6 plantillas sin URLs siguen en su versión original. Ver `scripts/upload-templates-v2.mjs` (subscript usado en la migración) y `docs/mejoras-futuras/migracion-dominio/runbook-cutover-2026-05-23.md`. Las versiones viejas (`_v1`, `_v3`, `_v5` de las 10 migradas) siguen aprobadas en Meta pero **ya no se invocan desde el código** — borrarlas tras 1-2 semanas sin issues (respetando el cooldown de 4 semanas para reusar el nombre).

> 🧭 **Ver también**:
> - `docs/INDEX.md` — hub de navegación.
> - `docs/FLOWS.md` — cuándo se dispara cada plantilla en el flujo end-to-end.
> - `scripts/upload-templates.mjs` — fuente canónica del JSON de cada plantilla.
> - `docs/GOTCHAS.md` → "WhatsApp 24h window" — diferencia template vs free-form.

---

## ⚠️ Proceso obligatorio para crear o modificar una plantilla

Cada vez que cambies un mensaje WhatsApp **debes seguir estos 3 pasos en orden**. Saltarse alguno deja el código y Meta desincronizados, lo que rompe envíos en producción.

### Paso 1 — Revisar dónde está documentada

Las plantillas viven en uno de estos lugares (en orden de canonicidad):

| Lugar | Qué contiene |
|---|---|
| `scripts/upload-templates.mjs` | **Fuente canónica** del repo. Contiene la definición JSON exacta que se sube a Meta. Hoy (auditoría 2026-10-07): **46 definiciones**, de las cuales ~10 son versiones **superseded** (`_v1/_v3/_v5` reemplazadas el 2026-05-23). El status real en Meta (APPROVED/PENDING) se consulta con `node --env-file=.env.local scripts/upload-templates.mjs --check` — no confiar en snapshots de este doc. |
| `scripts/upload-templates-v2.mjs` | ⚠️ **Las 10 versiones VIGENTES** bumpeadas por la migración de dominio (`nueva_solicitud_v4`, `solicitud_particular_tecnico_v2`, `servicio_asignado_tecnico_v4`, `tecnico_asignado_cliente_v6`, `cliente_seleccion_horario_v2`, `recordatorio_horario_v2`, `verificar_siguiente_paso_v2`, `cotizacion_cliente_v2`, `cotizacion_aprobada_tecnico_v2`, `confirmar_servicio_v4`) viven SOLO acá — el script principal conserva las viejas. Para re-subir una de estas hay que usar este script. **Pendiente (tanda 2): unificar en `upload-templates.mjs`.** |
| Meta Business Manager → WhatsApp Manager → Message Templates | **Fuente de verdad operacional** — lo que Meta tiene aprobado y permite enviar. Toda plantilla ya enviada al menos una vez está aquí. |
| `docs/WHATSAPP_TEMPLATES.md` (este archivo) | **Documentación humana** — catálogo, parámetros, propósito. |
| `docs/FLOWS.md` | Plantillas en contexto del flujo. |
| `CLAUDE.md` | Resumen para agentes de IA. |

**Estado de cobertura del script (actualizado 2026-07-09):** **todas las plantillas que invoca el código desplegado están APPROVED en Meta** (verificado en vivo con `--check`) — incluidas las 3 subidas el 2026-07-05 (`esperando_repuesto_tecnico_v1`, `repuesto_llegado_tecnico_v1`, `supervisor_reagendamiento_v1`), las `cotizacion_*_v3` del modelo de tarifas, `supervisor_acceso_v1` (aprobada tras subirse 2026-07-06; el portal ya está en prod) y `supervisor_codigo_v1` (AUTHENTICATION, aprobación instantánea 2026-07-09 — OTP de la entrada `/supervisor`). Cero PENDING.
- ⚠️ 4 plantillas del ex-backlog llevan botones con URL `baird-app.vercel.app` (pre-migración de dominio) — **funcionan** porque ese dominio sigue vivo como alias del mismo deployment; al re-subirlas algún día, bumpear a `_v2` con `lineablanca`.

(10 plantillas fueron bumpeadas de versión el 2026-05-23 por la migración de dominio — ver banda informativa al inicio de este doc.)

**Revisión de redundancias por destinatario (2026-07-05):** se auditó todo call-site de envío agrupado por evento y tipo de usuario (cliente/técnico/supervisor) — **no hay dobles envíos**: el fallback `supervisor_repuesto_garantia_v1` → `supervisor_cambio_estado_v1` en `notificarCambioEstado` es excluyente (el `return` tras el envío exitoso lo garantiza, y `enviarPlantilla` lanza en error, así que el fallback solo corre si la específica falla); `notificarRepuestoSupervisores` (botón admin) reusa la misma plantilla pero es on-demand, no automática; y los pares al técnico (`esperando_repuesto_tecnico` / `repuesto_llegado_tecnico` / `repuesto_recibido_tecnico`) corresponden a eventos distintos con información distinta. La única redundancia existente son las **14 plantillas legacy + `hello_world` que siguen APPROVED en Meta** (versiones reemplazadas el 2026-05-23, lista abajo) — inofensivas y sin costo; el cooldown para borrarlas venció ~2026-06-20, borrarlas es opcional. Plantillas huérfanas/legacy en Meta que NO se invocan desde el código (NO borrar hasta cooldown de 4 semanas desde su deprecation):
- `solicitud_particular_cliente_v1` — DEPRECATED hace tiempo
- `cliente_seleccion_horario_v1`, `recordatorio_horario_v1`, `nueva_solicitud_v3`, `solicitud_particular_tecnico_v1`, `servicio_asignado_tecnico_v3`, `tecnico_asignado_cliente_v5`, `verificar_siguiente_paso_v1`, `cotizacion_cliente_v1`, `cotizacion_aprobada_tecnico_v1`, `confirmar_servicio_v3` — reemplazadas por sus versiones `_v2/_v4/_v6` el 2026-05-23 por la migración de dominio. Cooldown hasta ~2026-06-20 para borrar y reusar nombre (o simplemente dejarlas indefinidamente).

### Paso 2 — Actualizar la plantilla en su lugar canónico

- **Si está en `upload-templates.mjs`**: edita el array `TEMPLATES`. Mantén el patrón del JSON (`HEADER` opcional, `BODY` con `{{1}}`, `{{2}}`, ..., `BUTTONS` opcional con `URL`).
- **Si NO está en el script**: agrégala al array. Luego edita.
- **Actualiza `docs/WHATSAPP_TEMPLATES.md`** (este archivo) en la sección "Catálogo" con los nuevos parámetros, body y propósito.
- **Actualiza `docs/FLOWS.md`** si el cambio impacta el flujo (qué se envía, cuándo).
- **Si cambias el nombre**: el código que la invoca (`enviarPlantilla(..., 'nombre_v?', ...)`) debe actualizarse también. **No reuses nombres** — versiona (`_v2`, `_v3`).

### Paso 3 — Subir a Meta y esperar aprobación

```bash
# Subir solo la plantilla modificada (recomendado):
node --env-file=.env.local scripts/upload-templates.mjs <nombre_template>

# Listar plantillas vigentes en Meta (verificación):
node --env-file=.env.local scripts/upload-templates.mjs --check

# Eliminar (solo si necesitas — ver caveat de cooldown abajo):
node --env-file=.env.local scripts/upload-templates.mjs --delete <nombre_template>
```

Tras submit, Meta revisa la plantilla. Tiempos típicos:

- Categoría `UTILITY` (la mayoría de las nuestras): 1–24 horas.
- Categoría `MARKETING`: 1–3 días.
- Si Meta rechaza: el script muestra el error. Edita y vuelve a subir con el mismo nombre — no consume cooldown.

**Hasta que Meta apruebe**, los `enviarPlantilla(..., 'nombre_v?', ...)` que apunten a esta plantilla **fallarán**. No deployar código que dependa de una plantilla nueva sin antes confirmar que está aprobada en Meta.

### ⚠️ Caveat crítico: cooldown de 4 semanas tras eliminar

Si eliminas una plantilla en Meta, **no puedes reusar el mismo nombre durante 4 semanas**. Por eso versionamos en el nombre (`_v1` → `_v2` → ...). Para cambios de body o parámetros:

- **Cambios menores** (texto): edita y re-sube con el mismo nombre — Meta evalúa como nueva versión.
- **Cambio de número de parámetros, header, botón**: crea una nueva versión (`_v6`, `_v7`) y deja la anterior como deprecated. Solo borra cuando ningún código la use.

---

## Catálogo de plantillas

Todas en idioma `es`. Categoría `UTILITY` salvo notas.

### Pre-asignación

#### `cliente_seleccion_horario_v2`
- **En script** ✅
- **Disparo**: `POST /api/solicitar` (ambos flujos)
- **Llamada**: `enviarSeleccionHorarioCliente(solicitudId)`
- **Destino**: cliente
- **Header**: TEXT — "Solicitud recibida en Baird Service"
- **Body** (4 params): `cliente`, `equipo`, `horario_1`, `horario_2`
- **Botón URL**: `/horario/{horario_token}` — display "Confirmar horario"
- **Propósito**: cliente confirma fecha + franja antes de notificar técnicos.

#### `recordatorio_horario_v2`
- **En script** ✅
- **Disparo**: cron `/api/cron/horario-recordatorio` (24h sin confirmar)
- **Llamada**: `enviarRecordatorioHorario(solicitudId)`
- **Destino**: cliente
- **Body** (2 params): `cliente`, `equipo`
- **Botón URL**: `/horario/{horario_token}` — display "Confirmar horario"
- **Propósito**: empujar al cliente que aún no abrió el primer enlace.

#### `nueva_solicitud_v4` **En script** ✅ (backfilled 2026-05-08)
- **Disparo**: `notificarTecnicos(solicitudId)` cuando `es_garantia=true`
- **Llamada**: `enviarPlantilla(tecnico.whatsapp, 'nueva_solicitud_v4', 'es', [...])`
- **Destino**: técnico
- **Body** (6 params): `nombre`, `equipo`, `problema`, `ubicacion`, `horario`, `pago`
  - `ubicacion` (`{{4}}`) = **dirección + zona + ciudad** (ej. `Calle 53 #24-18, Chapinero, Bogotá`). Se arma en `notificarTecnicos` con `[direccion, zona_servicio, ciudad_pueblo]` filtrando vacíos. La dirección exacta le permite al técnico evaluar distancia/acceso antes de aceptar. El texto de la plantilla no cambió — solo el valor del param.
- **Botón URL**: `/aceptar/{token_notif}` — display "Aceptar"
- **Propósito**: ofrecer servicio garantía a técnicos compatibles.
- **Pendiente**: backfill a `upload-templates.mjs`.

#### `solicitud_particular_tecnico_v2` **En script** ✅ (backfilled 2026-05-08)
- **Disparo**: `notificarTecnicos(solicitudId)` cuando `es_garantia=false`
- **Llamada**: `enviarPlantilla(tecnico.whatsapp, 'solicitud_particular_tecnico_v2', 'es', [...])`
- **Destino**: técnico
- **Body** (6 params): `nombre`, `equipo`, `problema`, `ubicacion`, `horario`, `pago_diagnostico`
  - `ubicacion` (`{{4}}`) = **dirección + zona + ciudad** — mismo armado que `nueva_solicitud_v4` (ver arriba).
- **Botón URL**: `/aceptar/{token_notif}` — display "Aceptar"
- **Propósito**: ofrecer servicio particular a técnicos compatibles.

#### `solicitud_particular_cliente_v1` ⚠️ DEPRECATED
- **NO está en `upload-templates.mjs`** y **NO se invoca desde el código**.
- Plantilla huérfana en Meta. Antes del rediseño customer-first (v2 2026-04-27) probablemente confirmaba al cliente particular tras crear la solicitud — hoy ese rol lo cumple `cliente_seleccion_horario_v2` (compartida entre garantía y particular).
- **No la borres** durante 4 semanas mínimo (cooldown Meta). Si quieres limpiarla, usa `--delete` y respeta el cooldown antes de reusar el nombre.

### Asignación

#### `servicio_no_disponible_v3` **En script** ✅ (backfilled 2026-05-08)
- **Disparo**: `procesarAceptacion()` — perdedores de la carrera atómica
- **Destino**: técnicos perdedores
- **Body** (1 param): `nombre`
- **Propósito**: avisar que el servicio ya fue tomado.

#### `servicio_asignado_tecnico_v4` **En script** ✅ (backfilled 2026-05-08)
- **Disparo**: `procesarAceptacion()` — ganador
- **Destino**: técnico ganador
- **Body** (6 params): `nombre`, `cliente`, `equipo`, `direccion`, `pago`, `telefono_cliente`
- **Botón URL**: `/tecnico/{portal_token}` — display "Ver portal"
- **Propósito**: confirmar asignación + datos del cliente al técnico.

#### `tecnico_asignado_cliente_v7` (nueva 2026-10-10 — **en script, pendiente subir a Meta**) 🪪 carnet digital
- **Disparo**: `procesarAceptacion()` cuando `es_garantia=true`. Se intenta PRIMERO; si falla (PENDING/rechazo) cae a `_v6`.
- **Destino**: cliente
- **Header IMAGE**: `{APP_URL}/api/carnet/{tecnico_id}` — PNG del **carnet digital** (foto de perfil + nombre + especialidad + tipo y número de documento + código). Reemplaza las 2 imágenes free-form (foto perfil + **foto de la cédula**) que fallaban por ventana 24h y exponían PII.
- **Body** (5 params): iguales a `_v6` + párrafo "Arriba está su carnet digital. Al llegar, pídele su cédula física y confirma que los últimos dígitos coincidan."
- **Botón URL dinámica**: `{APP_URL}/servicio/{{1}}` con `{{1}} = cliente_token` — display "Ver mi servicio"
- **Subir**: necesita muestra `scripts/muestra-carnet.png` (ya incluida; regenerar con `curl -o scripts/muestra-carnet.png $APP_URL/api/carnet/<uuid>`). `node --env-file=.env.local scripts/upload-templates.mjs tecnico_asignado_cliente_v7`.

#### `tecnico_asignado_cliente_v6`
- **En script** ✅
- **Disparo**: `procesarAceptacion()` cuando `es_garantia=true` — desde 2026-10-10 solo como **fallback** de `_v7`.
- **Destino**: cliente
- **Body** (5 params): `cliente`, `tecnico`, `equipo`, `horario`, `telefono_tecnico`
- **Sin botón** (info-only)
- **Propósito**: avisar al cliente que ya tiene técnico asignado (warranty).

#### `tecnico_asignado_particular_v2` (nueva 2026-10-10 — **en script, pendiente subir a Meta**) 🪪 carnet digital
- **Disparo**: `procesarAceptacion()` cuando `es_garantia=false`. Se intenta PRIMERO; si falla cae a `_v1`.
- **Destino**: cliente
- **Header IMAGE**: carnet digital (mismo PNG que `tecnico_asignado_cliente_v7`).
- **Body** (7 params): iguales a `_v1` + párrafo del carnet.
- **Botón URL dinámica**: `{APP_URL}/servicio/{{1}}` con `{{1}} = cliente_token` — display "Ver mi servicio"

#### `tecnico_asignado_particular_v1` **En script** ✅ (backfilled 2026-05-08)
- **Disparo**: `procesarAceptacion()` cuando `es_garantia=false` — desde 2026-10-10 solo como **fallback** de `_v2`.
- **Destino**: cliente
- **Body** (7 params): `cliente`, `tecnico`, `equipo`, `horario`, `telefono_tecnico`, `tarifa_diagnostico`, `anticipo`
- **Propósito**: avisar al cliente + recordar tarifa diagnóstico + anticipo.

#### `pago_anticipo_cliente_v1` (nueva 2026-07-21 — subida a Meta, pendiente APPROVED)
- **Disparo**: `procesarAceptacion()` cuando `es_garantia=false` y `tipo_solicitud` es `Diagnóstico` o `Reparación`, justo después de `tecnico_asignado_particular_v1`
- **Destino**: cliente
- **Body** (2 params): `cliente`, `anticipo`
- **Botón URL FIJA**: `https://tienda.bairdservice.com/products/diagnostico-linea-blanca-copia` — display "Pagar anticipo" (producto Shopify "Diagnostico Linea Blanca (Anticipo)", $42.000)
- **Propósito**: cerrar el gap de recaudo — `tecnico_asignado_particular_v1` anuncia el monto del anticipo pero el link de pago solo existía en la pantalla de éxito de `/solicitar`. No se envía en Mantenimiento/Cambio de filtro porque el producto de la tienda es el anticipo fijo de $42.000 (50% de `TARIFA_DIAGNOSTICO`).
- **Nota**: hasta que Meta la apruebe, el envío falla y queda en el log (`procesarAceptacion → pago_anticipo_cliente_v1`) — es best-effort y no bloquea la asignación.
- **⚠️ SUPERSEDIDA por `pago_anticipo_cliente_v2` (2026-08-18)**: queda solo como fallback mientras v2 esté PENDING, y únicamente en Diagnóstico/Reparación (donde el anticipo ES $42.000 fijo).

#### `pago_anticipo_cliente_v2` (nueva 2026-08-18 — **en script, pendiente subir a Meta**)
- **Disparo**: `procesarAceptacion()` cuando `es_garantia=false` (TODOS los tipos particulares), justo después de `tecnico_asignado_particular_v1`. Intenta v2; si falla (PENDING/rechazo) cae a v1 solo en Diagnóstico/Reparación.
- **Destino**: cliente
- **Body** (4 params): `cliente`, `tecnico`, `horario`, `anticipo`
- **Botón URL dinámica**: `{APP_URL}/pago/anticipo/{{1}}` con `{{1}} = cliente_token` — display "Pagar anticipo". La página arma el Web Checkout de **Wompi** con el monto exacto de la BD firmado server-side (`src/lib/wompi.ts`).
- **Propósito**: confirmar la reserva — "el técnico puede atenderte en {horario}; para verificar la reserva genera el pago del anticipo". El monto es dinámico (50% del precio al cliente), por lo que ya aplica también a Mantenimiento/Cambio de filtro. **Desde 2026-10-29 es el ÚNICO momento del cobro del anticipo**: `/solicitar` no ofrece pagar y `/pago/anticipo` rechaza el cobro sin técnico asignado (texto de la plantilla sin cambios).

#### `anticipo_confirmado_cliente_v1` (nueva 2026-08-18 — **en script, pendiente subir a Meta**)
- **Disparo**: `pagos.service → enviarAnticipoConfirmadoCliente()` cuando Wompi aprueba la transacción del anticipo (webhook `/api/wompi/webhook` o redirect de vuelta — idempotente, se envía UNA vez).
- **Destino**: cliente
- **Body** (4 params): `cliente`, `monto`, `tecnico`, `horario`
- **Botón URL dinámica**: `{APP_URL}/servicio/{{1}}` con `{{1}} = cliente_token` — display "Ver mi servicio"
- **Fallback**: texto libre (best-effort; suele fallar fuera de ventana 24h — por eso la plantilla).

#### `anticipo_confirmado_tecnico_v1` (nueva 2026-08-18 — APPROVED 2026-08-19)
- **Disparo**: `pagos.service → enviarAnticipoConfirmadoTecnico()` — junto con la del cliente.
- **Destino**: técnico asignado
- **Body** (4 params): `tecnico`, `cliente`, `equipo`, `horario`
- **Propósito**: avisarle que la visita quedó firme ("el cliente ya pagó el anticipo, preséntate").
- **Fallback**: texto libre.

> Nota 2026-08-19: `pago_anticipo_cliente_v2`, `anticipo_confirmado_cliente_v1` y
> `anticipo_confirmado_tecnico_v1` fueron **APPROVED** por Meta el mismo día de la subida.

#### `pago_saldo_cliente_v1` (nueva 2026-08-19 — **en script, subir a Meta**)
- **Disparo**: `procesarAprobacionCotizacion → enviarPagoSaldoCliente()` tras aprobar el cliente una cotización **SIN repuestos** (particular), y `confirmarServicioCliente` (→ completada) si queda saldo restante (2026-08-25 — cierra el ciclo del abono). Solo si hay saldo > 0.
- **Destino**: cliente
- **Body** (4 params): `cliente`, `equipo`, `total`, `saldo`
- **Botón URL dinámica**: `{APP_URL}/pago/saldo/{{1}}` con `{{1}} = cliente_token` — display "Pagar saldo". La página muestra total − pagos acreditados (anticipos + abonos) y arma el checkout Wompi firmado.
- **Propósito**: alternativa ONLINE al pago en sitio (QR). NO bloquea transiciones — el flujo de completar servicio sigue igual si el cliente no paga en línea.
- **Fallback**: texto libre con el link.

#### `abono_repuestos_cliente_v1` (nueva 2026-08-25 — **en script, subir a Meta**)
- **Disparo**: `procesarAprobacionCotizacion → enviarAbonoRepuestosCliente()` tras aprobar el cliente una cotización **CON repuestos** (particular, `cotizacionTieneRepuestos`). abono = 50% del saldo pendiente (`montoAbonoRepuestos`).
- **Destino**: cliente
- **Body** (4 params): `cliente`, `equipo`, `total`, `abono`
- **Botón URL dinámica**: `{APP_URL}/pago/saldo/{{1}}` con `{{1}} = cliente_token` — display "Pagar abono". La MISMA página `/pago/saldo` detecta server-side el modo abono (repuestos + sin abono APPROVED) y cobra el 50% con referencia `abono-{id}`.
- **Propósito**: garantizar el compromiso del cliente y financiar la compra de repuestos por el técnico (le llega aviso por texto libre — `enviarAbonoConfirmadoTecnico`). El resto del saldo se cobra al completar.
- **Fallback**: `pago_saldo_cliente_v1` con el monto del abono (APPROVED-compatible) → texto libre con el link.

#### `saldo_confirmado_cliente_v1` (nueva 2026-08-19 — **en script, subir a Meta**)
- **Disparo**: `pagos.service` cuando Wompi aprueba la transacción `saldo-…` (una sola vez — guard `saldo_pagado_at`).
- **Destino**: cliente
- **Body** (3 params): `cliente`, `monto`, `equipo`
- **Botón URL dinámica**: `{APP_URL}/servicio/{{1}}` — display "Ver mi servicio"
- **Propósito**: "servicio totalmente pagado — no entregues dinero al técnico". El técnico recibe el aviso equivalente con `pago_recibido_tecnico_v1` (`enviarSaldoConfirmadoTecnico`).
- **Fallback**: texto libre.

#### `devolucion_confirmada_cliente_v1` (nueva 2026-10-21 — **subida a Meta 2026-10-21, PENDING, id 2174269310130975; verificar APPROVED con `--check`**)
- **Disparo**: `pagos.service → devolverPagoWompi() → enviarDevolucionConfirmadaCliente()` cuando el admin devuelve un pago APPROVED desde la ficha (`POST /api/admin/pagos/devolver`: reembolso por API de Wompi, anulación de tarjeta o devolución manual). Caso típico: servicio cancelado tras pagar el anticipo. Una vez por devolución (la fila de `pagos` pasa a `VOIDED`; un pago ya devuelto no se repite).
- **Destino**: cliente titular (no se espeja al receptor: el dinero vuelve a su medio de pago).
- **Header**: "Devolución en proceso"
- **Body** (5 params): `cliente`, `monto` ("42.000"), `concepto` ("anticipo" | "abono de repuestos" | "saldo"), `equipo`, `medio` ("al mismo medio con el que pagaste (PSE)" | "por el medio acordado contigo" en devolución manual).
- **Sin botón** (no hay acción pendiente del cliente). Footer "Baird Service".
- **Propósito**: dejar al cliente tranquilo con el monto, el concepto y el plazo bancario (1–15 días hábiles) para que no escriba preguntando.
- **Fallback**: texto libre (best-effort). Si ambos fallan, `pagos.service` deja evento ⚠️ `requiere_intervencion_admin` en el historial y lo marca en la alerta al equipo.
- **Subir**: `node --env-file=.env.local scripts/upload-templates.mjs devolucion_confirmada_cliente_v1`. Ver `docs/WOMPI.md` § Devoluciones.

#### `abono_confirmado_cliente_v1` (nueva 2026-10-11 — **subida a Meta, PENDING**)
- **Disparo**: `pagos.service → enviarAbonoConfirmadoCliente()` cuando Wompi aprueba la transacción `abono-…` (una sola vez — guard `abono_pagado_at`). Antes de esta plantilla el cliente **no recibía nada** al pagar el abono.
- **Destino**: cliente
- **Body** (4 params): `cliente`, `monto abono`, `equipo`, `saldo restante`
- **Botón URL dinámica**: `{APP_URL}/servicio/{{1}}` — display "Ver mi servicio"
- **Fallback**: texto libre.

#### `saldo_final_cliente_v1` (nueva 2026-10-11 — **subida a Meta, PENDING**)
- **Disparo**: `confirmarServicioCliente → enviarPagoSaldoCliente(id, saldo, { momento: 'cierre' })` al completar el servicio si queda saldo; también desde `/api/admin/cobro-final` (2026-10-12, el admin fija el valor final a mano y reenvía el link). Cubre también **Mantenimiento / Cambio de filtro** (precio fijo, sin cotización), cuyo 50% restante antes nunca tenía link de pago.
- **Destino**: cliente
- **Body** (5 params): `cliente`, `equipo`, `total`, `ya abonado`, `saldo`
- **Botón URL dinámica**: `{APP_URL}/pago/saldo/{{1}}` — display "Pagar saldo"
- **Fallback**: con cotización → `pago_saldo_cliente_v1`; precio fijo → texto libre neutral con el link.

#### `pago_recibido_tecnico_v1` (nueva 2026-10-11 — **subida a Meta, PENDING**)
- **Disparo**: `enviarAbonoConfirmadoTecnico` (concepto "abono de repuestos") y `enviarSaldoConfirmadoTecnico` (concepto "saldo final"), desde `pagos.service`.
- **Destino**: técnico asignado
- **Body** (5 params): `tecnico`, `cliente`, `concepto`, `monto`, `equipo`
- **Propósito**: antes estos avisos eran SOLO texto libre y Meta los rechazaba si el técnico no había escrito a la línea en 24h.
- **Fallback**: el texto libre de siempre. Si ambos fallan, `pagos.service` deja un evento ⚠️ `pago_registrado` con `requiere_intervencion_admin` para avisar a mano.

#### `agenda_manana_tecnico_v1` (nueva 2026-10-22 — **en script, SIN subir a Meta**)
- **Disparo**: cron `GET /api/cron/agenda-tecnicos` (diario 22:15 UTC = 5:15 pm Bogotá) → `enviarAgendaTecnicos()` en `confirmacion-visita.service.ts`. Es el **fallback** del recordatorio diario de agenda: primero va texto libre con la agenda completa (servicios Baird ✅/⏳ + compromisos propios de `agenda_tecnico_bloqueos`); si Meta lo rechaza por ventana 24h cerrada (131047) sale esta plantilla. Idempotente por día CO (`tecnicos.agenda_aviso_at`). Ver `docs/PROTOCOLO-VISITA.md` § Fase 0.
- **Destino**: técnico con ≥1 visita Baird mañana
- **Body** (4 params): `tecnico` (primer nombre), `fecha larga` ("viernes, 23 de octubre"), `resumen` ("2 servicios Baird y 1 compromiso propio"), `lista en una línea` (≤650 chars: "8am - 12pm Juan Pérez (Lavadora Mabe, Chapinero) · … · Propio 3pm - 6pm: Taller")
- **Botón URL dinámica**: `{APP_URL}/tecnico/{{1}}` (portal_token) — display "Abrir mi portal"; ahí confirma cada visita (✅ Confirmo) o marca ❌ No alcanzo (libera + reoferta URGENTE).
- **Subir**: `node --env-file=.env.local scripts/upload-templates.mjs agenda_manana_tecnico_v1`. Mientras no esté APPROVED, el recordatorio solo llega a los técnicos con ventana 24h abierta.

### Post-diagnóstico (cliente decide)

#### `verificar_siguiente_paso_v2`
- **En script** ✅
- **Disparo**: `enviarVerificacionPasoCliente(solicitudId)` (warranty post-diagnóstico, o post-pricing si esperar_repuesto)
- **Destino**: cliente
- **Body** (5 params): `cliente`, `tecnico`, `equipo`, `diagnostico`, `accion_propuesta`
- **Botón URL**: `/verificar-paso/{verificacion_paso_token}` — display "Aprobar paso"
- **Propósito**: cliente aprueba/rechaza el siguiente paso del técnico (4 opciones: reparar, esperar_repuesto, no_reparable, negativa_cliente).

#### `cotizacion_cliente_v2` **En script** ✅ (backfilled 2026-05-08) — 🔁 REEMPLAZADA por `_v3` (2026-07-06; queda solo como fallback)
- **Disparo**: `enviarCotizacionCliente(solicitudId)` (particular post-pricing admin)
- **Destino**: cliente
- **Body** (7 params): `cliente`, `tecnico`, `equipo`, `diagnostico`, `mano_obra`, `repuestos`, `total`
- **Botón URL**: `/cotizacion/{cotizacion.token}` — display "Aprobar cotización"
- **Propósito**: cliente aprueba/rechaza la cotización particular.
- **⚠️ Problema (auditoría 2026-07-05)**: desde 2026-05-12 `mano_obra`/`repuestos` se persisten en 0, así que el cliente ve "Mano de obra: $0 / Repuestos: $0 / Total: $X" — genera desconfianza. Reemplazo: `cotizacion_cliente_v3` (abajo).

#### `cotizacion_cliente_v3` ✅ APPROVED + **CABLEADA** (flip 2026-07-06)
- **Disparo**: `enviarCotizacionCliente(solicitudId)` — envía `_v3`; fallback automático a `_v2` si Meta rechaza el envío
- **Destino**: cliente
- **Body** (6 params): `cliente`, `tecnico`, `equipo`, `diagnostico(200)`, `total`, `tiempo_estimado` (fallback `"inmediato tras tu aprobación"` cuando no hay espera de repuesto)
- **Botón URL**: `/cotizacion/{cotizacion.token}` — display "Aprobar cotización"
- **Propósito**: igual que `_v2` pero sin las líneas $0 y con el tiempo estimado (cierra el backlog H).

### Post-decisión cliente

#### `cotizacion_aprobada_tecnico_v2` **En script** ✅ (backfilled 2026-05-08) — 🔁 REEMPLAZADA por `_v3` (2026-07-06; queda solo como fallback)
- **Disparo**: `notificarCotizacionAprobada(solicitudId)`
- **Destino**: técnico
- **Body** (4 params): `tecnico`, `cliente`, `equipo`, `total`
- **Botón URL**: `/tecnico/{portal_token}` — display "Ver portal"
- **Propósito**: avisar al técnico que el cliente aprobó.
- **⚠️ Problema (auditoría 2026-07-05)**: `{{4}}` es el TOTAL AL CLIENTE (con utilidad Baird + IVA) rotulado "Total aprobado" — el técnico lo confunde con su pago y luego recibe menos. Fuente #1 de confusión de pagos. Reemplazo: `_v3` (abajo).

#### `cotizacion_aprobada_tecnico_v3` ✅ APPROVED + **CABLEADA** (flip 2026-07-06)
- **Disparo**: `notificarCotizacionAprobada(solicitudId)` — envía `_v3`; fallback automático a `_v2` si Meta rechaza el envío
- **Destino**: técnico
- **Body** (5 params): `tecnico`, `cliente`, `equipo`, `pago_tecnico` (SU pago neto), `total_cliente`
- **Botón URL**: `/tecnico/{portal_token}` — display "Abrir portal"
- **Propósito**: separar explícitamente "💰 Tu pago por este servicio" del "🧾 Total que paga el cliente a Baird" para que el técnico sepa exactamente cuánto va a recibir.

#### `esperando_repuesto_cliente_v1`
- **En script** ✅
- **Disparo**: `enviarEsperandoRepuestoCliente(...)`. Desde 2026-08-02 en **garantía** se dispara DIRECTO desde `/api/diagnostico` (el paso `esperar_repuesto` ya no pasa por `pendiente_pricing` ni por aprobación del cliente); `tiempo_estimado` va como "Por confirmar — te avisaremos cuando esté en camino". En particular sigue saliendo tras la aprobación de la cotización (`/api/verificar-paso` quedó solo para los otros pasos de garantía).
- **Destino**: cliente
- **Body** (6 params): `cliente`, `tecnico`, `equipo`, `sku`, `descripcion_repuesto`, `tiempo_estimado`
- **Sin botón**
- **Propósito**: avisar que el repuesto está siendo gestionado.

#### `esperando_repuesto_tecnico_v1` ⏳ pendiente de subir a Meta
- **En script** ✅ (nueva 2026-06-12)
- **Disparo**: `enviarEsperandoRepuestoTecnico(solicitudId)` desde `/api/verificar-paso`, justo después del aviso al cliente, cuando el cliente aprueba el paso `esperar_repuesto`. **Solo GARANTÍA** (guard interno por `es_garantia`).
- **Destino**: técnico asignado
- **Body** (6 params): `nombre_tecnico`, `equipo`, `cliente`, `numero_garantia` (= `numero_serie_factura`), `sku` (lista "SKU1, SKU2" de `repuestos_pendientes`), `direccion` (dirección + zona + ciudad)
- **Sin botón** (informativo)
- **Propósito**: darle al técnico los datos con los que se gestiona el repuesto ante la marca (la marca despacha a la dirección del cliente). En **particular NO se envía**: el técnico ya recibe `cotizacion_aprobada_tecnico_v2` y el repuesto lo gestiona él dentro de su costo — ese flujo se mantiene como está.
- **⚠️ Por qué plantilla**: la aprobación del cliente puede llegar días después de la visita → ventana 24h del técnico cerrada.

#### `repuesto_llegado_tecnico_v1` ✅ APPROVED (verificado en vivo 2026-08-25)
- **En script** ✅ (nueva 2026-06-12)
- **Disparo**: `enviarRepuestoLlegadoTecnico(solicitudId)` desde `POST /api/repuesto-recibido` (admin marca el último repuesto como recibido) o `POST /api/supervisor/repuesto-entregado` (supervisor marca la entrega desde su portal, 2026-08-25). Estado pasa a `repuesto_recibido`. **Ambos flujos.**
- **Destino**: técnico asignado
- **Body** (3 params): `nombre_tecnico`, `equipo`, `cliente`
- **Sin botón** (informativo)
- **Propósito**: que el técnico sepa de inmediato que el repuesto fue entregado al cliente. La nueva fecha tentativa le llega después vía `repuesto_recibido_tecnico_v1` cuando el cliente la elige en `/reprogramar-repuesto/{token}`.

#### `repuesto_recibido_cliente_v2` ✅ APPROVED (verificado en vivo 2026-08-25)
- **En script** ✅ (bump de `_v1` el 2026-05-29)
- **Disparo**: `enviarRepuestoRecibidoCliente(solicitudId)` cuando admin (`/api/repuesto-recibido`) o supervisor (`/api/supervisor/repuesto-entregado`, 2026-08-25) marcan los repuestos recibidos (estado pasa a `repuesto_recibido`). También re-enviable desde `/api/admin/reenviar-ultimo-mensaje` para ese estado.
- **Destino**: cliente
- **Body** (3 params): `cliente`, `equipo`, `tecnico`
- **Botón URL**: `/reprogramar-repuesto/{reprogramacion_token}` — display "Elegir nueva fecha"
- **Propósito**: el repuesto llegó; el cliente elige una **nueva fecha tentativa** (semanas pueden haber pasado desde el diagnóstico). El copy aclara que la fecha se confirma según disponibilidad del técnico. Al elegir, `/api/reprogramar-repuesto` pasa la solicitud a `en_proceso`.
- **⚠️ Cambio vs `_v1`**: `_v1` (sin botón) solo avisaba "el técnico se contactará". `_v2` agrega el botón para que el cliente reagende. `_v1` queda deprecated en Meta (cooldown 4 semanas).

#### `repuesto_en_camino_cliente_v1` ✅ APPROVED (subida 2026-08-02, id 1367504061637039; verificado en vivo 2026-08-25)
- **En script** ✅ (nueva 2026-08-02)
- **Disparo**: `enviarRepuestoEnCaminoCliente(solicitudId)` desde `POST /api/supervisor/guia-envio`, cuando el **supervisor** sube la guía de envío del repuesto (estado pasa a `repuesto_en_camino`). Desde 2026-08-25 también la re-envía el cron `/api/cron/repuesto-recordatorio` si el cliente lleva 3+ días sin agendar la visita de finalización (cada 3 días, máx 2 re-avisos).
- **Destino**: cliente
- **Body** (4 params): `cliente`, `equipo`, `numero_guia`, `tecnico`
- **Botón URL**: `/reprogramar-repuesto/{reprogramacion_token}` — display "Agendar visita"
- **Propósito**: el repuesto va en camino; el cliente **agenda la visita de finalización** (misma página/validación de agenda que el flujo de repuesto recibido: franja + cupo + `fecha_visita_at`). Al elegir, la solicitud pasa a `en_proceso`.
- **Fallback mientras no esté APPROVED**: `repuesto_recibido_cliente_v2` (mismo botón/URL) — el flujo no se corta, solo cambia el copy ("llegó" en vez de "va en camino").

#### `repuesto_en_camino_tecnico_v1` ✅ APPROVED (subida 2026-08-02, id 1400519398659010; verificado en vivo 2026-08-25)
- **En script** ✅ (nueva 2026-08-02)
- **Disparo**: `enviarRepuestoEnCaminoTecnico(solicitudId)` desde `POST /api/supervisor/guia-envio`, junto al aviso al cliente.
- **Destino**: técnico asignado
- **Body** (4 params): `nombre_tecnico`, `equipo`, `cliente`, `numero_guia`
- **Sin botón** (informativo)
- **Propósito**: el técnico sabe que el repuesto de su servicio ya fue despachado; la fecha de la visita de finalización le llega después vía `repuesto_recibido_tecnico_v1` cuando el cliente la elige.
- **Fallback mientras no esté APPROVED**: `repuesto_llegado_tecnico_v1`.

#### `repuesto_recibido_tecnico_v1` ✅ APPROVED (verificado en vivo 2026-08-25)
- **En script** ✅ (nueva 2026-05-29)
- **Disparo**: `notificarTecnicoVisitaReprogramada(solicitudId, horario)` desde `POST /api/reprogramar-repuesto`, justo después de que el cliente elige la nueva fecha y la solicitud pasa a `en_proceso`.
- **Destino**: técnico asignado
- **Body** (4 params): `nombre_tecnico`, `equipo`, `cliente`, `fecha_tentativa`
- **Botón URL**: `/tecnico/{portal_token}` — display "Abrir portal"
- **Propósito**: avisar al técnico la nueva fecha **tentativa** que eligió el cliente y recordarle que la confirme según su disponibilidad. El servicio ya está `en_proceso`; puede completar la reparación al coordinar.
- **⚠️ Por qué plantilla y no texto libre**: entre el diagnóstico (`esperando_repuesto`) y la llegada del repuesto pasan semanas, así que la ventana 24h del técnico casi siempre está cerrada → el texto libre anterior fallaba en silencio. Una plantilla funciona fuera de la ventana. Reemplaza el `enviarMensajeTexto` que usaba `notificarTecnicoVisitaReprogramada` hasta el 2026-05-29.

#### `finalizado_sin_reparacion_v1`
- **En script** ✅
- **Disparo**: `enviarFinalizadoSinReparacion(solicitudId, motivo)` cuando paso = no_reparable y cliente aprueba
- **Destino**: cliente
- **Body** (4 params): `cliente`, `equipo`, `motivo`, `tecnico`
- **Sin botón**
- **Propósito**: cierre formal — equipo no es reparable.

### Final

#### `confirmar_servicio_v4` **En script** ✅ (backfilled 2026-05-08)
- **Disparo**: `POST /api/completar-servicio`; reenvío desde `enviarEncuestaConfirmacionCliente()` cuando el admin fija el cobro final (`/api/admin/cobro-final`, 2026-10-12) y el cliente aún no respondió.
- **Destino**: cliente
- **Body** (3 params): `cliente`, `tecnico`, `equipo`
- **Botón URL**: `/confirmar/{confirmacion_token}` — display "Confirmar servicio"
- **Propósito**: cliente califica satisfacción (1-10) o reporta problema.

### Receptor del servicio (2026-10-13)

#### `receptor_bienvenida_v1` **En script** ✅ APPROVED (subida y aprobada 2026-10-15)
- **Disparo**: `enviarBienvenidaReceptor(solicitudId)` desde `POST /api/tecnico/receptor` (el técnico registra a quien recibe al comenzar el diagnóstico o al completar un servicio de tarifa fija) y desde `POST /api/admin/receptor-reenviar` (reenvío manual).
- **Destino**: el **receptor** (persona distinta del titular). Es el ÚNICO mensaje que recibe antes de aceptar.
- **Body** (4 params): `receptor (primer nombre)`, `titular`, `tecnico`, `equipo` (+ "· Garantía N°" en garantía)
- **Footer**: "Baird Service"
- **Botón URL**: `/receptor/{receptor_token}` — display "Aceptar y continuar"
- **Propósito**: consentimiento previo. En `/receptor/{token}` acepta T&C + política de privacidad (`receptor_acepto_at`); desde ahí recibe en paralelo con el titular TODAS las plantillas post-diagnóstico al cliente (incluidos cobros), con su nombre en el primer parámetro del body (`enviarPlantillaCliente` → `espejarPlantillaAlReceptor`). No requiere plantillas nuevas para el espejo: reutiliza las existentes.
- **Subir**: `node --env-file=.env.local scripts/upload-templates.mjs receptor_bienvenida_v1`. Mientras esté PENDING/ausente, el registro del receptor igual se guarda y el admin ve "el WhatsApp no salió" para reenviar luego.

### Equipo que visita — auxiliares (2026-10-13)

> El mensaje de **asignación** NO cambió en Meta: `tecnico_asignado_cliente_v7` / `tecnico_asignado_particular_v2` (y sus fallbacks `_v6` / `_v1`) reciben en el parámetro del nombre del técnico el texto `"Pedro Gómez · lo acompaña Juan Pérez (auxiliar)"` (`textoEquipoWhatsApp`, una sola línea, sin emojis) y en el HEADER IMAGE el carnet con fila de auxiliares (`/api/carnet/{tecnicoId}?aux=id1,id2`). Solo auxiliares verificados por Baird.

#### `equipo_servicio_actualizado_v1` **En script** ✅ APPROVED (subida y aprobada 2026-10-15)
- **Disparo**: `enviarEquipoActualizadoCliente(solicitudId)` desde `PATCH /api/tecnico/equipo-servicio` cuando el técnico suma o quita auxiliares de un servicio ya asignado (el cliente ya recibió `tecnico_asignado_*`).
- **Destino**: cliente titular (+ espejo al receptor si aceptó, vía `enviarPlantillaCliente`).
- **Header**: IMAGE — carnet digital con el equipo vigente.
- **Body** (4 params): `cliente (primer nombre)`, `equipo` (+ "· Garantía N°"), `técnico con equipo` ("Pedro Gómez · lo acompaña Juan Pérez (auxiliar)" o "Pedro Gómez (va solo)"), `horario`
- **Footer**: "Baird Service - Reparaciones verificadas"
- **Botón URL**: `/servicio/{cliente_token}` — display "Ver mi servicio"
- **Fallback**: texto libre best-effort (requiere ventana 24h). El portal del cliente siempre refleja el equipo vigente.
- **Subir**: `node --env-file=.env.local scripts/upload-templates.mjs equipo_servicio_actualizado_v1` (necesita `scripts/muestra-carnet.png` como ejemplo del header, igual que `_v7`).

### Onboarding

#### `registro_bienvenida_v3` **En script** ✅ (backfilled 2026-05-08)
- **Disparo**: `notificarRegistroTecnico(tecnicoId)` post-registro
- **Destino**: técnico recién registrado
- **Body** (3 params): `nombre`, `ciudad`, `especialidad`
- **Sin botón**
- **Propósito**: bienvenida + indicar que falta verificación admin.

#### `tecnico_actualizar_perfil_v1` **En script** ✅ APPROVED (subida y aprobada 2026-10-08)
- **Disparo**: manual — `node --env-file=.env.local scripts/enviar-actualizar-perfil-tecnicos.mjs` (`--dry` para listar). No está cableada en el código de la app.
- **Destino**: **todos** los técnicos con `portal_token` y celular válido (pendientes, verificados y los que ya completaron el perfil), omitiendo solo `rechazado` (decisión 2026-10-08; flags `--incluir-rechazados` / `--solo-sin-completar` para re-envíos). Respeta `BAIRD_TEST_PHONE_WHITELIST`.
- **Header**: "Actualiza tu perfil de técnico" · **Body** (1 param): `primer nombre` · **Footer**: "Baird Service — Técnicos"
- **Botón URL dinámico**: `/tecnico/perfil/{{1}}` con `portal_token` → redirige a `/tecnico/{token}/perfil`. ⚠️ Meta exige que el `{{1}}` vaya **al final** de la URL (error 2388052 "formato de URL no válido" si va en medio) — por eso existe la ruta de redirección `src/app/tecnico/perfil/[token]/page.tsx`.
- **Propósito**: pedirle al técnico que complete especialidades, si atiende gasodomésticos y qué certificaciones declara. Ver `docs/CERTIFICACIONES.md`.
- **Prerrequisito de envío**: la página `/tecnico/{token}/perfil` debe estar desplegada en prod (si no, el botón da 404).

#### `tecnico_portal_v1` **En script** ✅ APPROVED (subida y aprobada 2026-10-15; primer envío 14/14)
- **Disparo**: manual — `node --env-file=.env.local scripts/enviar-portal-tecnicos.mjs` (`--dry` para listar; `--ignorar-whitelist` para el envío real si `.env.local` trae `BAIRD_TEST_PHONE_WHITELIST`). No está cableada en el código de la app.
- **Destino**: todos los técnicos con `portal_token` y móvil válido, omitiendo `rechazado`, cuentas "prueba" y registros no verificados cuyo celular ya tiene uno verificado (duplicados). Flags `--solo-verificados`, `--to`.
- **Header**: "Tu portal de técnico Baird" · **Body** (1 param): `primer nombre` · **Footer**: "Baird Service — Técnicos"
- **Botón URL dinámico**: "Abrir mi portal" → `/tecnico/{{1}}` con `portal_token`.
- **Propósito**: que cada técnico tenga a mano el link de SU portal sin depender de un servicio asignado (las otras plantillas con botón al portal van atadas a una solicitud, p.ej. `servicio_asignado_tecnico_v4`). Primer envío 2026-10-15 (pedido de JD).

### Supervisión

#### `supervisor_resumen_diario_v1` ⏳ **subida a Meta 2026-10-21, status PENDING** (nueva 2026-10-20; id Meta `1730469008061928`)
- **En script** ✅ (`scripts/upload-templates.mjs`, última entrada). Estado: `node --env-file=.env.local scripts/upload-templates.mjs --check`.
- **Disparo**: `GET /api/cron/resumen-movimientos` (Vercel Cron diario 22:00 UTC = 5:00 pm Bogotá), **solo como fallback**: el resumen completo del día va primero como **texto libre** (`enviarMensajeTexto`, una línea por movimiento agrupado por servicio, repuesto incluido). Como los supervisores casi nunca le escriben a la línea, ese texto suele morir fuera de la ventana 24h (131047) → entonces sale esta plantilla con el mismo resumen comprimido en una línea. Mientras no esté APPROVED, el fallback también falla y el cron deja `canal='error'` en `supervisor_resumenes` (el código ya está cableado con try/catch, igual que `supervisor_repuesto_garantia_v1` en su momento).
- **Destino**: cada supervisor **activo** (`supervisores.whatsapp`), con SOLO los servicios de su alcance (ámbito + marca, `solicitudEnAlcance`).
- **Header**: TEXT — "Resumen diario de servicios"
- **Body** (4 params): `supervisor_nombre` (primer nombre), `fecha` ("20 de octubre"), `conteo` ("5 movimientos en 3 servicios" | "sin movimientos"), `detalle` — ⚠️ **una sola línea** (`compactarLinea`, ≤ 650 chars: servicios separados por `" • "`, cada uno "Cliente (equipo · Garantía N): Estado → Estado → …, repuesto SKU · descripción"; si no caben todos cierra con "… y N servicios más").
- **Botón**: URL dinámica → `${APP_URL}/supervisor/{{1}}` con param = `portal_token` ("Abrir mi panel"). Se omite el componente de botón si el supervisor no tiene token.
- **Propósito**: que el supervisor reciba a las 5 pm todos los cambios de estado del día de sus servicios aunque no haya chateado con la línea. Lógica de armado pura y testeada en `src/lib/services/resumen-movimientos.service.ts`.
- **Cerrar para abrir después (2026-10-22)**: si una garantía quedó agendada con la visita a más de 4 días, `conteo` termina en `· N para cerrar y abrir después` y `detalle` lleva `⏸️ cerrar/abrir (visita en N días)` en ese servicio (sin plantilla nueva; el texto libre trae además la sección completa). Ver `docs/FLOWS.md` § Supervisores.
- **Nota**: el BODY abre con "Hola {{1}}," y cierra con "…repuestos en espera." (regla Meta 2388299); `{{4}}` va entre texto fijo.

#### `supervisor_cambio_estado_v1` ✅ APPROVED (verificado en vivo 2026-08-25)
- **En script** ✅ (nueva 2026-05-29)
- **Disparo**: `notificarCambioEstado(solicitudId, estadoPrevio, estadoNuevo)` — se invoca en cada transición de estado de `solicitudes_servicio` (ver lista de call-sites en `docs/ARQUITECTURA.md`).
- **Destino**: cada supervisor **activo** de la tabla `supervisores` cuyo filtro matchea la solicitud:
  - `ambito`: `todos` (siempre) | `garantia` (solo `es_garantia=true`) | `particular` (solo `es_garantia=false`)
  - `marca`: `null` (todas) | string (solo si coincide con `marca_equipo`, normalizado sin acentos)
  - `estados`: `null`/`[]` (todos) | `text[]` (solo si `estadoNuevo` está en la lista)
- **Header**: TEXT — "Actualización de servicio"
- **Body** (6 params): `supervisor_nombre`, `cliente`, `equipo`, `ciudad`, `tipo_flujo` (Garantía/Particular), `estado_nuevo` (label legible de `ESTADO_LABELS`)
- **Sin botón** (informativo)
- **Propósito**: dar visibilidad a supervisores (p.ej. uno general que ve todo, otro que solo ve garantías MABE) sobre cualquier cambio de estado. La plantilla funciona fuera de la ventana 24h (los supervisores no chatean con el número del negocio).
- **Nota**: `notificarCambioEstado` nunca lanza — si el envío falla, loguea y no rompe la transición que lo disparó.
- **Excepción (2026-06-12, ampliada 2026-08-02)**: para transiciones a `esperando_repuesto` / `repuesto_en_camino` / `repuesto_recibido` de servicios en **garantía**, `notificarCambioEstado` envía `supervisor_repuesto_garantia_v1` (con datos del repuesto) en lugar de esta genérica — con fallback a esta si aquella falla (p.ej. aún no aprobada en Meta).

#### `supervisor_repuesto_garantia_v1` ✅ APPROVED (verificado en vivo 2026-08-25)
- **En script** ✅ (nueva 2026-06-12; ampliada a 9 params 2026-06-16)
- **Disparo**: `notificarCambioEstado(solicitudId, estadoPrevio, estadoNuevo)` cuando `es_garantia=true` y `estadoNuevo` ∈ {`esperando_repuesto`, `repuesto_en_camino`, `repuesto_recibido`} — desde 2026-08-02 `esperando_repuesto` sale DIRECTO de `/api/diagnostico` (el técnico solicita la parte → el supervisor recibe el requerimiento exacto al instante) y `repuesto_en_camino` de `/api/supervisor/guia-envio`. Mismo filtrado por supervisor (`ambito`/`marca`/`estados`) que la genérica. Desde 2026-08-25 también la re-envía el cron `/api/cron/repuesto-recordatorio` (vía `notificarRepuestoSupervisores`, sin filtro `estados`) cuando un caso de garantía lleva 3+ días en `esperando_repuesto` sin guía de envío (cada 3 días, máx 3 re-avisos).
- **Destino**: cada supervisor activo cuyo filtro matchea
- **Header**: TEXT — "Actualización de repuesto"
- **Body** (9 params): `supervisor_nombre`, `novedad` ("Repuesto requerido" | "Repuesto en camino (guía de envío cargada)" | "Repuesto entregado al cliente"), `cliente`, `equipo`, `modelo` (prefijo `[Modelo: X]` de `novedades_equipo`; '—' si no viene), `numero_garantia` (= `numero_serie_factura`), `sku` (lista de `repuestos_pendientes`, excluye cancelados; desde 2026-08-02 incluye descripción y cantidad: `"SKU x2 (descripción)"`), `direccion` (dirección + zona + ciudad), `diagnostico` (`triaje_resultado.diagnostico_tecnico`, saneado a una línea, tope 200; 'Diagnóstico realizado' si no hay)
- **Sin botón** (informativo)
- **Propósito**: que el supervisor tenga los datos con los que se gestiona el repuesto ante la marca (modelo del equipo, No. de garantía, SKU, dirección de despacho y el diagnóstico del técnico) sin abrir el panel. En **particular** los eventos de repuesto siguen llegando con la genérica `supervisor_cambio_estado_v1` (se mantiene como estaba).
- **Nota**: mientras Meta no la apruebe, `notificarCambioEstado` cae automáticamente a la genérica — no se pierde el aviso.

#### `supervisor_bienvenida_v1` ✅ APPROVED (subida 2026-05-30; verificado en vivo 2026-08-25)
- **En script** ✅ (nueva 2026-05-30)
- **Disparo**: `enviarBienvenidaSupervisor(supervisor)`, llamada desde `POST /api/admin/supervisores` justo después de crear un supervisor **activo**.
- **Destino**: el supervisor recién creado (`whatsapp`). Solo si queda `activo=true`.
- **Header**: TEXT — "Bienvenido al equipo de supervisión"
- **Body** (2 params): `supervisor_nombre` (primer nombre), `ambito_descrito` — string en lenguaje natural que arma `describirAmbitoSupervisor(ambito, marca, estados)`: p.ej. "todos los servicios y marcas", "los servicios de garantía de la marca MABE", "los servicios particulares de todas las marcas, solo cuando pasan a: En proceso".
- **Sin botón** (informativo)
- **Propósito**: darle la bienvenida al supervisor, confirmarle su alcance (ámbito + marca + estados) y avisarle que recibirá los cambios de estado por este mismo chat. Funciona fuera de la ventana 24h (el supervisor no chatea con el número del negocio).
- **Nota**: el BODY no empieza ni termina en variable (regla Meta 2388299) — abre con "Hola {{1}}," y cierra con "…bajo tu supervisión." `enviarBienvenidaSupervisor` es best-effort (no lanza); el POST devuelve `whatsapp_bienvenida` para que el admin sepa si salió. Solo se dispara al **crear** (no en PATCH/reactivación) para no spamear.

#### `supervisor_reagendamiento_v1` ✅ APPROVED (verificado en vivo 2026-08-25)
- **En script** ✅ (nueva 2026-06-26)
- **Disparo**: `notificarReagendamientoSupervisores(sol, nuevoHorario)` desde `procesarReagendamientoAdmin()`, cuando el admin cambia la fecha del servicio en `POST /api/admin/reagendar-solicitud` (botón "Cambiar fecha de servicio" del panel).
- **Destino**: cada supervisor **activo** cuyo filtro matchea (mismo `ambito`/`marca` que `supervisor_cambio_estado_v1`). **NO** filtra por `estados`: reprogramar no es un cambio de estado, es on-demand — igual que `notificarRepuestoSupervisores`.
- **Header**: TEXT — "Servicio reprogramado"
- **Body** (6 params): `supervisor_nombre`, `cliente`, `equipo` (`equipoConGarantia`), `ciudad`, `tipo_flujo` (Garantía/Particular), `fecha_nueva` (el `horario_confirmado` nuevo: "lunes, 6 de julio · 8am-12pm")
- **Sin botón** (informativo)
- **Propósito**: dar visibilidad al supervisor de que la fecha del servicio se movió, sin abrir el panel. Es la única vía para avisar a supervisores fuera de la ventana 24h; cliente y técnico se notifican por **texto libre** (ver tabla de texto libre). El BODY abre con "Hola {{1}}," y cierra con "…no necesitas hacer nada." (regla Meta 2388299).
- **Nota**: `notificarReagendamientoSupervisores` nunca lanza — si la plantilla aún no está APPROVED, el envío falla, se loguea y la reprogramación NO se rompe (la fecha ya quedó guardada y cliente/técnico igual reciben su texto libre).

#### `supervisor_codigo_v1` ✅ APPROVED (subida 2026-07-09, aprobación instantánea) + **CABLEADA**
- **En script** ✅ (nueva 2026-07-09) — id Meta `1336778301874920`
- **Categoría**: **AUTHENTICATION** (primera del proyecto) — Meta fija el copy del body/footer; solo se configuran `add_security_recommendation`, `code_expiration_minutes: 10` y el botón `OTP` tipo `COPY_CODE`. Las plantillas AUTHENTICATION se aprueban automáticamente.
- **Disparo**: `enviarCodigoSupervisor(whatsapp, codigo)` desde `POST /api/supervisor/enviar-codigo` — entrada de autoservicio `/supervisor` (el supervisor pone su número, se verifica que exista un supervisor activo y se le envía el OTP).
- **Destino**: el supervisor (`supervisores.whatsapp`)
- **Params**: el código de 6 dígitos va **dos veces** (exigencia de Meta para auth): como parámetro del body Y como parámetro del botón COPY_CODE.
- **Propósito**: OTP de acceso al portal de solo lectura. Al verificarse (`POST /api/supervisor/verificar-codigo`) el server responde con la URL `/supervisor/{portal_token}`. Controles: hash sha256 en BD (nunca el código en claro), 10 min de vida, un solo uso, 5 intentos, cooldown de reenvío 60s, rate limit por IP. Ver `docs/SEGURIDAD.md` § "Entrada de autoservicio con OTP".

#### `supervisor_actualizaciones_v1` ✅ APPROVED (subida 2026-07-11; verificado en vivo 2026-08-25)
- **En script** ✅ (nueva 2026-07-11)
- **Disparo**: manual — `node --env-file=.env.local scripts/enviar-actualizacion-supervisores.mjs` (canal recurrente de novedades; editar la constante `NOVEDADES` del script en cada envío). Flags `--dry` / `--force`.
- **Destino**: cada supervisor **activo** (`supervisores.whatsapp`)
- **Header**: TEXT — "Novedades de Baird Service"
- **Body** (2 params): `supervisor_nombre` (primer nombre), `novedades` — ⚠️ **una sola línea** con las mejoras separadas por `" • "` (los parámetros de Meta no aceptan saltos de línea; el script lo valida).
- **Botón**: URL fija → `${APP_URL}/guia-supervisores.html` ("Ver la guía") — la Guía del Supervisor es pública (noindex) y no contiene tokens, así que es compartible.
- **Propósito**: contarles a los supervisores las mejoras de la plataforma (nuevas funciones, cambios de etiquetas, guías) sin depender de la ventana 24h. Primera edición 2026-07-11: portal de supervisión, renombre de etiquetas de estado, Guía del Supervisor, link a la guía en el informe semanal.
- **Nota**: el BODY no empieza ni termina en variable (regla Meta 2388299) — abre con "Hola {{1}}," y cierra con "…escríbenos por este chat."

#### `valor_actualizado_cliente_v1` ⏳ pendiente de aprobación Meta (subida 2026-05-30, status PENDING)
- **En script** ✅ (nueva 2026-05-30) — id Meta `965589726530805`
- **Disparo**: `enviarValorActualizadoCliente(solicitudId)`, llamada desde `/api/admin/actualizar-valor` cuando el admin ajusta el valor al cliente de un servicio **particular**.
- **Destino**: el cliente (`cliente_telefono`). Solo flujo particular (`es_garantia=false`) con `cotizacion.token` existente.
- **Header**: TEXT — "Actualización de tu cotización"
- **Body** (3 params): `cliente_nombre`, `equipo` (`tipo_equipo marca_equipo`), `nuevo_valor` (formateado con `formatCOP`, sin el símbolo `$` porque la plantilla ya lo antepone)
- **Botón**: URL dinámica → `${APP_URL}/cotizacion/{{1}}` con param = `cotizacion.token` (lleva al cliente a re-aprobar)
- **Propósito**: avisar al cliente que el admin reajustó el precio del servicio. El endpoint reabre la aprobación (estado → `cotizacion_enviada`) para que el cliente confirme el nuevo valor en `/cotizacion/{token}`.
- **Nota**: el BODY no empieza ni termina en variable (regla Meta 2388299) — abre con "Hola {{1}}," (texto + var) y cierra con "…vía Baird Service." `enviarValorActualizadoCliente` no muta estado (eso lo hace el endpoint); solo envía.

---

## Texto libre (no plantillas)

Algunos avisos se envían como **texto libre** (`enviarMensajeTexto`) en vez de plantilla. Requieren ventana 24h del destinatario abierta — si no, Meta los rechaza con error #131047 ("Re-engagement message").

| Disparo | Destino | Por qué texto libre y no plantilla |
|---|---|---|
| Cliente cancela su solicitud | cliente + técnico | Texto dinámico, sin plantilla aprobada hoy |
| Cliente reagenda | cliente + técnico | Idem |
| Admin reprograma fecha (panel) | cliente + técnico | Texto dinámico; los **supervisores** sí reciben plantilla (`supervisor_reagendamiento_v1`) por estar fuera de la ventana 24h |
| Cliente APROBÓ siguiente paso (warranty) | técnico | Confirmación corta |
| Cliente RECHAZÓ siguiente paso | técnico | Confirmación corta |
| Cliente RECHAZÓ cotización | técnico | Confirmación con motivo |
| Cliente APROBÓ "negativa_cliente" | cliente | Cierre amable |
| **Resumen diario de movimientos** (cron 5 pm CO, `/api/cron/resumen-movimientos`) | cada supervisor activo | El informe es largo y con saltos de línea (una línea por movimiento, agrupado por servicio, repuesto en espera): no cabe en un parámetro de plantilla. Se parte en mensajes ≤ 3.900 chars. **Si falla por ventana 24h cae a `supervisor_resumen_diario_v1`** (resumen en una línea + botón al portal). |
| **Respuesta fija del agente de WhatsApp** (fase 0, 2026-11-24; apagada por defecto con `AGENTE_WA_ENABLED`) — `agente-wa/turno-fijo.ts` desde el webhook | quien le escribe a la línea: cliente nuevo, cliente con servicio en curso o técnico (supervisores e internos no) | Es una respuesta a un mensaje que acaba de llegar, así que la ventana de 24 h está abierta: no hace falta plantilla ni aprobación de Meta. Sale una sola vez por conversación. Los textos están en `TEXTOS_FIJOS` (`src/lib/services/agente-wa/respuestas-fijas.ts`) y los aprueba Juan; ver `docs/FLOWS.md` § "Side flow: Mensajes entrantes a la línea" |

**Pendiente**: convertir los textos libres más críticos (cancelación, reagendamiento) en plantillas para que se entreguen siempre. Requiere aprobación Meta.

---

## Imágenes (no son plantillas)

`enviarImagen()` envía imágenes free-form. **Sufren la misma restricción de ventana 24h** que el texto libre — y en customer-first la ventana NO se abre, así que estos envíos suelen fallar.

| Imagen | Origen | Mitigación si falla |
|---|---|---|
| 🪪 Carnet digital del técnico (`/api/carnet/{tecnico_id}`) | `procesarAceptacion()` post-asignación (best-effort) | Va como HEADER IMAGE de `tecnico_asignado_cliente_v7` / `tecnico_asignado_particular_v2` (no requiere ventana) y se renderiza en `/servicio/{cliente_token}` |

**Hasta 2026-10-10** acá salían DOS imágenes: la foto de perfil y la **foto de la cédula** del técnico. La cédula es PII sensible (Ley 1581/2012) y **ya no se envía ni se muestra al cliente en ningún canal** — solo el carnet (`src/lib/utils/carnet.ts`: foto de perfil, nombre, tipo y número de documento; la IMAGEN de la cédula no). La foto completa queda únicamente en `/admin/tecnicos/[id]`.

---

## Variables de entorno relacionadas

```
WHATSAPP_API_TOKEN          # System User token "baird-api" — permanente
WHATSAPP_PHONE_ID           # 1148716061648720 — phone ID del número
WHATSAPP_WEBHOOK_VERIFY_TOKEN  # handshake con Meta
WHATSAPP_WEBHOOK_SECRET     # HMAC-SHA256 para firmar webhook
WABA_ID                     # default: 2354953275016882 (en script)
BAIRD_TEST_PHONE_WHITELIST  # opcional, CSV de digits — filtra envíos en dev
```

Si rotas el token: actualiza `WHATSAPP_API_TOKEN` en Vercel **y** re-deploy. Los tokens de System User no expiran.

---

## Ex-backlog — plantillas de gaps: aprobadas y CABLEADAS (2026-07-06)

Cubrían los gaps detectados al revisar el flujo de garantía (2026-05-08). Los JSON de abajo quedan como referencia histórica; el contenido canónico ya vive en `scripts/upload-templates.mjs` (entradas 26–32).

> ✅ **Cerrado 2026-07-06:** las 7 plantillas — `solicitud_expirada_cliente_v1` (A), `paso_aprobado_cliente_v1` (B), `paso_rechazado_cliente_v1` (C), `paso_resuelto_tecnico_v1` (D), `gestionar_servicio_v1` (F), `servicio_confirmado_tecnico_v1` (I), `horario_confirmado_cliente_v1` (J) — están APPROVED en Meta y **6 quedaron cableadas en código** (probadas en vivo antes del deploy): A en el cron `horario-recordatorio`; B, C y D en `/api/verificar-paso`; I en `confirmarServicioCliente`; J en `confirmarHorarioSolicitud`. Todas best-effort con fallback al comportamiento previo (texto libre o nada). **F (`gestionar_servicio_v1`) quedó a propósito SIN disparo automático**: el botón de J ya entrega el mismo link `/servicio/{cliente_token}` — enviarla además sería redundante al mismo destinatario. Queda disponible para reenvíos manuales.

### Alta prioridad (cierran gaps activos en producción)

#### A. `solicitud_expirada_cliente_v1`
**Gap**: cuando el cron `horario-recordatorio` mueve a `sin_agendar` tras 36h sin confirmación, el cliente NO recibe ningún mensaje. Queda pensando que el horario sigue abierto.
**Disparo sugerido**: agregar a `/api/cron/horario-recordatorio` justo después del UPDATE a `sin_agendar`.

```js
{
  name: 'solicitud_expirada_cliente_v1',
  category: 'UTILITY',
  language: 'es',
  components: [
    {
      type: 'BODY',
      text:
        'Hola {{1}}, no recibimos la confirmación de horario para tu {{2}} y por eso cerramos la solicitud. ' +
        'Si todavía necesitas el servicio, puedes crear una nueva en cualquier momento.',
      example: { body_text: [['Juan', 'Lavadora Mabe']] },
    },
    {
      type: 'BUTTONS',
      buttons: [
        { type: 'URL', text: 'Crear nueva solicitud', url: `${APP_URL}/solicitar`, example: [`${APP_URL}/solicitar`] },
      ],
    },
    { type: 'FOOTER', text: 'Baird Service' },
  ],
}
```

#### B. `paso_aprobado_cliente_v1`
**Gap**: cuando cliente aprueba `reparar` o `negativa_cliente` en `/verificar-paso`, hoy se le manda solo texto libre — depende de ventana 24h. Muchos clientes no reciben confirmación por WhatsApp.
**Disparo sugerido**: en `/api/verificar-paso` para `reparar` y `negativa_cliente`, reemplazar el texto libre por esta plantilla.

```js
{
  name: 'paso_aprobado_cliente_v1',
  category: 'UTILITY',
  language: 'es',
  components: [
    {
      type: 'BODY',
      text:
        '✅ Hola {{1}}, registramos tu aprobación para tu {{2}}.\n\n' +
        'Acción: {{3}}\n\n' +
        '{{4}}',
      example: {
        body_text: [[
          'Juan',
          'Lavadora Mabe',
          'Proceder con la reparación',
          'El técnico Carlos procederá según lo acordado. Te avisaremos al completar el servicio.',
        ]],
      },
    },
    { type: 'FOOTER', text: 'Baird Service' },
  ],
}
```

#### C. `paso_rechazado_cliente_v1`
**Gap**: cliente rechaza paso en `/verificar-paso` → estado=en_disputa, pero solo ve in-app. Sin plantilla de confirmación. **Disparo sugerido**: en `/api/verificar-paso` rama rechazo.

```js
{
  name: 'paso_rechazado_cliente_v1',
  category: 'UTILITY',
  language: 'es',
  components: [
    {
      type: 'BODY',
      text:
        'Hola {{1}}, registramos tu rechazo del siguiente paso propuesto para tu {{2}}.\n\n' +
        'El equipo de Baird Service se pondrá en contacto contigo en las próximas horas para resolver la situación. ' +
        'Mientras tanto, no realices ningún pago al técnico.',
      example: { body_text: [['Juan', 'Lavadora Mabe']] },
    },
    { type: 'FOOTER', text: 'Baird Service' },
  ],
}
```

#### D. `paso_resuelto_tecnico_v1`
**Gap**: cuando cliente aprueba/rechaza el siguiente paso, al técnico solo se le manda texto libre — depende de su ventana 24h.
**Disparo sugerido**: en `/api/verificar-paso`, ambas ramas, reemplazar texto libre por plantilla con dos parámetros (decisión + acción).

```js
{
  name: 'paso_resuelto_tecnico_v1',
  category: 'UTILITY',
  language: 'es',
  components: [
    {
      type: 'BODY',
      text:
        'Hola {{1}}, el cliente {{2}} {{3}} el siguiente paso para {{4}}.\n\n' +
        '{{5}}',
      example: {
        body_text: [[
          'Carlos',
          'Juan Pérez',
          'APROBÓ',
          'Lavadora Mabe',
          'Procede según lo acordado. Si llegas a sospechar algo, contacta a Baird Service antes de actuar.',
        ]],
      },
    },
    {
      type: 'BUTTONS',
      buttons: [
        { type: 'URL', text: 'Abrir portal', url: `${APP_URL}/tecnico/{{1}}`, example: [`${APP_URL}/tecnico/...`] },
      ],
    },
  ],
}
```

#### E. `repuesto_recibido_tecnico_v1` ✅ PROMOVIDA (2026-05-29)
Ya no está en backlog: se agregó al script y al catálogo (sección "Post-decisión cliente"). La versión final tiene **4 params** (`nombre`, `equipo`, `cliente`, `fecha_tentativa` + botón portal) — diverge del borrador de 3 params de este backlog porque se dispara **después** de que el cliente elige fecha (no al recibir el repuesto), así que incluye la fecha tentativa. Ver entrada de catálogo y `scripts/upload-templates.mjs`.

#### F. `gestionar_servicio_v1`
**Gap**: el cliente accede al portal `/servicio/{cliente_token}` solo si abre un webview que contenga el `<GestionarServicioLink>` (hoy en /horario, /verificar-paso, /cotizacion). Ideal sería tenerlo en WhatsApp directo en momentos clave.
**Disparo sugerido**: opt-in. Inicialmente, agregar al final de `/api/confirmar-horario` para que el cliente reciba el portal-link justo después de elegir horario.

```js
{
  name: 'gestionar_servicio_v1',
  category: 'UTILITY',
  language: 'es',
  components: [
    {
      type: 'BODY',
      text:
        'Hola {{1}}, este es tu enlace permanente para gestionar el servicio de tu {{2}}.\n\n' +
        '🔧 Desde acá puedes cancelar o cambiar la fecha en cualquier momento mientras el técnico no haya completado el servicio.',
      example: { body_text: [['Juan', 'Lavadora Mabe']] },
    },
    {
      type: 'BUTTONS',
      buttons: [
        { type: 'URL', text: 'Gestionar servicio', url: `${APP_URL}/servicio/{{1}}`, example: [`${APP_URL}/servicio/...`] },
      ],
    },
    { type: 'FOOTER', text: 'Baird Service' },
  ],
}
```

### Media prioridad (mejoran UX, no son bloqueantes)

#### G. `tecnico_asignado_cliente_v7` con HEADER IMAGE — ✅ IMPLEMENTADO en código (2026-10-10), pendiente subir a Meta
La `_v7` (garantía) y `tecnico_asignado_particular_v2` (particular) están en `scripts/upload-templates.mjs` con `HEADER IMAGE` = **carnet digital** (`/api/carnet/{tecnico_id}`, no la foto de la cédula) + botón "Ver mi servicio". `procesarAceptacion` ya las intenta primero con fallback a `_v6`/`_v1`. Falta: `node --env-file=.env.local scripts/upload-templates.mjs tecnico_asignado_cliente_v7` (y `tecnico_asignado_particular_v2`) y esperar APPROVED — el script sube la muestra `scripts/muestra-carnet.png` como `header_handle` vía Resumable Upload (mismo mecanismo que `_sampleDoc`). Ver catálogo § Asignación.

#### H. `cotizacion_cliente_v3` — ✅ CERRADO (2026-07-06)
La `_v3` fue subida, APPROVED por Meta y cableada en `enviarCotizacionCliente()` con fallback a `_v2`. El cliente ya recibe diagnóstico + total único con IVA + botón "Aprobar cotización". El mismo día se cableó `cotizacion_aprobada_tecnico_v3` (pago neto del técnico separado del total del cliente) en `notificarCotizacionAprobada()`.

#### J. `horario_confirmado_cliente_v1`
**Gap (H1, H2 en FLOWS.md)**: tras elegir horario en `/horario/{token}`, el cliente solo ve confirmación in-app — no recibe WhatsApp de "horario registrado, buscando técnico". Cierra el webview y queda en suspenso hasta que un técnico acepte (puede tardar horas) o que abra de nuevo la URL.

**Disparo sugerido**: en `/api/confirmar-horario` después de `notificarTecnicos`. Body con 4 params (cliente, equipo, horario, ciudad).

```js
{
  name: 'horario_confirmado_cliente_v1',
  category: 'UTILITY',
  language: 'es',
  components: [
    {
      type: 'BODY',
      text:
        '✅ Hola {{1}}, registramos el horario para tu {{2}}:\n\n' +
        '🕐 {{3}}\n\n' +
        'Estamos buscando un técnico verificado en {{4}}. Te avisaremos por WhatsApp cuando alguno acepte tu servicio.',
      example: { body_text: [['Juan', 'Lavadora Mabe', 'lunes 12 de mayo · 8am-12pm', 'Bogotá']] },
    },
    { type: 'FOOTER', text: 'Baird Service' },
  ],
}
```

Variante opcional con HEADER + URL button al portal:

```js
// Si quieres incluir botón al portal del cliente (recomendado).
// Requiere parámetro extra para cliente_token.
{
  ...,
  components: [
    { type: 'HEADER', format: 'TEXT', text: 'Horario confirmado' },
    {
      type: 'BODY',
      text: 'Hola {{1}}, registramos el horario para tu {{2}}: {{3}}.\n\n' +
            'Estamos buscando técnico verificado en {{4}}. Te avisaremos cuando alguno acepte.',
      example: { body_text: [['Juan', 'Lavadora Mabe', 'lunes 12 de mayo · 8am-12pm', 'Bogotá']] },
    },
    {
      type: 'BUTTONS',
      buttons: [
        { type: 'URL', text: 'Gestionar servicio', url: `${APP_URL}/servicio/{{1}}`, example: [`${APP_URL}/servicio/...`] },
      ],
    },
    { type: 'FOOTER', text: 'Baird Service' },
  ],
}
```

### Baja prioridad (nice to have)

#### I. `servicio_confirmado_tecnico_v1`
**Gap**: cuando el cliente confirma satisfacción del servicio (estado=completada), el técnico no recibe aviso WhatsApp del cierre exitoso. Solo lo ve si abre el portal.
**Solución**: plantilla simple de cierre con calificación.

```js
{
  name: 'servicio_confirmado_tecnico_v1',
  category: 'UTILITY',
  language: 'es',
  components: [
    {
      type: 'BODY',
      text:
        '✅ Hola {{1}}, el cliente {{2}} confirmó satisfacción del servicio de {{3}}. ' +
        'Calificación: {{4}}/10.\n\n' +
        'Servicio cerrado exitosamente. Próxima liquidación te llegará en el ciclo correspondiente.',
      example: { body_text: [['Carlos', 'Juan Pérez', 'Lavadora Mabe', '10']] },
    },
    { type: 'FOOTER', text: 'Baird Service' },
  ],
}
```

---

## Checklist rápido antes de mergear cambios de plantilla

- [ ] La plantilla está en `scripts/upload-templates.mjs` con su definición JSON exacta.
- [ ] Documentación actualizada en `docs/WHATSAPP_TEMPLATES.md` (este archivo).
- [ ] Si impacta flujo: `docs/FLOWS.md` actualizado.
- [ ] Si es plantilla nueva: nombre versionado (`_v1`, `_v2`, etc.).
- [ ] Subida a Meta: `node --env-file=.env.local scripts/upload-templates.mjs <nombre>`.
- [ ] Verificada como `APPROVED` con `--check` antes del deploy del código que la usa.
- [ ] Si reemplaza una plantilla anterior: la anterior queda como deprecated en docs hasta que ningún código la use; **no borrar** durante el cooldown.
