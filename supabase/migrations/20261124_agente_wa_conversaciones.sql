-- ============================================================
-- 20261124_agente_wa_conversaciones.sql
-- ------------------------------------------------------------
-- Agente de WhatsApp, fase 0 (respuesta fija sin IA).
--
-- Dos tablas nuevas para guardar lo que entra y sale por la línea
-- de la API de WhatsApp (+57 313 4951164) cuando el agente está
-- encendido (AGENTE_WA_ENABLED=true):
--
--   wa_conversaciones  una fila por teléfono con conversación abierta
--   wa_mensajes        cada mensaje entrante o saliente
--
-- Especificación completa: docs/mejoras-futuras/agente-whatsapp/README.md
-- (§ 10 Datos). Las columnas de la fase 1 (turnos, tokens, candado,
-- escalamiento, solicitud_id) ya quedan creadas para no migrar dos veces;
-- la fase 0 solo escribe: telefono, tipo_contacto, estado, modo, anuncio,
-- ultimo_entrante_at, ultimo_saliente_at.
--
-- NO toca solicitudes_servicio ni ninguna tabla existente.
--
-- Seguridad: las dos tablas nacen con RLS habilitado y SIN policies
-- para anon ni authenticated. Solo las lee y escribe el servidor con
-- service_role (src/lib/services/agente-wa/conversacion.repo.ts), igual
-- que pagos / supervisor_resumenes / agenda_tecnico_bloqueos
-- (docs/PLAN-RLS.md). Guardan texto de chats: no repetir el hueco de
-- solicitudes_servicio.
--
-- Si NO se aplica antes de encender el agente: el receptor sigue
-- respondiendo 200 a Meta y la alerta a la persona sale igual; el
-- agente loguea el error de BD y NO responde (sin tabla no puede
-- deduplicar ni saber si ya respondió).
-- Con AGENTE_WA_ENABLED apagado el código no toca estas tablas.
--
-- Aditiva e idempotente. Rollback:
--   DROP TABLE IF EXISTS public.wa_mensajes;
--   DROP TABLE IF EXISTS public.wa_conversaciones;
-- ============================================================

-- ── wa_conversaciones ───────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.wa_conversaciones (
  id                   uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  telefono             text        NOT NULL,                    -- dígitos con país (phoneToDigits)
  tipo_contacto        text        NOT NULL,
  estado               text        NOT NULL DEFAULT 'abierta',
  modo                 text        NOT NULL DEFAULT 'fijo',
  datos                jsonb       NOT NULL DEFAULT '{}'::jsonb, -- fase 1: lo recogido en el chat
  anuncio              jsonb,                                    -- bloque `referral` de Meta (chat que vino de un anuncio)
  token                uuid        NOT NULL DEFAULT gen_random_uuid(), -- fase 1: va en el enlace del botón
  solicitud_id         uuid        REFERENCES public.solicitudes_servicio(id) ON DELETE SET NULL,
  motivo_escalamiento  text,
  escalada_at          timestamptz,
  turno_en_curso_at    timestamptz,                              -- fase 1: candado de turno
  turnos_agente        integer     NOT NULL DEFAULT 0,
  tokens_entrada       integer     NOT NULL DEFAULT 0,
  tokens_salida        integer     NOT NULL DEFAULT 0,
  ultimo_entrante_at   timestamptz,
  ultimo_saliente_at   timestamptz,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wa_conversaciones_telefono_chk
    CHECK (telefono ~ '^[0-9]{7,20}$'),
  CONSTRAINT wa_conversaciones_tipo_contacto_chk
    CHECK (tipo_contacto IN ('cliente_nuevo', 'cliente_con_servicio', 'tecnico', 'supervisor', 'interno')),
  CONSTRAINT wa_conversaciones_estado_chk
    CHECK (estado IN ('abierta', 'boton_enviado', 'solicitud_creada', 'escalada', 'cerrada')),
  CONSTRAINT wa_conversaciones_modo_chk
    CHECK (modo IN ('fijo', 'agente', 'persona')),
  CONSTRAINT wa_conversaciones_datos_chk
    CHECK (jsonb_typeof(datos) = 'object'),
  CONSTRAINT wa_conversaciones_anuncio_chk
    CHECK (anuncio IS NULL OR jsonb_typeof(anuncio) = 'object')
);

COMMENT ON TABLE public.wa_conversaciones IS
  'Agente de WhatsApp: una conversación por teléfono que escribe a la línea de la API. Solo service_role. Ver docs/mejoras-futuras/agente-whatsapp/README.md.';
