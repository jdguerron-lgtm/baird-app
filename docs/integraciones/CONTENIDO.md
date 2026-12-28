# Contrato app ↔ contenido (v1.0)

> Integración entre `baird-app` (este repo) y `baird-contenido` (pipeline que produce y
> publica las piezas de redes). Copia de este documento en el otro repo:
> `docs/CONTRATO_BAIRD_APP.md`. **Si cambias uno, cambia el otro en el mismo día.**
>
> Código: `src/lib/integraciones/contenido.ts`. Pruebas del contrato:
> `src/__tests__/lib/integraciones/contenido.test.ts`.

## 1. Quién hace qué

- **Contenido → app:** solo enlaces. Cada pieza lleva a `/solicitar`, `/registro` o una
  landing con `utm_source`, `utm_medium` y `utm_campaign=<id de la pieza>`.
- **App → contenido:** solo lectura por HTTP. Contenido no tiene servidor: corre en un PC,
  pregunta y la app responde. La app nunca llama a contenido ni depende de él.
- **Nunca** se comparte la base de datos ni se intercambian datos personales.

## 2. Ambientes

| | Pruebas | Producción |
|---|---|---|
| App | Preview de Vercel de la rama (base `baird-staging`) | `https://lineablanca.bairdservice.com` |
| Clave (`CONTENIDO_API_KEY`) | Valor propio, scope **Preview** en Vercel | Valor propio, scope **Production** |
| En contenido (`.env`) | `BAIRD_APP_URL_PRUEBAS` + `BAIRD_APP_KEY_PRUEBAS` (+ `BAIRD_APP_BYPASS_PRUEBAS`) | `BAIRD_APP_URL` (opcional) + `BAIRD_APP_KEY` |
| Campo `ambiente` de la respuesta | `preview` | `production` |

Las dos claves son distintas: una de pruebas no lee producción. Sin `CONTENIDO_API_KEY`
(o con menos de 24 caracteres) los endpoints con clave responden **503**: quedan apagados,
nunca abiertos. El lector de contenido compara el `ambiente` de la respuesta con el que
esperaba y falla si no coincide.

La Preview de Vercel tiene protección de acceso: para leerla desde un script hace falta el
"Protection Bypass for Automation" del proyecto (Vercel → Settings → Deployment Protection).
El lector lo manda en el header `x-vercel-protection-bypass` si `BAIRD_APP_BYPASS_PRUEBAS`
está definido.

## 3. Endpoints

### 3.1 `GET /api/public/catalogo` — público

Lo mismo que muestra el sitio, en JSON. Sale de las constantes que cobra `/solicitar`.

```jsonc
{
  "contrato": "1.0",
  "moneda": "COP",
  "iva_incluido": true,
  "precios": {
    "diagnostico": 84000,
    "reparacion_visita": 84000,          // la reparación la cotiza el técnico después
    "cambio_filtro": 180000,
    "mantenimiento": { "Lavadora": 126000, "Nevera": 147000, "…": 0 },
    "mantenimiento_desde": 105000,
    "mantenimiento_hasta": 189000,
    "anticipo_porcentaje": 0.5,
    "anticipo_diagnostico": 42000,
    "recargo_fin_de_semana_o_festivo": 7140
  },
  "condiciones": {
    "cancelar_sin_costo_horas_antes": 4,
    "anticipo_se_cobra": "al_asignar_tecnico",
    "garantia_sin_costo_marcas": ["Mabe"],
    "terminos_version": "2026.10.29"
  },
  "equipos": ["Lavadora", "…"],
  "tipos_solicitud": ["Diagnóstico", "Reparación", "Mantenimiento", "Cambio de filtro"],
  "cobertura": ["Bogotá", "Soacha", "…"],
  "urls": {
    "home": "…", "solicitar": "…", "registro_tecnicos": "…", "servicios": "…", "tienda": "…",
    "landings": [{ "tipo": "equipo", "nombre": "Lavadora", "url": "…" }]
  },
  "utm": { "parametros_aceptados": ["utm_source", "…"], "llave_de_pieza": "utm_campaign", "largo_maximo": 200 }
}
```

Los valores del ejemplo son ilustrativos: la fuente es la respuesta en vivo. Las `urls`
son siempre las de producción, también cuando se consulta el ambiente de pruebas.

### 3.2 `GET /api/integraciones/contenido/salud` — con clave

`Authorization: Bearer <CONTENIDO_API_KEY>`.

