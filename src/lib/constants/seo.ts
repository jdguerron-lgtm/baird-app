/**
 * Imagen para compartir en WhatsApp / redes (1200×630). El archivo es
 * src/app/opengraph-image.jpg, que Next sirve en /opengraph-image.jpg.
 *
 * Next solo la aplica sola a las rutas que NO definen su propio `openGraph`:
 * un `openGraph` en una página o layout hijo reemplaza al del padre completo,
 * imagen incluida. Por eso toda página con `openGraph` propio debe incluir
 * `images: [OG_IMAGEN]`.
 */
export const OG_IMAGEN = {
  url: 'https://lineablanca.bairdservice.com/opengraph-image.jpg',
  width: 1200,
  height: 630,
  alt: 'Baird Service: técnicos verificados de electrodomésticos a domicilio en Bogotá',
}
