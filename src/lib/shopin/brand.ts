/**
 * Logos oficiales de Shopin (la plataforma, no una marca). Los archivos viven en public/brand/shopin/.
 *
 * Variantes:
 * - D = para fondo oscuro (letras/carrito blancos). W = para fondo blanco (letras/carrito negros).
 * - `official`: los 4 archivos tal cual se entregaron (con su fondo negro o blanco, 795×423 y 423×423).
 * - `onDark` / `onLight`: los mismos dibujos sin fondo y recortados, para ponerlos sobre cualquier color
 *   (cabeceras, correos, la foto genérica). Se generan de los oficiales; si cambian, se regeneran.
 *
 * Regla: donde hoy diría «SHOPIN» en letras como logo, va la imagen; en frases («Entra a Shopin») el
 * texto alterno de la imagen sigue diciendo «Shopin» para lectores de pantalla y correos sin imágenes.
 */

/** Origen público de Shopin. Los correos necesitan URLs absolutas para las imágenes. */
export const SHOPIN_ORIGIN = "https://shopin.prep4sales.com";

const DIR = "/brand/shopin";

export const SHOPIN_LOGOS = {
  official: {
    logoD: `${DIR}/logo-d.png`,
    logoW: `${DIR}/logo-w.png`,
    isotipoD: `${DIR}/isotipo-d.png`,
    isotipoW: `${DIR}/isotipo-w.png`,
  },
  /** Letras blancas sin fondo (para fondos oscuros). 620×204. */
  logoOnDark: `${DIR}/logo-blanco.png`,
  /** Letras negras sin fondo (para fondos claros). 620×204. */
  logoOnLight: `${DIR}/logo-negro.png`,
  /** Carrito blanco sin fondo. 277×258. */
  isotipoOnDark: `${DIR}/isotipo-blanco.png`,
  /** Carrito negro sin fondo. 277×258. */
  isotipoOnLight: `${DIR}/isotipo-negro.png`,
  /** Ícono de la pestaña: carrito blanco en cuadrado negro (se ve en pestañas claras y oscuras). */
  favicon: `${DIR}/isotipo-d.png`,
} as const;

/** Proporción del logo recortado (ancho / alto), para fijar el alto y calcular el ancho. */
export const SHOPIN_LOGO_RATIO = 620 / 204;

/** URL absoluta de un archivo de Shopin (para correos). */
export const shopinAssetUrl = (path: string) => `${SHOPIN_ORIGIN}${path}`;