COMMENT ON COLUMN public.wa_conversaciones.tipo_contacto IS
  'Quién escribe, según src/lib/services/agente-wa/enrutador.ts. Se recalcula con cada mensaje entrante.';
COMMENT ON COLUMN public.wa_conversaciones.anuncio IS
  'Campos del objeto referral de la Cloud API (source_type, source_id, source_url, headline, body, media_type, ctwa_clid) + recibido_at y wamid del mensaje que lo trajo.';
COMMENT ON COLUMN public.wa_conversaciones.ultimo_saliente_at IS
  'Última respuesta del agente. La fase 0 la usa como candado: la respuesta fija sale una sola vez (NULL o con más de 24 h).';

-- Una sola conversación abierta por teléfono.
CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_conversaciones_telefono_abierta
  ON public.wa_conversaciones (telefono)
  WHERE estado <> 'cerrada';

CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_conversaciones_token
  ON public.wa_conversaciones (token);

CREATE INDEX IF NOT EXISTS idx_wa_conversaciones_solicitud
  ON public.wa_conversaciones (solicitud_id)
  WHERE solicitud_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_wa_conversaciones_ultimo_entrante
  ON public.wa_conversaciones (ultimo_entrante_at DESC);

ALTER TABLE public.wa_conversaciones ENABLE ROW LEVEL SECURITY;
-- Sin policies: anon/authenticated no ven ni escriben nada; service_role bypassa.

-- ── wa_mensajes ─────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.wa_mensajes (
  id               uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  conversacion_id  uuid        NOT NULL REFERENCES public.wa_conversaciones(id) ON DELETE CASCADE,
  wamid            text,                                   -- id de Meta; NULL en salientes de la fase 0
  direccion        text        NOT NULL,
  autor            text        NOT NULL,
  tipo             text        NOT NULL,                   -- text, audio, image, interactive, ... (lo que mande Meta)
  texto            text,                                   -- se borrará al vencer la retención (fase 1)
  detalle          jsonb,                                  -- qué decidió el agente con este mensaje
  procesado_at     timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT wa_mensajes_direccion_chk
    CHECK (direccion IN ('entrante', 'saliente')),
  CONSTRAINT wa_mensajes_autor_chk
    CHECK (autor IN ('cliente', 'agente', 'sistema', 'persona')),
  CONSTRAINT wa_mensajes_detalle_chk
    CHECK (detalle IS NULL OR jsonb_typeof(detalle) = 'object')
);

COMMENT ON TABLE public.wa_mensajes IS
  'Agente de WhatsApp: mensajes entrantes y salientes de cada conversación. Solo service_role.';
COMMENT ON COLUMN public.wa_mensajes.wamid IS
  'Identificador de Meta. El índice único evita procesar dos veces el mismo mensaje cuando Meta reintenta el webhook. Varias filas con NULL conviven.';
COMMENT ON COLUMN public.wa_mensajes.autor IS
  'cliente = quien escribe a la línea (sea cliente, técnico o supervisor; lo distingue wa_conversaciones.tipo_contacto); sistema = respuesta fija; agente = IA (fase 1); persona = equipo (fase 2).';

-- Deduplicación: un wamid se guarda una sola vez (los NULL no chocan).
CREATE UNIQUE INDEX IF NOT EXISTS idx_wa_mensajes_wamid
  ON public.wa_mensajes (wamid);

CREATE INDEX IF NOT EXISTS idx_wa_mensajes_conversacion
  ON public.wa_mensajes (conversacion_id, created_at);

ALTER TABLE public.wa_mensajes ENABLE ROW LEVEL SECURITY;
-- Sin policies: anon/authenticated no ven ni escriben nada; service_role bypassa.

NOTIFY pgrst, 'reload schema';

-- Verificación (después de aplicar):
--   SELECT relname, relrowsecurity FROM pg_class
--   WHERE oid IN ('public.wa_conversaciones'::regclass, 'public.wa_mensajes'::regclass);   -- true, true
--   SELECT tablename, policyname FROM pg_policies
--   WHERE tablename IN ('wa_conversaciones', 'wa_mensajes');                               -- 0 filas
--   SELECT indexname, indexdef FROM pg_indexes
--   WHERE tablename IN ('wa_conversaciones', 'wa_mensajes') ORDER BY 1;                    -- 2 pkey + 6 índices