```json
{ "contrato": "1.0", "ambiente": "preview", "base_de_datos": "ok", "generado_at": "2026-12-28T15:00:00.000Z" }
```

200 si todo está bien; 503 si la app no llega a su base (o si la integración no está
configurada en ese ambiente); 401 si la clave no es la de ese ambiente.

### 3.3 `GET /api/integraciones/contenido/resultados` — con clave

Parámetros opcionales `desde` y `hasta` (`YYYY-MM-DD`, días de Bogotá, ambos incluidos).
Sin parámetros: últimos 90 días. Rango máximo: 366 días.

```jsonc
{
  "contrato": "1.0",
  "ambiente": "production",
  "generado_at": "…",
  "rango": { "desde": "2026-12-01", "hasta": "2026-12-28" },
  "atribucion": "ultimo_toque_no_directo",
  "totales": { "solicitudes": 12, "con_campana": 5, "sin_campana": 7 },
  "campanas": [
    {
      "utm_campaign": "W50-V01",
      "utm_source": "instagram",       // en minúsculas
      "utm_medium": "reel",            // en minúsculas
      "canal": "social",               // clasificación de la app: social | meta_ads | google_ads | campana | …
      "solicitudes": 3,
      "particulares": 2,
      "garantias": 1,
      "con_tecnico": 2,                // un técnico aceptó
      "completadas": 1,                // servicio prestado y confirmado
      "perdidas": 1,                   // cancelada, sin agendar, no-show o rechazo
      "en_curso": 1,
      "primera_solicitud": "…",
      "ultima_solicitud": "…"
    }
  ],
  "sin_campana": { "directo": 5, "organico_buscador": 2 }
}
```

Reglas:

- **Solo conteos.** Nunca ids, nombres, teléfonos, direcciones ni valores por solicitud.
- Una fila por combinación `utm_campaign` + `utm_source` + `utm_medium`.
- Se acredita al **último toque no directo** del cliente (mismo modelo de GA4 y Ads).
- Solo cuenta solicitudes creadas desde `/solicitar` con origen guardado (desde 2026-10-24).
  Las de carga masiva y las creadas desde el admin no tienen origen y no aparecen.
- `solicitudes = completadas + perdidas + en_curso`.
- Los **registros de técnicos** (`/registro`) todavía no guardan origen: no se reportan.

## 4. Reglas de UTM (lo que contenido debe cumplir)

1. Todo enlace a la app lleva `utm_source`, `utm_medium` y `utm_campaign`.
2. `utm_campaign` = id de la pieza (p. ej. `W50-V01`), **idéntico** al del brief. Es la
   llave con la que `/resultados` devuelve los números; si cambia una letra, no se une.
3. `utm_source` = plataforma en minúsculas (`instagram`, `facebook`, `tiktok`, `youtube`,
   `linkedin`, `whatsapp`). `utm_medium` = formato (`reel`, `video`, `short`, `carrusel`,
   `historia`, `post`). Para pauta paga, `utm_medium=paid_social`: es lo ÚNICO que hace que
   la app la clasifique como `meta_ads`. El `fbclid` no sirve para eso, porque Facebook e
   Instagram lo agregan también a los clics orgánicos.
4. Ningún parámetro fuera de `utm.parametros_aceptados` del catálogo: uno desconocido hace
   que esa visita se mida sin la etiqueta de Ads ni el pixel.
5. Máximo 200 caracteres por valor.

## 5. Cómo se cambia el contrato

- **Agregar** un campo es compatible: se sube el menor (`1.0` → `1.1`). El lector de
  contenido acepta cualquier `1.x`.
- **Renombrar, quitar o cambiar el significado** de un campo rompe: se sube el mayor
  (`2.0`), se actualiza el lector de contenido en el mismo cambio y se prueba en pruebas
  antes de producción. Durante la transición la app puede servir los dos nombres.
- Las pruebas de `contenido.test.ts` fijan los nombres de campo. Si una falla por un
  rename, no se corrige la prueba: se sigue este procedimiento.

## 6. Verificación antes y después de un despliegue grande

Desde `baird-contenido`:

```bash
node contenido/templates/baird-app.js verificar --ambiente pruebas
node contenido/templates/baird-app.js verificar --ambiente produccion
```

Comprueba catálogo, salud y resultados, la versión del contrato, que el `ambiente`
respondido sea el esperado y que los precios citados en el contexto del proyecto coincidan
con los de la app. Sale con código distinto de cero si algo no cuadra.
