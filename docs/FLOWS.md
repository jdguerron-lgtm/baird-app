# Flujos de servicio — Baird Service

> Documento canónico de los flujos end-to-end con cada plantilla WhatsApp,
> punto de decisión del cliente, y verificación de continuidad de la
> comunicación.
>
> **Última actualización: 2026-05-10** (particular elimina admin pricing gate;
> técnico ingresa costo directo y sistema calcula con IVA + margen Baird).
> Reemplaza a `docs/historico/FLUJOS-USUARIO-v1.md` (obsoleto, state machine v1).

> 🧭 **Ver también**:
> - `docs/INDEX.md` — hub de navegación. Si llegaste acá sin contexto, empezá por ahí.
> - `docs/TARIFAS.md` — modelo MABE garantía (Tipo D + bonos + weekend) y particular (× 1.19 × 1.10).
> - `docs/PROTOCOLO-VISITA.md` — verificación T-24h / T-2h / llegada / no-show.
> - `docs/WHATSAPP_TEMPLATES.md` — catálogo de las plantillas Meta + proceso de cambio.
> - `supabase/migrations/README.md` — estados, columnas, hotfixes pendientes.
> - `CLAUDE.md` — convenciones, gotchas, env vars.

---

## Tabla de contenido

1. [Principios del diseño](#principios-del-diseño)
2. [Flujo GARANTÍA (es_garantia=true)](#flujo-garantía-es_garantiatrue)
3. [Flujo PARTICULAR (es_garantia=false)](#flujo-particular-es_garantiafalse)
4. [Side flow: Cliente cancela / reagenda](#side-flow-cliente-cancela--reagenda)
5. [Side flow: Notificación a supervisores](#side-flow-notificación-a-supervisores)
6. [Puntos de decisión del cliente — verificación](#puntos-de-decisión-del-cliente--verificación)
7. [Catálogo de plantillas WhatsApp](#catálogo-de-plantillas-whatsapp)
8. [Estados terminales y continuidad de comunicación](#estados-terminales-y-continuidad-de-comunicación)
9. [Gaps conocidos](#gaps-conocidos)

---

## Principios del diseño

1. **Customer-first scheduling.** Toda solicitud (garantía o particular) arranca con el cliente proponiendo y confirmando el horario antes de notificar técnicos. No hay diferencia entre los dos flujos en este paso.
2. **Sin admin pricing gate en garantía (2026-08-02)**. Garantía + `esperar_repuesto` pasa DIRECTO del diagnóstico a `esperando_repuesto` — sin `pendiente_pricing` (tiempo de entrega) ni aprobación previa del cliente. El supervisor recibe el requerimiento exacto (SKU + descripción + cantidad) y sube la **guía de envío** desde su portal → `repuesto_en_camino` → el cliente agenda la visita de finalización. En particular el técnico ingresa su costo y el sistema calcula con IVA + margen Baird automáticamente; `pendiente_pricing` queda solo para particular + esperar_repuesto. Ver [docs/TARIFAS.md](./TARIFAS.md) y [docs/MAQUINA-DE-ESTADOS.md](./MAQUINA-DE-ESTADOS.md).
3. **Cliente siempre tiene la última palabra.** En ambos flujos hay un paso de aprobación explícito tras el diagnóstico (verificar paso para garantía, aprobar cotización para particular).
4. **Self-service durante todo el ciclo.** El cliente puede cancelar o reagendar desde `/servicio/{cliente_token}` mientras el estado lo permita.
5. **Audit append-only.** Cancelaciones, reagendamientos y cambios admin escriben en `solicitud_eventos` sin borrado.
6. **Atomic state transitions** para evitar race conditions cuando dos partes actúan al tiempo.

---

## Flujo GARANTÍA (es_garantia=true)

La marca (Mabe/GE) paga a Baird vía tarifa por código de complejidad. El cliente no paga. El técnico recibe pago + bono TSS por pronta solución.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ 1. CREACIÓN DE SOLICITUD                                                 │
│ Origen: /solicitar (cliente) o /admin/carga-masiva (admin Excel)         │
│ POST /api/solicitar  →  src/app/api/solicitar/route.ts                   │
│                                                                           │
│ DB:  estado=pendiente_horario                                            │
│      horario_token=uuid (acción específica)                              │
│      cliente_token=uuid (durable, para /servicio portal)                 │
│                                                                           │
│ /solicitar (2026-08-02): AUTO-AGENDA la opción 1 del formulario          │
│ (fallback opción 2) vía confirmarHorarioSolicitud — mismo mecanismo que  │
│ particular (v3 2026-07-06). El cliente ya dio fechas + TyC en el         │
│ formulario; NO se le vuelven a pedir por WhatsApp. Salta directo al      │
│ paso 2 con 📩 horario_confirmado_cliente_v1 + notificarTecnicos inline.  │
│                                                                           │
│ Solo carga masiva (Excel sin fechas) y el fallback (ambas opciones sin   │
│ cupo) siguen el camino customer-first:                                   │
│ 📩 → CLIENTE: cliente_seleccion_horario_v2                               │
│   Header: "Solicitud recibida en Baird Service"                          │
│   Body: cliente, equipo, horario_1, horario_2                            │
│   Botón: "Confirmar horario" → /horario/{horario_token}                  │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  (cliente abre webview — solo camino customer-first)
┌──────────────────────────────────────────────────────────────────────────┐
│ 1b. (TIMEOUT — opcional) Si pasan 24h sin confirmar                      │
│ Cron /api/cron/horario-recordatorio ejecuta cada 1h                      │
│                                                                           │
│ 📩 → CLIENTE: recordatorio_horario_v2                                    │
│   Body: cliente, equipo                                                  │
│   Botón: "Confirmar horario" (mismo horario_token)                       │
│                                                                           │
│ Si pasan 36h totales sin confirmar:                                      │
│   → estado=sin_agendar (terminal)                                        │
│   ⚠️ NO se envía plantilla final al cliente — gap conocido (ver §8)     │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 2. CLIENTE CONFIRMA HORARIO                                              │
│ POST /api/confirmar-horario { token, horario }                           │
│                                                                           │
│ Validación de agenda (agenda.service, 2026-06-12):                       │
│  - Mínimo PASADO MAÑANA (TZ Colombia, desde 2026-10-27) — ni hoy ni mañana.│
│  - Cupo por slot (día + franja): máx MAX_RESERVAS_POR_FRANJA (3)         │
│    reservas activas. La UI desactiva franjas llenas vía                  │
│    GET /api/disponibilidad-horario; el rechazo real es server-side.      │
│  - Aplica igual en /api/reprogramar-repuesto y reagenda self-service.    │
│                                                                           │
│ DB:  estado=notificada                                                   │
│      horario_confirmado=<string elegido>                                 │
│      fecha_visita_at=<slot: día + hora inicio franja>                    │
│      tyc_aceptados_at, tyc_version                                       │
│                                                                           │
│ Backend dispara notificarTecnicos(solicitudId).                          │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 3. NOTIFICAR TÉCNICOS COMPATIBLES                                        │
│ Filtro: especialidad ≈ tipo_equipo + ciudad ≈ ciudad_pueblo +            │
│         estado_verificacion='verificado'                                 │
│                                                                           │
│ Por cada técnico (en paralelo):                                          │
│   notificaciones_whatsapp.insert(token=uuid)                             │
│                                                                           │
│ 📩 → TÉCNICO N: nueva_solicitud_v4                                       │
│   Body: nombre, equipo, problema, ubicacion, horario, "GARANTIA - Sin    │
│         cobro"                                                           │
│   Botón: "Aceptar" → /aceptar/{token_notif}                              │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  (un técnico hace click)
┌──────────────────────────────────────────────────────────────────────────┐
│ 4. ACEPTACIÓN ATÓMICA                                                    │
│ procesarAceptacion(token, horarioSeleccionado?) en whatsapp.service.ts   │
│                                                                           │
│ 2026-07-21: en /aceptar el técnico puede ESCOGER entre los horarios      │
│ propuestos por el cliente (horario_visita_1/2 + el ya confirmado; se     │
│ ocultan opciones con fecha pasada). Solo se admite un valor de ese       │
│ conjunto — nunca texto arbitrario. Si elige uno ≠ al confirmado:         │
│   - validarHorarioAgendable (cupo franja + mín. pasado mañana); si falla →    │
│     { ganado:false, reintentar:true } SIN asignar (la UI vuelve a idle   │
│     para escoger el otro horario)                                        │
│   - si pasa → el mismo UPDATE atómico también setea horario_confirmado,  │
│     horario_confirmado_at y fecha_visita_at + evento 'reagendamiento'    │
│     (actor tecnico) en solicitud_eventos                                 │
│                                                                           │
│ UPDATE solicitudes_servicio                                              │
│   SET tecnico_asignado_id=X, estado='asignada' [, horario_confirmado…]   │
│   WHERE id=Y AND tecnico_asignado_id IS NULL  ← guard atómico            │
│                                                                           │
│ Solo el primer técnico gana. Los demás reciben:                          │
│ 📩 → TÉCNICOS perdedores: servicio_no_disponible_v3                      │
│                                                                           │
│ Al ganador:                                                              │
│ 📩 → TÉCNICO ganador: servicio_asignado_tecnico_v4                       │
│   Body: nombre, cliente, equipo, direccion, "GARANTIA - Sin cobro",      │
│         teléfono cliente                                                 │
│   Botón: "Ver portal" → /tecnico/{portal_token}                          │
│                                                                           │
│ Al cliente:                                                              │
│ 📩 → CLIENTE: tecnico_asignado_cliente_v7 (2026-10-10)                   │
│   Header IMAGE: carnet digital /api/carnet/{tecnico_id}                  │
│   Body: cliente, técnico, equipo, horario, teléfono técnico              │
│   Botón: "Ver mi servicio" → /servicio/{cliente_token}                   │
│   Fallback (si _v7 no está APPROVED): tecnico_asignado_cliente_v6        │
│                                                                           │
│ 🪪 → CLIENTE: imagen free-form del carnet digital (best-effort)          │
│      (caption: "🪪 Carnet digital de {nombre} — tu técnico…")             │
│                                                                           │
│ ⚠️ La imagen free-form exige ventana 24h del cliente (en customer-first  │
│    NO está abierta → error #131047). El canal durable es el HEADER de    │
│    la plantilla _v7 + el carnet en /servicio/{cliente_token}.            │
│ 🔒 La FOTO DE LA CÉDULA ya NO se envía ni se muestra al cliente (PII):   │
│    el carnet trae tipo + número (2 primeros dígitos ocultos) y el cliente │
│    lo compara con la cédula física al llegar. Ver src/lib/utils/carnet.ts│
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  (técnico llega al sitio)
┌──────────────────────────────────────────────────────────────────────────┐
│ 5. DIAGNÓSTICO POR EL TÉCNICO                                            │
│ Página /tecnico/{portal_token}/diagnostico/{id}                          │
│                                                                           │
│ Tech firma oath, sube evidencias (foto/video del fallo), describe        │
│ diagnóstico, selecciona complejidad, código de falla, productos          │
│ necesarios (SKU+desc+cantidad) y productos recomendados (sin precio).    │
│ Elige siguiente paso (4 opciones).                                       │
│                                                                           │
│ POST /api/diagnostico                                                    │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
            ┌─────────┬───────────┼─────────────┬──────────────┐
            │         │           │             │              │
            ▼         ▼           ▼             ▼              ▼
       reparar   esperar_repuesto  no_reparable  negativa_cliente
            │         │           │             │
            │         ▼           │             │
            │  ┌────────────────────────────┐   │
            │  │ esperando_repuesto DIRECTO │   │
            │  │ (2026-08-02: sin pendiente_│   │
            │  │  pricing ni aprobación     │   │
            │  │  previa del cliente)       │   │
            │  │ 📩 CLIENTE esperando_      │   │
            │  │   repuesto_cliente_v1      │   │
            │  │ 📩 TÉCNICO esperando_      │   │
            │  │   repuesto_tecnico_v1      │   │
            │  │ 📩 SUPERVISORES supervisor_│   │
            │  │   repuesto_garantia_v1     │   │
            │  │   (SKU x cant + descripción│   │
            │  │    + dirección + diagnóst.)│   │
            │  │ → sigue en 6a (guía envío) │   │
            │  └────────────────────────────┘   │
            │                     │             │
            ▼                     ▼             ▼
   ┌──────────────────────────────────────────────────────────────────────┐
   │ 6. VERIFICACIÓN POR EL CLIENTE                                       │
   │ DB: estado=aprobacion_paso_pendiente                                 │
   │     verificacion_paso_token=uuid                                     │
   │                                                                       │
   │ 📩 → CLIENTE: verificar_siguiente_paso_v2                            │
   │   Body: cliente, técnico, equipo, diagnóstico, acción propuesta      │
   │   Botón: "Aprobar paso" → /verificar-paso/{verificacion_paso_token}  │
   │                                                                       │
   │ Cliente abre el webview y ve:                                        │
   │   - Saludo + nombre del técnico                                      │
   │   - Diagnóstico técnico completo                                     │
   │   - Acción propuesta (con icono según paso) + detalle del repuesto   │
   │     si aplica                                                         │
   │   - Recordatorio T&C ("no pagues directo al técnico")                │
   │   - Botón verde "✅ Aprobar — {acción}"                              │
   │   - Botón rojo "🚫 No estoy de acuerdo" (abre textarea de motivo)    │
   └──────────────────────────────────────────────────────────────────────┘
                                  │
                       ┌──────────┴──────────┐
                       ▼                     ▼
                  APROBADO                 RECHAZADO
                       │                     │
                       ▼                     ▼
   ┌──────────────────────────┐  ┌──────────────────────────────────┐
   │ POST /api/verificar-paso │  │ POST /api/verificar-paso         │
   │ { decision: 'aprobado' } │  │ { decision: 'rechazado',         │
   │                          │  │   comentario: '...' }            │
   │ Transiciona según paso:  │  │                                  │
   │  - reparar →             │  │ DB: estado=en_disputa            │
   │    en_proceso            │  │ verificacion_paso_decision=      │
   │  - esperar_repuesto →    │  │   'rechazado'                    │
   │    esperando_repuesto    │  │                                  │
   │    (LEGACY 2026-08-02:   │  │                                  │
   │     ya no llega aquí —   │  │                                  │
   │     va directo desde el  │  │                                  │
   │     diagnóstico)         │  │                                  │
   │  - no_reparable →        │  │ 📩 → TÉCNICO: texto libre        │
   │    finalizado_sin_       │  │   "Cliente RECHAZÓ. No procedas. │
   │    reparacion (terminal) │  │    Admin contactará."            │
   │  - negativa_cliente →    │  │                                  │
   │    reparacion_rechazada  │  │ Admin debe intervenir manualmente│
   │    (terminal)            │  │ desde /admin/solicitudes/[id].   │
   │                          │  │                                  │
   │ Plus WhatsApps:          │  │                                  │
   │  Si reparar:             │  │                                  │
   │   📩 → CLIENTE texto:    │  │                                  │
   │     "Aprobaste reparación│  │                                  │
   │      Te avisamos al      │  │                                  │
   │      completar"          │  │                                  │
   │   📩 → TÉCNICO texto:    │  │                                  │
   │     "APROBÓ - procede"   │  │                                  │
   │  Si esperar_repuesto:    │  │                                  │
   │   📩 → CLIENTE:          │  │                                  │
   │     esperando_repuesto_  │  │                                  │
   │     cliente_v1           │  │                                  │
   │     (sku + desc + tiempo)│  │                                  │
   │   📩 → TÉCNICO:          │  │                                  │
   │     esperando_repuesto_  │  │                                  │
   │     tecnico_v1 ⏳        │  │                                  │
   │     (No. garantía + SKU  │  │                                  │
   │      + dirección cliente)│  │                                  │
   │   📩 → SUPERVISORES:     │  │                                  │
   │     supervisor_repuesto_ │  │                                  │
   │     garantia_v1 ⏳       │  │                                  │
   │     (vía notificarCambio │  │                                  │
   │      Estado, mismos datos│  │                                  │
   │      de gestión)         │  │                                  │
   │  Si no_reparable:        │  │                                  │
   │   📩 → CLIENTE:          │  │                                  │
   │     finalizado_sin_      │  │                                  │
   │     reparacion_v1        │  │                                  │
   │     (motivo, terminal)   │  │                                  │
   │  Si negativa_cliente:    │  │                                  │
   │   📩 → CLIENTE texto:    │  │                                  │
   │     "Decisión registrada"│  │                                  │
   └──────────────────────────┘  └──────────────────────────────────┘
                       │
                       ▼  (rama "reparar" → en_proceso)
┌──────────────────────────────────────────────────────────────────────────┐
│ 6a. (Si esperar_repuesto) SUPERVISOR SUBE GUÍA DE ENVÍO (2026-08-02)     │
│ Página /supervisor/{portal_token}/{id} → sección "Repuesto y guía"       │
│ POST /api/supervisor/guia-envio (multipart: token, id, archivo, n° guía) │
│                                                                           │
│ DB:  estado=esperando_repuesto → repuesto_en_camino (UPDATE atómico)     │
│      + guia_envio_url/numero/at/por + reprogramacion_token (uuid)        │
│                                                                           │
│ 📩 → CLIENTE: repuesto_en_camino_cliente_v1 ⏳ (fallback                 │
│   repuesto_recibido_cliente_v2)                                          │
│   Body: cliente, equipo, n° guía, técnico                                │
│   Botón: "Agendar visita" → /reprogramar-repuesto/{token} — agenda la    │
│   VISITA DE FINALIZACIÓN (mismo mecanismo del agendamiento inicial:      │
│   franja + cupo + fecha_visita_at)                                       │
│ 📩 → TÉCNICO: repuesto_en_camino_tecnico_v1 ⏳ (fallback                 │
│   repuesto_llegado_tecnico_v1) — el servicio sigue en su portal          │
│ 📩 → SUPERVISORES: supervisor_repuesto_garantia_v1 (novedad "Repuesto    │
│   en camino")                                                            │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  (cliente agenda → 6c; o camino alterno admin ↓)
┌──────────────────────────────────────────────────────────────────────────┐
│ 6b. (Camino alterno sin guía) ADMIN / TÉCNICO MARCA REPUESTO RECIBIDO    │
│ Página /admin/repuestos                                                  │
│ POST /api/repuesto-recibido { repuestoId }                               │
│ — o el TÉCNICO desde su card (2026-10-23): "📦 Llegó el repuesto" junto  │
│   a "📞 Llamar" en esperando_repuesto | repuesto_en_camino               │
│   POST /api/tecnico/repuesto-recibido { portalToken, solicitudId }       │
│   (mismos efectos, evento actor 'tecnico', sin aviso al propio técnico)  │
│                                                                           │
│ Cuando todos los repuestos de la solicitud están 'recibido':             │
│ DB:  estado=esperando_repuesto → repuesto_recibido                       │
│      + repuesto_recibido_at = now()                                      │
│      + reprogramacion_token (uuid)                                       │
│                                                                           │
│ 📩 → CLIENTE: repuesto_recibido_cliente_v2                               │
│   Body: cliente, equipo, técnico                                         │
│   Botón: "Elegir nueva fecha" → /reprogramar-repuesto/{token}            │
│ 📩 → TÉCNICO: repuesto_llegado_tecnico_v1 ⏳ (2026-06-12)                │
│   "El repuesto ya fue entregado; el cliente está eligiendo nueva fecha". │
│ 📩 → SUPERVISORES: supervisor_repuesto_garantia_v1 ⏳ (garantía: No.     │
│   garantía + SKU + dirección) | particular: supervisor_cambio_estado_v1. │
│                                                                           │
│ ⚠️ BUG FIX 2026-05-29: antes saltaba directo a en_proceso con la fecha   │
│ vieja. Pueden pasar SEMANAS entre el diagnóstico y la llegada del        │
│ repuesto → la fecha original queda obsoleta. Ahora el cliente reprograma.│
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  (cliente abre el link del botón)
┌──────────────────────────────────────────────────────────────────────────┐
│ 6c. (Si esperar_repuesto) CLIENTE AGENDA LA VISITA DE FINALIZACIÓN       │
│ Página /reprogramar-repuesto/{reprogramacion_token}                      │
│ POST /api/reprogramar-repuesto { token, horario }                        │
│                                                                           │
│ DB:  estado=repuesto_en_camino | repuesto_recibido → en_proceso          │
│      (UPDATE atómico) + fecha_visita_at (registrada en agenda/calendario)│
│      + horario_confirmado = horario | reprogramacion_token = null        │
│                                                                           │
│ 📩 → TÉCNICO: repuesto_recibido_tecnico_v1                               │
│   Body: técnico, equipo, cliente, fecha tentativa                        │
│   Botón: "Abrir portal" → /tecnico/{portal_token}                        │
│   La fecha es TENTATIVA: el técnico la confirma según su disponibilidad. │
└──────────────────────────────────────────────────────────────────────────┘

> ℹ️ **Esperar repuesto NO bloquea el cierre (2026-10-23).** En los tres estados
> de repuesto la card del técnico sigue mostrando "Completar servicio": si
> consiguió el repuesto por otra vía o resolvió sin él, completa normal (paso 7)
> y `/api/completar-servicio` (con `estadoPrevio`) marca los `repuestos_pendientes`
> como recibidos y deja un evento `nota_admin` (`origen='completar_desde_repuesto'`).

> ℹ️ **Gap conocido (verificado 2026-06-02): segunda visita SIN repuesto.**
> Los pasos 6b/6c de arriba solo se disparan vía `esperar_repuesto` (exige SKU).
> NO hay camino para agendar una segunda visita cuando la reparación necesita
> otro día pero no requiere repuesto (`reparar` cierra en la misma visita).
> Opciones para cerrar el gap: ver `docs/mejoras-futuras/segunda-visita/README.md`.
                                  │
                                  ▼  (técnico hace la reparación)
┌──────────────────────────────────────────────────────────────────────────┐
│ 7. COMPLETAR SERVICIO                                                    │
│ Página /tecnico/{portal_token}/completar/{id}                            │
│ Tech sube fotos finales, checklist, firma del cliente, GPS de salida.    │
│                                                                           │
│ POST /api/completar-servicio                                             │
│ DB:  estado=confirmacion_pendiente                                       │
│                                                                           │
│ 📩 → CLIENTE: confirmar_servicio_v4                                      │
│   Body: cliente, técnico, equipo                                         │
│   Botón: "Confirmar servicio" → /confirmar/{confirmacion_token}          │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                       ┌──────────┴──────────┐
                       ▼                     ▼
             SATISFECHO + rating       REPORTA PROBLEMA
                       │                     │
                       ▼                     ▼
              estado=completada       estado=en_disputa
              (terminal)              (admin)
                                  │
                       ▼  (cron de 10 min)
┌──────────────────────────────────────────────────────────────────────────┐
│ 7b. GPS FOLLOWUP (silencioso)                                            │
│ Cron /api/cron/gps-followup ejecuta cada 10 min.                         │
│ 30+ min después de completar, valida si el ping post-visita del técnico  │
│ está a <100m de la dirección del cliente.                                │
│ Si sí → evidencias_servicio.gps_flagged=true.                            │
│ Visible en /admin/gps-alertas. NO genera notificación al cliente —       │
│ es señal interna para investigación.                                     │
└──────────────────────────────────────────────────────────────────────────┘
```

---

## Flujo PARTICULAR (es_garantia=false)

El cliente paga a Baird por el servicio. **Desde 2026-05-10 el técnico ingresa su costo directamente** y el sistema calcula el total al cliente con IVA 19% + margen Baird 10% (`Total_Cliente = costoTecnico × 1.19 × 1.10`). Ya **no** pasa por admin pricing gate.

Ver [docs/TARIFAS.md § "Particular"](./TARIFAS.md#particular-post-garantía-multi-marca) para la fórmula completa.

```
┌──────────────────────────────────────────────────────────────────────────┐
│ 1. CREACIÓN DE SOLICITUD + AUTO-AGENDAMIENTO (v3 2026-07-06)             │
│ Mismo POST /api/solicitar. El formulario /solicitar:                     │
│  - Los 2 DateTimeSlotPicker usan FRANJAS_HORARIO canónicas, OCULTAN las  │
│    franjas sin cupo (GET /api/disponibilidad-horario) y emiten el        │
│    formato parseable "lunes, 7 de julio · 8am-12pm"                      │
│  - TyC se aceptan con checkbox en el formulario (antes era en /horario)  │
│ DB: insert estado=pendiente_horario → confirmarHorarioSolicitud AUTO-    │
│ confirma la opción 1 (fallback opción 2) → estado=notificada,            │
│ horario_confirmado, fecha_visita_at, tyc_aceptados_at                    │
│                                                                           │
│ 📩 → CLIENTE: horario confirmado (enviarHorarioConfirmadoCliente)        │
│ 📩 → TÉCNICOS: notificarTecnicos() inline (paso 3, sin espera)           │
│                                                                           │
│ SOLO si ambas opciones quedaron sin cupo (carrera):                      │
│ 📩 → CLIENTE: cliente_seleccion_horario_v2 (flujo previo, /horario/...)  │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
[Pasos 1b–2 solo aplican en el fallback: timeout, cliente confirma horario.
 Desde 2026-08-02 garantía desde /solicitar también auto-agenda (ver flujo
 GARANTÍA §1); el customer-first vía /horario queda para carga masiva y
 fallback sin cupo.]
                                  │
                                  ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 3. NOTIFICAR TÉCNICOS                                                    │
│ 📩 → TÉCNICO N: solicitud_particular_tecnico_v2                          │
│   Body: nombre, equipo, problema, ubicacion, horario, pago_diagnostico   │
│   Botón: "Aceptar" → /aceptar/{token_notif}                              │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼
┌──────────────────────────────────────────────────────────────────────────┐
│ 4. ACEPTACIÓN ATÓMICA                                                    │
│ Misma lógica atómica que en garantía.                                    │
│ DB: estado=asignada (igual que garantía — fusión 2026-07-09)             │
│                                                                           │
│ Al ganador:                                                              │
│ 📩 → TÉCNICO ganador: servicio_asignado_tecnico_v4                       │
│ Al cliente:                                                              │
│ 📩 → CLIENTE: tecnico_asignado_particular_v1                             │
│   Body: cliente, técnico, equipo, horario, tel, tarifa, anticipo         │
│ 📩 → CLIENTE: pago_anticipo_cliente_v2 (Wompi, todo particular) — botón  │
│   "Pagar anticipo" → /pago/anticipo/{cliente_token}. ÚNICO momento del   │
│   cobro del anticipo desde 2026-10-29: solo con técnico asignado (la     │
│   pantalla de éxito de /solicitar ya no ofrece pagar y /pago/anticipo    │
│   rechaza sin tecnico_asignado_id). Fallback v1 (tienda) si v2 falla.    │
│ 📷🪪 → CLIENTE: fotos del técnico (mismo caveat 24h)                     │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  (técnico llega)
┌──────────────────────────────────────────────────────────────────────────┐
│ 5. DIAGNÓSTICO + COTIZACIÓN AUTOMÁTICA                                   │
│ Tech firma oath, sube evidencias, escribe diagnóstico, lista productos   │
│ necesarios (SKU+desc+cantidad) y recomendados. Ingresa SU COSTO TOTAL    │
│ (mano de obra + repuestos). Elige siguiente paso (4 opciones).           │
│                                                                           │
│ Sistema calcula:                                                          │
│   Total_Cliente = costoTecnico × 1.19 × 1.10                             │
│   (IVA 19% Colombia + margen Baird 10%)                                   │
│                                                                           │
│ POST /api/diagnostico  (con costoTecnico en el body)                     │
│                                                                           │
│ DB:  estado=cotizacion_enviada (saltamos admin gate)                     │
│      cotizacion={ diagnostico, productos_necesarios[],                   │
│                   productos_recomendados[],                              │
│                   pendiente_precio: false,                               │
│                   costo_tecnico, subtotal_con_iva, margen_baird,         │
│                   total: <Total_Cliente>,                                │
│                   token: uuid }                                          │
│      pago_tecnico=costoTecnico                                           │
│                                                                           │
│ 📩 → CLIENTE: cotizacion_cliente_v3                                      │
│   Body: cliente, técnico, equipo, diagnóstico, mano_obra (=0),           │
│         repuestos (=0), total (=Total_Cliente)                           │
│   Botón: "Aprobar cotización" → /cotizacion/{cotizacion.token}           │
│                                                                           │
│ ⚠️ Cliente VE solo "Total: $X (incluye IVA)". No se le muestra           │
│    desglose costo técnico ni margen Baird (ver docs/TARIFAS.md).         │
│                                                                           │
│ Excepción terminal: si siguiente_paso ∈ { no_reparable, negativa_cliente │
│ }, no hay cotización; estado pasa directo a finalizado_sin_reparacion    │
│ o reparacion_rechazada.                                                  │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                                  ▼  (cliente abre webview)
┌──────────────────────────────────────────────────────────────────────────┐
│ 7. CLIENTE APRUEBA / RECHAZA COTIZACIÓN                                  │
│ Página /cotizacion/{token} muestra:                                      │
│   - Datos del técnico (nombre)                                           │
│   - Diagnóstico técnico completo                                         │
│   - Fotos de evidencia del diagnóstico                                   │
│   - Productos necesarios con SKU + cantidad + subtotal                   │
│   - Productos recomendados (sin precio, opcional)                        │
│   - Desglose: mano de obra + repuestos = total                           │
│   - Tiempo de entrega                                                    │
│   - Aviso de pago via Baird Service                                      │
│   - Botón verde "✅ Aprobar cotización"                                  │
│   - Botón rojo "❌ Rechazar cotización" (con textarea de comentario)     │
│                                                                           │
│ POST /api/aprobar-cotizacion { token, aprobado: bool, comentario? }      │
└──────────────────────────────────────────────────────────────────────────┘
                                  │
                       ┌──────────┴──────────┐
                       ▼                     ▼
                  APROBADA                 RECHAZADA
                       │                     │
                       ▼                     ▼
   ┌──────────────────────────┐  ┌──────────────────────────────────┐
   │ DB (un solo UPDATE):     │  │ DB: estado=cotizacion_rechazada  │
   │   estado=en_proceso (o   │  │     cotizacion.rechazado_at      │
   │   esperando_repuesto si  │  │     comentario_rechazo           │
   │   el paso fue esperar_   │  │   (terminal)                     │
   │   repuesto)              │  │                                  │
   │   cotizacion.aprobado_at │  │ 📩 → TÉCNICO texto libre:        │
   │                          │  │   "Cliente rechazó. {motivo}.    │
   │                          │  │    Servicio cerrado."            │
   │ 📩 → TÉCNICO:            │  │                                  │
   │   cotizacion_aprobada_   │  │ ⚠️ Cliente solo ve in-app        │
   │   tecnico_v1             │  │   confirmación — no recibe       │
   │   Body: tec, cliente,    │  │   plantilla final (gap §8)       │
   │         equipo, total    │  │                                  │
   │   Botón: "Ver portal" →  │  │                                  │
   │   /tecnico/{portal_token}│  │                                  │
   └──────────────────────────┘  └──────────────────────────────────┘
                       │
                       ▼  (técnico procede con la reparación)
[Pasos 6b-7 igual que garantía: si necesita repuesto y admin marca recibido,
 luego completar servicio + confirmación del cliente]
```

---

## Side flow: Cliente cancela / reagenda

Cliente abre `/servicio/{cliente_token}` (URL incluida en plantillas iniciales o copiada por admin desde `/admin/solicitudes/[id]`).

```
┌──────────────────────────────────────────────────────────────────────────┐
│ Portal /servicio/{cliente_token}                                         │
│ Servidor (RSC) lee solicitud por cliente_token, muestra:                 │
│   - Estado actual (badge + label)                                        │
│   - Equipo, ubicación, horario_confirmado                                │
│   - Carnet digital del técnico asignado (foto perfil, nombre,            │
│     especialidad, número de documento, código) — nunca la FOTO cédula   │
│   - Botones según estado:                                                │
│       Cancelar (si estado ∈ ESTADOS_CANCELABLES_POR_CLIENTE)             │
│       Reagendar (si estado ∈ ESTADOS_REAGENDABLES_POR_CLIENTE            │
│                  y reagendamientos_count < 2)                            │
└──────────────────────────────────────────────────────────────────────────┘
            │                                       │
   ┌────────┴────────┐                    ┌────────┴────────┐
   ▼                 ▼                    ▼                 ▼
CANCELAR     (modal con motivo)     REAGENDAR     (modal con fecha+franja)
   │                                       │
   ▼                                       ▼
POST /api/solicitud/cancelar          POST /api/solicitud/reagendar
{ token, motivo }                     { token, horario, motivo? }

DB:                                   DB:
  estado=cancelada                      horario_confirmado=<nuevo>
  cancelado_at, cancelado_por='cliente' horario_confirmado_at=now()
  motivo_cancelacion                    reagendamientos_count++
  cancelado_tarde si tenía técnico      ultimo_reagendado_at
                                        Si pre-aceptación:
                                          estado=notificada (mantiene)
                                        Si post-aceptación:
                                          estado conserva (asignada)
                                          tecnico_asignado_id intacto

📩 → CLIENTE texto libre:             📩 → CLIENTE texto libre:
  "Hola {n}, cancelamos tu              "Hola {n}, reagendamos a {h}.
   solicitud de {equipo}. Si             Avisamos al técnico."
   necesitas, crea una nueva
   en /solicitar"

📩 → TÉCNICO texto libre (si hay):    📩 → TÉCNICO texto libre (si hay):
  "Cliente {n} canceló {equipo}        "Cliente {n} reagendó a {h}.
   horario {h}. Si gastaste              Si no puedes asistir, contacta."
   tiempo, repórtalo a Baird"

Notifs activas a otros técnicos       (Notifs ya invalidadas si tech
se invalidan:                          aceptó; si pre-aceptación quedan
  UPDATE notificaciones_whatsapp       activas con horario actualizado
    SET estado='invalidado'            visible en su portal)
    WHERE estado='enviado'

Audit:                                Audit:
  solicitud_eventos.insert(             solicitud_eventos.insert(
    tipo='cancelacion',                   tipo='reagendamiento',
    payload: cancelado_tarde,             payload: horario_previo,
             tenia_tecnico,                        horario_nuevo,
             es_garantia)                          reagendamientos_count)
```

**Caveat textos libres**: dependen de que el cliente/técnico haya enviado un mensaje al negocio en las últimas 24h. Si Meta los rechaza con #131047, queda registrado en log + audit, pero el cliente sí ve el cambio in-app (el portal refresca después de la acción).

---

## Side flow: Receptor del servicio (2026-10-13)

Transversal a ambos flujos. Cuando quien recibe al técnico en el domicilio **no es el titular**, el técnico lo registra **al comenzar el diagnóstico** (bloque "¿Quién recibe el servicio?" en `/tecnico/{token}/diagnostico/{id}` y en `/tecnico/{token}/completar/{id}` — en AMBOS formularios, siempre). Default: "👤 Titular" (quien reservó; un toque, nada que llenar). Bloque compacto. **Desde 2026-10-24** la relación es opcional (NULL en BD) y no hay casilla de consentimiento: lo da la propia persona al aceptar T&C desde su WhatsApp.

```
Técnico en el domicilio → bloque "¿Quién recibe el servicio?"
   │  "Otra persona": nombre + celular + relación opcional (familiar / empleado(a) del
   │  hogar / administración / arrendatario / otro). Volver a "Titular" quita al receptor.
   ▼
POST /api/tecnico/receptor  (guarda DE INMEDIATO, independiente del submit del diagnóstico)
   │  receptor_* + receptor_token nuevo + receptor_registrado_at; evento nota_admin (actor tecnico)
   ▼
WhatsApp al receptor: receptor_bienvenida_v1 (único mensaje antes de aceptar)
   │  botón "Aceptar y continuar" → /receptor/{receptor_token}
   ▼
Receptor acepta T&C + privacidad → POST /api/receptor/aceptar → receptor_acepto_at
   │
   ▼
Desde ahí, CADA plantilla post-diagnóstico que sale al titular se ESPEJA al receptor con su
nombre en el saludo (enviarPlantillaCliente → espejarPlantillaAlReceptor): verificación de paso,
cotización, valor actualizado, esperando/en camino/llegó repuesto, paso aprobado/rechazado,
finalizado sin reparación, encuesta final y TODOS los cobros (saldo, abono, confirmaciones).
Los links son los mismos tokens: cualquiera de los dos puede aprobar y pagar; el primero que
decide gana (los guards existentes rechazan la segunda decisión).
```

Reglas:
- **Sin aceptación no hay espejo.** `receptorActivo()` exige `receptor_acepto_at` — consentimiento previo (Ley 1581). El admin ve "⏳ Aún no acepta" y puede reenviar el link (`POST /api/admin/receptor-reenviar`).
- **Nunca el mismo número del titular** (lo rechaza `validarReceptor` y lo re-chequea `receptorActivo`).
- **Receptor NULL = comportamiento idéntico al de siempre.** Los mensajes pre-diagnóstico (agenda, recordatorios, técnico asignado, anticipo) no se espejan: el receptor no existe todavía.
- **Textos libres NO se espejan** (cancelación / reagendamiento / fallbacks): dependen de la ventana 24h de cada número. Gap conocido.
- Cambiar el número → token nuevo y debe aceptar otra vez. Quitar al receptor solo mientras no haya aceptado (después lo gestiona el equipo).
- Visible en `/admin/solicitudes/[id]` (ficha Cliente), portal y PDF del supervisor.

---

## Side flow: Equipo que te visita — auxiliares del técnico (2026-10-13)

Transversal a ambos flujos. Hay técnicos que van acompañados de uno o más **auxiliares**; el cliente debe saber quiénes van a entrar a su casa. Decisiones (2026-10-13): Baird **verifica** a cada auxiliar antes de mostrarlo; foto y documento **obligatorios**; al aceptar un servicio se incluye **automáticamente** el equipo por defecto; plantilla nueva solo para el caso "cambió el equipo".

```
Técnico → /tecnico/{token}/equipo ("Mi equipo de trabajo")
   │  nombre + tipo/número de documento + foto (comprimida, bucket tecnicos-fotos/{id}/auxiliares/)
   │  + celular opcional + check "me acompaña por defecto"
   │  + declaración OBLIGATORIA: el auxiliar autorizó compartir sus datos (Ley 1581) y trabaja bajo su responsabilidad
   ▼
POST /api/tecnico/equipo → tecnico_auxiliares (estado 'pendiente', máx 3 activos por técnico)
   ▼
Admin → /admin/tecnicos/[id] § "Equipo de trabajo" → PATCH /api/admin/auxiliares
   │  compara la cédula con foto + documento completo y marca verificado / rechazado (+ nota)
   ▼
Técnico acepta un servicio (procesarAceptacion)
   │  fijarEquipoPorDefecto → auxiliares_ids = auxiliares activos + verificados + acompana_por_defecto
   ▼
WhatsApp al cliente: tecnico_asignado_cliente_v7 / tecnico_asignado_particular_v2 (SIN cambios en Meta)
   │  param técnico = "Pedro Gómez · lo acompaña Juan Pérez (auxiliar)"   (textoEquipoWhatsApp)
   │  header = /api/carnet/{tecnicoId}?aux=id1,id2 → PNG con fila de auxiliares (foto + doc enmascarado)
   │  imagen free-form best-effort con caption "Lo acompaña …, también verificado por Baird"
   ▼
Portal /servicio/{cliente_token} § "Quién te visita": carnet del técnico + tarjeta por auxiliar (CarnetAuxiliar)
   │  /receptor/{token}, portal supervisor y /admin/solicitudes/[id] muestran "Lo acompaña …"
   ▼
Técnico ajusta por servicio (card "¿Quién va a este servicio?" en /tecnico/{token})
   │  PATCH /api/tecnico/equipo-servicio → auxiliares_ids + evento nota_admin (origen 'equipo')
   ▼
WhatsApp al cliente: equipo_servicio_actualizado_v1 (header carnet con equipo vigente, botón "Ver mi servicio")
   │  fallback texto libre (ventana 24h) · se espeja al receptor si ya aceptó
```

Reglas:
- **Visible al cliente = `activo` AND `estado_verificacion='verificado'`.** Lo garantiza `resolverEquipoServicio` en portal, PNG, WhatsApp, receptor y supervisor. Un auxiliar pendiente/rechazado/dado de baja nunca aparece aunque su id siga en `auxiliares_ids`.
- **Cambiar nombre, documento o foto vuelve al auxiliar a `pendiente`** (y lo saca de los servicios activos): evita que se verifique a una persona y luego se cambie por otra.
- **Verificar (admin) a un auxiliar con "me acompaña por defecto" lo suma a `auxiliares_ids` de los servicios no terminales del técnico** (2026-10-15): cubre el caso de verificar después de que el técnico ya aceptó. Sin aviso WhatsApp; el portal del cliente lo refleja.
- **Rechazar / dar de baja (admin o técnico) lo saca de `auxiliares_ids` de los servicios no terminales.** El histórico conserva el id (baja lógica, nunca DELETE).
- **El auxiliar no recibe WhatsApp ni entra al flujo de mensajes**; su celular es solo para que Baird lo contacte. No cuenta para el cupo de agenda ni cambia pagos: trabaja bajo la responsabilidad del técnico y le paga el técnico.
- **`auxiliares_ids` NULL = nunca definido** (servicios anteriores a la migración o técnico sin tabla); `{}` = va solo (decisión explícita al aceptar).
- Sin migración `20261013_tecnico_auxiliares.sql` todo degrada a "sin equipo"; `POST /api/tecnico/equipo` responde 503.
- Pendiente (decisión del user): línea en `/contrato-tecnico` sobre responsabilidad por auxiliares (sube versión legal).

---

## Side flow: Notificación a supervisores

Transversal a ambos flujos (NEW 2026-05-29). En **cada cambio de estado** de una solicitud, el sistema notifica por WhatsApp a supervisores internos configurables. Es un canal de visibilidad/monitoreo, independiente del cliente y el técnico.

```
CUALQUIER transición de estado (notificada→asignada, →en_proceso, →completada, etc.)
                                  │
                                  ▼
      notificarCambioEstado(solicitudId, estadoPrevio, estadoNuevo)
      (cableado en cada transition owner — ver docs/ARQUITECTURA.md)
                                  │
                                  ▼
      Lee tabla `supervisores` (solo activo=true) y filtra por supervisor:
        • ambito:  todos | garantia (es_garantia=true) | particular (es_garantia=false)
        • marca:   NULL = todas | "MABE" = solo esa marca (normalizada)
        • estados: NULL/[] = todos | ['en_proceso','completada'] = solo esos
                                  │
                                  ▼
      📩 → cada SUPERVISOR que matchea: supervisor_cambio_estado_v1
           Header: "Actualización de servicio"
           Body: supervisor, cliente, equipo, ciudad, tipo (Garantía/Particular), nuevo estado
           (funciona fuera de la ventana 24h — el supervisor no chatea con el negocio)
```

**Casos de uso configurados** (CRUD admin en `/admin/supervisores`):
1. **Supervisor general** — ámbito `todos`, sin marca, sin filtro de estados → ve TODO.
2. **Supervisor MABE** — ámbito `garantia` + marca `MABE` → solo garantías de esa marca.

**Resumen diario de movimientos (2026-10-20).** Además del aviso instantáneo por cambio, a las **5:00 pm Colombia** cada supervisor activo recibe UN mensaje de **texto** con todos los cambios de estado del día (5 pm de ayer → 5 pm de hoy) de los servicios de su alcance — el mismo del portal (`solicitudEnAlcance`: ámbito + marca; el filtro `estados` NO aplica acá). Agrupado por servicio: cliente · equipo · No. garantía · ciudad, una línea `HH:mm anterior → nuevo (quién)` por movimiento (los de anoche salen como `ayer HH:mm`), y `🔩 Repuesto: SKU · descripción` si el servicio tocó o quedó en el ciclo de repuesto; "sin movimientos hoy" si no hubo. Pie con el link a su panel.

**"Cerrar para abrir después" (regla interna MABE, 2026-10-22).** Toda **garantía** que en la ventana quede agendada con la visita a **más de 4 días** calendario (Colombia) del día en que se agendó (`DIAS_AGENDA_CERRAR_PARA_ABRIR`) sale en una sección propia al inicio del resumen — `⏸️ *Cerrar para abrir después* — visita a más de 4 días (N):` con cliente · equipo · No. garantía · ciudad · `visita sábado 31 de octubre (7 días)` — y con una línea `⏸️ Visita … → cerrar para abrir después` dentro de su bloque; el conteo agrega `· N para cerrar y abrir después` (también en la plantilla de fallback). Así el supervisor MABE cierra la orden en su sistema y la reabre cerca de la fecha para que esos días no cuenten contra el tiempo de atención. Cuenta como agendamiento: confirmación de horario (`pendiente_horario`/`sin_agendar` → `notificada`), `reagendamiento`, `reagendamiento_confirmado` y el **reagendamiento del admin** (`nota_admin` con `payload.origen = 'reagendamiento_admin'`, que no cambia el estado pero sí la fecha — por eso un resumen puede traer esa sección aunque diga "sin cambios de estado hoy"). La fecha sale del `payload.fecha_visita_at` del evento o, si no lo trae, de `fecha_visita_at` de la solicitud. Particular no aplica.

```
Vercel Cron 22:00 UTC → GET /api/cron/resumen-movimientos (Bearer CRON_SECRET)
   │  solicitud_eventos (tipos de transición, ventana 5pm→5pm CO)
   │  + nota_admin origen 'reagendamiento_admin' (fecha de visita, sin cambio de estado)
   │  + solicitudes_servicio (incl. fecha_visita_at) + repuestos_pendientes + tecnicos (una query c/u)
   ▼
 por supervisor activo: armarResumenSupervisor() → texto
   ├─ 📩 enviarMensajeTexto (texto libre; partido en mensajes ≤ 3.900 chars)
   │     ⚠️ solo llega si el supervisor escribió a la línea en las últimas 24 h
   ├─ fallback: 📩 supervisor_resumen_diario_v1 (plantilla: resumen en 1 línea +
   │     botón al portal — funciona fuera de la ventana; APPROVED 2026-10-22)
   └─ bitácora supervisor_resumenes (canal texto|plantilla|filtrado|error)
```

`?dry=1` arma y devuelve los textos sin enviar; `?corte=ahora` toma lo que va del día. Respeta `BAIRD_TEST_PHONE_WHITELIST`. Ver `docs/WHATSAPP_TEMPLATES.md` § Supervisión y `src/lib/services/resumen-movimientos.service.ts` (puro, testeado).

**Garantías de robustez:**
- `notificarCambioEstado` **nunca lanza** — si el envío falla, loguea y la transición sigue.
- Corta si `estadoPrevio === estadoNuevo` (no hay cambio real).
- **No** se dispara en la creación de solicitudes (`/api/solicitar`, `/api/carga-masiva`) — son inserts sin estado previo. Es una decisión de producto abierta (ver plan de despliegue): notificar el alta podría generar spam en cargas masivas de garantía.

---

## Side flow: Mensajes entrantes a la línea — agente de WhatsApp fase 0 (2026-11-24)

> **Apagado por defecto** (`AGENTE_WA_ENABLED`). Con el interruptor apagado el receptor hace lo de siempre: una alerta de texto libre a la línea de atención por cada mensaje, y nada más. Especificación y fases: `docs/mejoras-futuras/agente-whatsapp/README.md`.

A la línea de la API (+57 313 4951164) le escriben clientes nuevos, clientes que contestan una plantilla, técnicos y supervisores. Antes nadie les respondía desde la app: la persona de atención veía la alerta y contestaba desde otro número. La fase 0 agrega una **respuesta fija inmediata, sin IA**, y guarda la conversación.

```
Mensaje entrante → POST /api/whatsapp/webhook
  1. Verifica firma HMAC (igual que antes)
  2. Alerta a la línea de atención (igual que antes)
  3. ¿AGENTE_WA_ENABLED=true y el número pasa AGENTE_WA_WHITELIST?
       no → fin (camino de siempre)
       sí → programa el turno con after() y responde 200
  4. Turno (agente-wa/turno-fijo.ts):
       clasificarRemitente(teléfono)            → tipo de contacto
       abrir o reutilizar wa_conversaciones     → una abierta por teléfono
       guardar en wa_mensajes                   → si el wamid ya existe, fin
       guardar el anuncio (referral) si vino
       ¿le corresponde respuesta y no se le ha respondido en 24 h?
           sí → enviarMensajeTexto(respuesta fija) + guardar el saliente
```

| Quién escribe | Cómo se reconoce | Qué recibe |
|---|---|---|
| Interno | Teléfono de alertas, línea de atención o `AGENTE_WA_INTERNOS` | Nada |
| Supervisor | `supervisores.whatsapp` | Nada (sus mensajes mantienen abierta la ventana del resumen diario) |
| Técnico | `tecnicos.whatsapp` | Texto que lo manda a su portal `/tecnico/{portal_token}` (sin enlace si aún no tiene portal) |
| Cliente con servicio en curso | `cliente_telefono` o `receptor_telefono` de una solicitud fuera de `ESTADOS_TERMINALES` | Texto con el enlace a `/servicio/{cliente_token}`. El receptor solo recibe el enlace si ya aceptó en `/receptor/{token}`; si no, va sin enlace |
| Cliente nuevo | Ninguno de los anteriores | Texto con las tres preguntas (equipo, falla, ciudad y barrio) y el enlace a `/solicitar` |

Reglas:

- **Una sola respuesta por conversación**: en el primer mensaje, o si la última respuesta salió hace más de 24 horas. Nunca a cada mensaje.
- **El enlace a `/solicitar` lleva la campaña**: si el chat vino de un anuncio de clic a WhatsApp, `utm_source=meta&utm_medium=paid_social&utm_campaign=ctwa&utm_content=<id del anuncio>` (la atribución lo guarda como canal `meta_ads`); si no, `utm_source=whatsapp&utm_medium=chat&utm_campaign=asistente` (canal `whatsapp`). Sin nombre ni teléfono.
- **La alerta a la persona se mantiene** por cada mensaje (`AGENTE_WA_ALERTAR_TODO`, default `true`). Los textos le dicen al cliente que una persona también verá su mensaje.
- **Es texto libre**, no plantilla: llega porque se envía justo después de que la persona escribió (ventana de 24 h abierta).
- **No hay IA**: nadie lee las respuestas del cliente salvo la persona de atención. La conversación con IA es la fase 1.
- Los textos exactos viven en `TEXTOS_FIJOS` (`src/lib/services/agente-wa/respuestas-fijas.ts`).

---

## Puntos de decisión del cliente — verificación

Confirmaciones explícitas de que **el cliente recibe la URL y puede aceptar/rechazar**:

### 1. Confirmación de horario inicial
| Aspecto | Detalle |
|---|---|
| Plantilla | `cliente_seleccion_horario_v2` |
| URL en botón | `/horario/{horario_token}` |
| Página | `src/app/horario/[token]/page.tsx` + `HorarioSelector.tsx` |
| API | `POST /api/confirmar-horario` |
| Acción | Cliente elige fecha + franja, acepta T&C, confirma |
| ✅ Verificado | Botón Confirmar en HorarioSelector líneas 305-313 |

### 2. Verificación de paso post-diagnóstico (GARANTÍA)
| Aspecto | Detalle |
|---|---|
| Plantilla | `verificar_siguiente_paso_v2` |
| URL en botón | `/verificar-paso/{verificacion_paso_token}` |
| Página | `src/app/verificar-paso/[token]/page.tsx` + `VerificarPasoView.tsx` |
| API | `POST /api/verificar-paso` |
| Acción | Cliente aprueba (botón verde) o rechaza con motivo (botón rojo + textarea) |
| ✅ Verificado | Botones en VerificarPasoView líneas 151-167 |
| ✅ Audit | Decisión queda en `verificacion_paso_decision` y `verificacion_paso_at` |

### 3. Aprobación de cotización (PARTICULAR)
| Aspecto | Detalle |
|---|---|
| Plantilla | `cotizacion_cliente_v3` |
| URL en botón | `/cotizacion/{cotizacion.token}` (token dentro del JSONB) |
| Página | `src/app/cotizacion/[token]/page.tsx` |
| API | `POST /api/aprobar-cotizacion` |
| Acción | Cliente aprueba o rechaza con comentario opcional |
| ✅ Verificado | Botones en cotizacion/[token]/page.tsx líneas 303-316 |
| ✅ Trigger post-diagnóstico | Se envía inmediatamente al guardar el diagnóstico (técnico ingresó costo). Sin admin gate desde 2026-05-10. |

### 4. Confirmación final del servicio (ambos flujos)
| Aspecto | Detalle |
|---|---|
| Plantilla | `confirmar_servicio_v4` |
| URL en botón | `/confirmar/{confirmacion_token}` |
| Página | `src/app/confirmar/[token]/page.tsx` |
| API | `POST /api/confirmar-servicio` |
| Acción | Cliente confirma satisfecho (rating 1-10) o reporta problema |

### 5. Self-service permanente — visible en cada webview
URL: `/servicio/{cliente_token}`. Desde 2026-05-08 el componente `<GestionarServicioLink>` (en `src/components/ui/GestionarServicioLink.tsx`) se renderiza en todos los webviews del cliente:

| Webview | Cuándo lo ve el cliente |
|---|---|
| `/horario/{horario_token}` | Al elegir horario y al ver "horario confirmado" |
| `/verificar-paso/{verificacion_paso_token}` | Al aprobar/rechazar siguiente paso (warranty) |
| `/cotizacion/{cotizacion.token}` | Al aprobar/rechazar cotización (particular) |
| `/servicio/{cliente_token}` | Es el portal mismo |

El componente muestra el copy: *"¿Necesitas cancelar o cambiar la fecha? Aplica para servicios en garantía y servicios particulares. Hasta 4 horas antes del horario podés cancelar sin costo, y reagendar hasta 2 veces."* + link al portal.

**Pendiente**: agregar plantilla `gestionar_servicio_v1` cuando Meta apruebe, para que el link viaje también vía WhatsApp y el cliente pueda llegar al portal sin haber abierto otro webview primero.

---

## Catálogo de plantillas WhatsApp

Idioma: `es`. WABA ID `2354953275016882`. Phone `+57 313 4951164`.

### Pre-asignación (común a ambos flujos)
| Template | Disparo | Destino |
|---|---|---|
| `cliente_seleccion_horario_v2` | POST /api/solicitar | Cliente |
| `recordatorio_horario_v2` | Cron 24h post-creación si no confirmó | Cliente |
| `nueva_solicitud_v4` | notificarTecnicos (warranty) | Técnicos compatibles |
| `solicitud_particular_tecnico_v2` | notificarTecnicos (particular) | Técnicos compatibles |
| `servicio_no_disponible_v3` | procesarAceptacion — perdedores | Técnicos perdedores |
| `servicio_asignado_tecnico_v4` | procesarAceptacion — ganador | Técnico ganador |
| `tecnico_asignado_cliente_v6` | procesarAceptacion (warranty) | Cliente |
| `tecnico_asignado_particular_v1` | procesarAceptacion (particular) | Cliente |
| `pago_anticipo_cliente_v2` | procesarAceptacion / avisarAsignacionTecnico (particular) — botón a `/pago/anticipo/{token}`; solo con técnico asignado (2026-10-29). `pago_anticipo_cliente_v1` queda como fallback | Cliente |
| `solicitud_particular_cliente_v1` | (legacy — verificar uso) | Cliente |
| `registro_bienvenida_v3` | notificarRegistroTecnico | Técnico recién registrado |

### Post-diagnóstico
| Template | Disparo | Destino |
|---|---|---|
| `verificar_siguiente_paso_v2` | enviarVerificacionPasoCliente (warranty) | Cliente |
| `cotizacion_cliente_v3` | enviarCotizacionCliente (particular, post admin pricing) | Cliente |
| `cotizacion_aprobada_tecnico_v3` | notificarCotizacionAprobada | Técnico |
| `esperando_repuesto_cliente_v1` | enviarEsperandoRepuestoCliente (post-aprobación cliente) | Cliente |
| `esperando_repuesto_tecnico_v1` ⏳ | enviarEsperandoRepuestoTecnico (post-aprobación cliente, **solo garantía**: No. garantía + SKU + dirección) | Técnico |
| `repuesto_recibido_cliente_v2` ⏳ | enviarRepuestoRecibidoCliente (admin marca recibido → repuesto_recibido). Botón → reprogramar | Cliente |
| `repuesto_llegado_tecnico_v1` ⏳ | enviarRepuestoLlegadoTecnico (admin marca recibido → repuesto_recibido, ambos flujos) | Técnico |
| `repuesto_recibido_tecnico_v1` ⏳ | notificarTecnicoVisitaReprogramada (cliente eligió nueva fecha → en_proceso) | Técnico |
| `finalizado_sin_reparacion_v1` | enviarFinalizadoSinReparacion (terminal) | Cliente |

### Final
| Template | Disparo | Destino |
|---|---|---|
| `confirmar_servicio_v4` | POST /api/completar-servicio | Cliente |

### Supervisión (NEW 2026-05-29)
| Template | Disparo | Destino |
|---|---|---|
| `supervisor_cambio_estado_v1` ⏳ | notificarCambioEstado (cada cambio de estado, salvo eventos de repuesto en garantía) | Supervisores activos filtrados por ámbito/marca/estados |
| `supervisor_repuesto_garantia_v1` ⏳ | notificarCambioEstado cuando garantía pasa a esperando_repuesto / repuesto_recibido (No. garantía + SKU + dirección; fallback a la genérica si Meta no la aprobó) | Supervisores activos filtrados por ámbito/marca/estados |

> ⏳ = pendiente de subir a Meta (ver `docs/WHATSAPP_TEMPLATES.md` + plan de despliegue). No invocar en prod hasta `APPROVED`.

### Texto libre (no plantilla)
- Aceptación/rechazo de paso post-verificación → texto al técnico ("Cliente APROBÓ"/"Cliente RECHAZÓ")
- Cancelación cliente → texto al cliente y al técnico
- Reagendamiento cliente → texto al cliente y al técnico
- Cotización rechazada → texto al técnico
- Respuesta fija del agente de WhatsApp (fase 0, apagada por defecto) → texto a quien escribe a la línea: cliente nuevo, cliente con servicio en curso o técnico. Ver § "Side flow: Mensajes entrantes a la línea"

⚠️ Todos los textos libres requieren ventana 24h del destinatario. Implementación es best-effort con `.catch(console.error)`.

---

## Estados terminales y continuidad de comunicación

| Estado terminal | Cómo llega aquí | ¿Cliente recibe WhatsApp final? | ¿Resuelto? |
|---|---|---|---|
| `completada` | Cliente confirma satisfecho post-completación | ✅ in-app success page | ✅ |
| `en_disputa` | Cliente reporta problema o rechaza paso | ✅ in-app success page; admin contacta manualmente | ⚠️ depende de admin |
| `cancelada` | Cliente cancela desde /servicio | ✅ texto libre best-effort + in-app | ✅ |
| `reparacion_rechazada` | Cliente aprueba "negativa_cliente" en verificar-paso | ✅ texto libre best-effort | ✅ |
| `finalizado_sin_reparacion` | Cliente aprueba "no_reparable" en verificar-paso | ✅ `finalizado_sin_reparacion_v1` (plantilla) | ✅ |
| `cotizacion_rechazada` | Cliente rechaza en /cotizacion | ⚠️ Solo in-app — **NO recibe plantilla final** | gap menor |
| `sin_agendar` | Timeout 36h sin confirmar horario | ⚠️ NO se envía nada — **gap mayor** | ❌ |

---

## Verificación detallada del flujo confirmar-horario → notificar-técnicos (2026-05-08)

Este es el momento más sensible del customer-first scheduling. El cliente
acaba de elegir fecha y aceptar T&C; el sistema debe confirmar y avanzar
inmediatamente a notificar técnicos. Trace verificado paso a paso:

```
HorarioSelector.tsx (webview cliente)
  ├── Usuario elige fecha + franja
  ├── Acepta T&C
  └── POST /api/confirmar-horario { token: horario_token, horario: string }
              │
              ▼
/api/confirmar-horario (server, maxDuration=60s)
  1. Validar token + estado=pendiente_horario           ← rechazo si no aplica
  2. Atomic UPDATE solicitudes_servicio
       SET horario_confirmado, horario_confirmado_at,
           estado='notificada', notificados_at,
           tyc_aceptados_at, tyc_version='2026.04.27'
       WHERE id = sol.id AND horario_confirmado_at IS NULL  ← guard
  3. notificarTecnicos(sol.id):
       - Find técnicos verificados en zona con la especialidad
       - Insert N filas en notificaciones_whatsapp (cada una con UUID token)
       - Send `nueva_solicitud_v4` (warranty) o
              `solicitud_particular_tecnico_v2` (particular)
              en paralelo (Promise.allSettled)
       - Si notificados > 0: re-confirma estado='notificada'
  4. Si notificados == 0: insert en solicitud_eventos
       tipo='nota_admin', payload.requiere_intervencion_admin=true
  5. Response: { success, horario, notificados, matched, errors[], warning? }
              │
              ▼
HorarioSelector.tsx success view
  - Si warning presente: muestra banner amber con la advertencia
  - Si no: muestra "Te avisaremos cuando un técnico acepte"
```

**Estado de la fila en cada caso:**

| Caso | estado tras /api/confirmar-horario | Cliente sabe? | Admin sabe? |
|---|---|---|---|
| Hay técnicos compatibles disponibles | `notificada` | ✅ in-app + cuando técnico acepte por WA | ✅ panel normal |
| 0 técnicos en zona o todos sin especialidad | `notificada` (estado correcto se mantuvo del paso 2) | ✅ in-app warning ("buscando alternativas") | ✅ evento `nota_admin` con `requiere_intervencion_admin: true` |
| Técnicos encontrados pero todos los WA fallan | `notificada` | ⚠️ in-app dice "te avisaremos" pero realmente nadie está al tanto | ✅ evento + errors[] en logs |
| API throw inesperado | atomic UPDATE puede haber pasado o no | ❌ in-app muestra error | ⚠️ solo logs |

**Garantías del flujo:**
- ✅ El UPDATE de horario_confirmado es atómico — un cliente no puede confirmar dos veces (`.is('horario_confirmado_at', null)` como guard).
- ✅ Si el cliente refresca la página después de confirmar, ve la vista de "Horario confirmado" (no permite re-confirmar).
- ✅ La búsqueda de técnicos respeta filtros: `estado_verificacion='verificado'` + especialidad por tipo_equipo + ciudad parcialmente normalizada (accent/case-insensitive).
- ✅ Si `notificarTecnicos` falla por excepción, el catch loguea y la response indica `notificados: 0`. El cliente recibe warning.
- ✅ El estado del flujo es visible al admin: solicitud queda en `notificada` (siempre, post-confirm); si nadie fue notificado, hay un evento `nota_admin` flag para investigar.

**Gaps conocidos del flujo confirmar-horario → técnicos:**

| # | Gap | Severidad | Mitigación actual / Fix futuro |
|---|---|---|---|
| H1 | ~~Cliente NO recibe WhatsApp de confirmación tras elegir horario~~ | ✅ RESUELTO 2026-07-06 | `horario_confirmado_cliente_v1` cableada en `confirmarHorarioSolicitud` (transiciones.service) — incluye botón "Gestionar servicio" → `/servicio/{cliente_token}`. |
| H2 | Si 0 técnicos compatibles, cliente ve warning in-app pero no recibe variante específica por WA. | 🟢 mitigado | La plantilla de H1 se envía igual (dice "estamos contactando técnicos", sin prometer inmediatez) + warning in-app + evento admin. Variante "demora" explícita queda opcional. |
| H3 | Re-notificar tras reagendamiento del cliente en `/servicio/{token}`. Hoy el técnico asignado recibe texto libre, pero los técnicos no-asignados con notif activa ven el horario viejo en su WA (la DB tiene el nuevo). | 🟢 bajo | Idempotente — los técnicos ven el horario actual cuando entran al portal del servicio. |

## Gaps conocidos — flujo GARANTÍA (re-revisado 2026-05-08)

Mapeo de cada momento donde el flujo manda WhatsApp y si la entrega depende de la ventana 24h de Meta. Todas las plantillas siempre llegan; los textos libres y mensajes `image` solo si el destinatario envió mensaje al business en las últimas 24h. Como el cliente solo abre webviews vía botones URL (no abre la ventana 24h), los textos libres al cliente fallan **casi siempre**.

| # | Momento | Hoy | Estado | Fix propuesto |
|---|---|---|---|---|
| 1 | ~~`sin_agendar` (timeout 36h)~~ | ✅ RESUELTO 2026-07-06 | — | `solicitud_expirada_cliente_v1` cableada en `/api/cron/horario-recordatorio` |
| 2 | ~~Aceptación: foto perfil + documento del técnico~~ | ✅ RESUELTO en código 2026-10-10 | 🟡 hasta APPROVED | Carnet digital: `tecnico_asignado_cliente_v7` / `tecnico_asignado_particular_v2` con HEADER IMAGE `/api/carnet/{id}` (pendiente subir a Meta; fallback `_v6`/`_v1`) + carnet en `/servicio/{cliente_token}`. La foto de la cédula dejó de enviarse. |
| 3 | ~~Cliente aprueba `reparar` en /verificar-paso~~ | ✅ RESUELTO 2026-07-06 | — | `paso_aprobado_cliente_v1` cableada en `/api/verificar-paso` (fallback: texto libre previo) |
| 4 | ~~Cliente aprueba `negativa_cliente`~~ | ✅ RESUELTO 2026-07-06 | — | `paso_aprobado_cliente_v1` — mismo template, parámetros distintos |
| 5 | ~~Cliente RECHAZA siguiente paso~~ | ✅ RESUELTO 2026-07-06 | — | `paso_rechazado_cliente_v1` cableada (antes el cliente no recibía nada) |
| 6 | ~~Cliente decide → técnico se entera~~ | ✅ RESUELTO 2026-07-06 | — | `paso_resuelto_tecnico_v1` cableada, APROBÓ/RECHAZÓ + botón portal (fallback: texto libre previo) |
| 7 | ~~Admin marca repuesto recibido → técnico~~ | ✅ RESUELTO 2026-05-29 | — | `repuesto_recibido_tecnico_v1` APPROVED en Meta (verificado 2026-07-05) + cableada en `notificarTecnicoVisitaReprogramada` |
| 8 | ~~Cliente confirma satisfacción → técnico~~ | ✅ RESUELTO 2026-07-06 | — | `servicio_confirmado_tecnico_v1` cableada en `confirmarServicioCliente` con calificación (fallback: texto libre si no hay nota) |
| 9 | ~~Acceso del cliente al portal de gestión~~ | ✅ RESUELTO 2026-07-06 | — | Cubierto por el botón "Gestionar servicio" de `horario_confirmado_cliente_v1` (gap H1). `gestionar_servicio_v1` quedó aprobada pero sin disparo automático — enviarla además sería redundante |

> ✅ **Cerrado 2026-07-06** (probado en vivo contra el número de prueba antes del deploy): gaps 1, 3–6, 8, 9 y H1 resueltos cableando las plantillas del ex-backlog (APPROVED). Todos los envíos nuevos son best-effort con fallback al comportamiento previo. Las 3 plantillas subidas el 2026-07-05 (`esperando_repuesto_tecnico_v1`, `repuesto_llegado_tecnico_v1`, `supervisor_reagendamiento_v1`) **ya fueron APROBADAS** — sus avisos están operativos. Ver `docs/WHATSAPP_TEMPLATES.md` § "Estado de cobertura".

### Gaps que NO requieren plantillas (cambios de código pendientes)

10. ~~**`/api/aprobar-cotizacion` race condition.**~~ ✅ RESUELTO — hoy es un solo UPDATE atómico con guard `.eq('estado', 'cotizacion_enviada')` que salta directo a `en_proceso`/`esperando_repuesto` (el estado intermedio `cotizacion_aprobada` se eliminó 2026-07-09).
11. **JSONB filter antipattern en `/api/aprobar-cotizacion` y `/cotizacion/[token]`.** Cargan toda la tabla y filtran por `cotizacion.token` en JS. **Fix**: columna generada `cotizacion_token` con índice único (ver `supabase/migrations/README.md` sección "M-NEXT-C").
12. **No hay reminder pre-visita** entre confirmación de horario y aceptación del técnico. Si la solicitud queda largo tiempo en `notificada`, el cliente puede perder visibilidad.
13. ~~**Auth de admin API routes.**~~ ✅ RESUELTO — `/api/cotizacion-precios`, `/api/repuesto-recibido` y todos los `/api/admin/*` validan sesión con `verificarAdmin`/`obtenerEmailAdmin` (ver tabla en `docs/SEGURIDAD.md` § 2).
14. **Escalada cuando el cliente no responde WhatsApp** — la segunda línea de voz IA (llamada automática tras N horas de silencio, por propósito: agendar/cierre/cotización/repuesto) está construida en Fase 0 pero **apagada** (`DAPTA_ENABLED=false`, decisión de proveedor pendiente). Hoy el silencio del cliente solo lo cubre el cron `sin_agendar`. Ver `docs/DAPTA.md`.
15. **Resumen semanal a supervisores no automatizado** — el PDF semanal (`resumen_semanal_supervisores_v1`) se genera y envía manualmente con `scripts/resumen-semanal-pdf.py` + `scripts/enviar-resumen-supervisores.mjs`; falta un cron/scheduled job. (El resumen **diario** de movimientos sí está automatizado desde 2026-10-20: `/api/cron/resumen-movimientos`, 5 pm CO — ver side flow Supervisores.)

---

## Para validar end-to-end (testing manual)

Workflow recomendado para QA con `BAIRD_TEST_PHONE_WHITELIST=57<tu-celular>`:

1. **Crear solicitud particular** desde /solicitar con tu teléfono.
2. Recibir `cliente_seleccion_horario_v2`. Click → /horario/{token}.
3. Elegir horario, aceptar T&C, confirmar.
4. (Como técnico) Recibir `solicitud_particular_tecnico_v2`. Click Aceptar.
5. Recibir `tecnico_asignado_particular_v1` + intentar fotos (probable que fallen).
6. Abrir `/servicio/{cliente_token}` desde admin/solicitudes/[id]. Verificar que las fotos del técnico SE MUESTRAN ahí.
7. (Como técnico) Abrir /tecnico/{portal_token}/diagnostico/{id}. Llenar diagnóstico, agregar productos necesarios + recomendados. Submit.
8. Verificar que aparece en `/admin/cotizaciones-pendientes`. Fijar precios y tiempo.
9. Recibir `cotizacion_cliente_v3` con desglose. Click → /cotizacion/{token}.
10. Aprobar la cotización. Verificar que el técnico recibe `cotizacion_aprobada_tecnico_v3`.
11. (Como técnico) Completar servicio en /tecnico/{token}/completar/{id}.
12. Recibir `confirmar_servicio_v4`. Click → /confirmar/{token}. Calificar 10/10.

Para garantía: igual pero `/admin/carga-masiva` o /solicitar con `es_garantia=true`. En el paso 8 admin solo fija tiempo (precio = 0). En paso 9 cliente recibe `verificar_siguiente_paso_v2` (no cotización).

Para self-service: en cualquier paso 2-9, abrir `/servicio/{cliente_token}` y cancelar/reagendar. Verificar que las notifs activas a técnicos se invalidan y que el técnico asignado (si hay) recibe el aviso.
