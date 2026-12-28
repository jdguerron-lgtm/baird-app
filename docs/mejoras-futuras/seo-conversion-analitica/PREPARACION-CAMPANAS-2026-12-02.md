# Preparación para campañas (Google Ads + Meta Ads) — 2026-12-02

> Auditoría de medición en producción + lo que falta para poder optimizar campañas.
> Complementa `ESTUDIO-2026-10-24.md` (mismos IDs M1–M9). Lo técnico vive en
> `docs/ARQUITECTURA.md` § Analítica.

## 1. Qué se verificó en producción (2026-12-02)

Prueba con navegador automatizado contra `lineablanca.bairdservice.com`:

| Punto | Resultado |
|---|---|
| GA4 `G-DXSC4J9RGF` y `G-ZPGP3D68XP` reciben `page_view` | OK |
| Google Ads `AW-18163777075` recibe la visita y guarda el clic (`_gcl_aw`) con `gclid` / `gbraid` / `gad_source` | OK |
| `cta_click`, `form_start`, `whatsapp_click` llegan a GA4 con sus parámetros | OK |
| Origen del lead en `localStorage` (`baird_atribucion`: utm, gclid, landing) | OK |
| Portales internos (`/admin`, `/tecnico`) sin ninguna etiqueta | OK |
| Página con token: `page_view` saneado (`/servicio/[token]`) | OK |
| Página con token: evento automático `scroll` | **Fuga**: llegaba con el token real → corregido (PR de esta fecha) |
| Meta Pixel | **No existía** → agregado, apagado por defecto |
| `generate_lead` y conversión de Ads al enviar `/solicitar` | **No probado en producción** (crearía una solicitud real y avisaría a técnicos). Probar en staging o con un envío de prueba coordinado |

## 2. Estado de las cuentas

**Google Ads** (cuenta 262-918-6921, datos desde 2026-11-18): las 15 campañas están en
pausa, incluidas `Baird LB · Genérico · Bogotá`, `Baird LB · Marca · Bogotá` y
`Servicio Linea Blanca`. Cero impresiones y cero gasto en el periodo.

- La acción `Solicitud de servicio (formulario web)` está habilitada, es principal y cuenta
  una por clic. Es la única que debe optimizar las campañas de línea blanca.
- La cuenta es compartida con la tienda y tiene ~20 acciones principales más (carrito,
  compra, llamadas, "Contacto", "Formulario de contacto - Enviar"…). Con el objetivo por
  defecto de la cuenta, una campaña de línea blanca optimizaría también por carritos de la
  tienda. **Cada campaña de línea blanca debe usar objetivos de conversión específicos de la
  campaña**, con solo `Solicitud de servicio (formulario web)`.
- Las acciones importadas de GA4 `Línea Blanca … generate_lead / qualify_lead /
  close_convert_lead / purchase` aparecen ocultas (disponibles, sin usar). El sitio hoy solo
  manda `generate_lead`; no importar `generate_lead` como principal o el lead se cuenta doble
  con la acción del Google tag.

**Leads en la BD** (`solicitudes_servicio.origen`, desde 2026-10-24): 11 solicitudes
particulares con origen — 7 directo, 3 orgánico de buscador, 1 referido. Ninguna con
`gclid` ni `fbclid`, coherente con las campañas en pausa. Noviembre: 7 solicitudes
particulares en total.

**Meta**: no hay pixel instalado ni cuenta publicitaria conectada a las herramientas de
análisis.

## 3. Qué quedó listo en el código

- **GA4 sin tokens**: scroll, clics automáticos y eventos propios ya no llevan la URL real
  en páginas con token.
- **Meta Pixel** con kill-switch (`NEXT_PUBLIC_META_PIXEL_ID`): `PageView`, `Lead` (con
  `eventID` = id de la solicitud, valor y moneda) y `Contact`. Solo páginas públicas.
- **UTM nuevos de GA4** (`utm_source_platform`, `utm_creative_format`,
  `utm_marketing_tactic`) aceptados en la URL y guardados en el origen del lead.

## 4. Checklist antes de prender campañas

Bloqueantes:

1. **Política de privacidad § 10 Cookies.** Hoy dice que no hay cookies publicitarias de
   terceros, y el Google tag ya instala `_gcl_au` / `_gcl_aw` (pendiente M7 del estudio).
   Hay que nombrar a Google (Analytics y Ads) y a Meta (Pixel) como encargados, describir
   las cookies publicitarias y subir `PRIVACIDAD_VERSION`. Con eso se pueden encender el
   pixel y las conversiones mejoradas de Ads.
2. **Decidir consentimiento.** No hay banner ni Consent Mode v2. La Ley 1581 exige
   autorización para tratar datos personales; definir con el asesor legal si basta el aviso
   en la política o se requiere banner.
3. **Probar el lead de punta a punta** en staging (`NEXT_PUBLIC_ANALYTICS_HOSTS` con el host
   de staging): enviar `/solicitar` y confirmar `generate_lead` en GA4 DebugView, la
   conversión en Google Ads y `Lead` en el Administrador de eventos de Meta.

Google Ads:

4. Objetivos de conversión específicos por campaña (ver § 2).
5. Etiquetado automático (gclid) activo en la cuenta — sin eso no hay `gclid` en el lead.
6. Vincular la propiedad GA4 "Línea Blanca" con la cuenta de Ads y decidir cuál propiedad
   es la de reporte (pendiente M6: se recomienda Línea Blanca).

Meta:

7. Crear el pixel / conjunto de datos en el Administrador de eventos, verificar el dominio
   `bairdservice.com` y poner `NEXT_PUBLIC_META_PIXEL_ID` en Vercel (Production).
8. Priorizar `Lead` como evento de optimización de la campaña.

Convención de URL para los anuncios (así el origen del lead queda completo):

- Google Ads: etiquetado automático; opcional plantilla de seguimiento con
  `utm_source=google&utm_medium=cpc&utm_campaign={campaignid}`.
- Meta: `utm_source=facebook&utm_medium=paid_social&utm_campaign={{campaign.name}}&utm_term={{adset.name}}&utm_content={{ad.name}}&utm_id={{campaign.id}}`.
  No usar parámetros fuera de `utm_*`: cualquier otro hace que esa visita se mida sin la
  etiqueta de Ads ni el pixel (se trata como URL no pública).

## 5. Siguiente fase — optimizar por servicio pagado, no por formulario

Con ~7 leads particulares al mes el formulario enviado es una señal escasa y no distingue
un lead bueno de uno malo. Lo que más mejora la puja es devolverle a las plataformas qué
leads terminaron en servicio:

- **Google Ads — conversiones offline por `gclid`.** El `gclid` ya queda en
  `solicitudes_servicio.origen`. Falta un export (o envío por API) de "anticipo pagado" y
  "servicio completado" con fecha y valor, y dos acciones de conversión de tipo importación.
- **Meta — API de Conversiones.** Enviar `Lead` desde `/api/solicitar` con el mismo
  `event_id` que ya manda el pixel (deduplica) y, después, eventos de calidad del lead.
  Requiere token de acceso del conjunto de datos y la política de privacidad actualizada
  (se envía el teléfono con hash).
- **`purchase` en GA4** al aprobarse un pago Wompi: sigue en pausa (módulo `[pagos]`).
