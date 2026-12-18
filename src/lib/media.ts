/**
 * Fotos de la tienda: de dónde vienen (Instagram o subidas por el equipo) y cómo se encuadran
 * en cada formato. Las referencias a fotos siguen siendo strings ("img/x.jpg", una URL o "local:<id>"
 * en la demo); el encuadre vive aparte, por foto y por formato.
 */

/** Formatos de la tienda (relación de aspecto). */
export type FormatId = "4:5" | "1:1" | "3:4" | "16:9" | "16:10";

export const FORMATS: Record<FormatId, {
  label: string; w: number; h: number;
  /** Ancho mínimo recomendado (px) para que no se vea borrosa. */
  minW: number;
  /**
   * Tamaño ideal para subir (px, ancho × alto): cubre el espacio más grande donde se muestra,
   * en pantallas de alta densidad (celulares 3x, laptops 2x), sin pesar de más.
   */
  ideal: { w: number; h: number };
}> = {
  "4:5": { label: "Vertical 4:5", w: 4, h: 5, minW: 1080, ideal: { w: 1080, h: 1350 } },
  "1:1": { label: "Cuadrada 1:1", w: 1, h: 1, minW: 600, ideal: { w: 1080, h: 1080 } },
  "3:4": { label: "Vertical 3:4", w: 3, h: 4, minW: 1080, ideal: { w: 1080, h: 1440 } },
  "16:9": { label: "Horizontal 16:9", w: 16, h: 9, minW: 1920, ideal: { w: 1920, h: 1080 } },
  "16:10": { label: "Horizontal 16:10", w: 16, h: 10, minW: 1080, ideal: { w: 1280, h: 800 } },
};

/** «1080 × 1350 px» (ancho × alto). */
export const idealSize = (format: FormatId) => `${FORMATS[format].ideal.w} × ${FORMATS[format].ideal.h} px`;

/** Encuadre: punto de la foto que se mantiene a la vista (0–100 %) y zoom (1 = sin zoom). */
export type Frame = { x: number; y: number; zoom: number };
export const CENTER: Frame = { x: 50, y: 50, zoom: 1 };

export type MediaItem = {
  /** id en la base (Fase 3). */
  id?: string;
  src: string;
  origin: "ig" | "upload";
  igMediaId?: string;
  width?: number;
  height?: number;
  name?: string;
  alt?: string;
  frames?: Partial<Record<FormatId, Frame>>;
  /** Anchos (px) de las copias livianas WebP que hay junto a la foto (ver `variantUrl`). */
  variants?: number[];
  createdAt?: string;
};

/** Fotos conocidas de la marca, por src. */
export type MediaMap = Record<string, MediaItem>;

/**
 * Dónde se usa cada foto y en qué formato. `d` = escritorio, `m` = celular.
 * Cuando ambos formatos son distintos conviene permitir una foto por formato.
 */
export type Slot = {
  d: FormatId; m: FormatId; label: string;
  /** Dónde y cómo se ve en la tienda (ayuda del admin). Medidas tomadas de store.css. */
  where: string;
  /** Consejo propio de la sección (recortes, texto encima…). */
  tip?: string;
};
export const SLOTS = {
  product: {
    d: "4:5", m: "4:5", label: "Foto de producto",
    where: "En el catálogo, en la galería del producto (hasta 490 × 610 px en escritorio y todo el ancho en celular) y en el carrito.",
  },
  hero: {
    d: "16:9", m: "3:4", label: "Portada",
    where: "Es la foto grande del inicio y ocupa todo el ancho de la pantalla: 680 px de alto en escritorio y 560 px en celular.",
    tip: "En pantallas muy anchas la portada se ve más baja que la foto y se recorta un poco arriba y abajo; en celular se recortan los costados. Deja lo importante al centro y deja aire abajo a la izquierda, donde va el título.",
  },
  tiles: {
    d: "4:5", m: "16:10", label: "Acceso por línea",
    where: "Las 3 tarjetas con foto del inicio: en escritorio van lado a lado en vertical (unos 370 × 470 px) y en celular una debajo de otra, en horizontal (todo el ancho, unos 390 × 245 px).",
    tip: "El título va encima de la foto, abajo a la izquierda: evita que ahí haya algo importante.",
  },
  partyBand: {
    d: "4:5", m: "4:5", label: "Banda de pedido especial",
    where: "La foto de la franja de color del inicio (hasta unos 550 × 685 px en escritorio, todo el ancho en celular).",
  },
  inside: {
    d: "4:5", m: "4:5", label: "¿Qué hay dentro?",
    where: "La foto junto al texto «¿Qué hay dentro?» del inicio (hasta unos 550 × 685 px en escritorio, todo el ancho en celular).",
  },
  models: {
    d: "1:1", m: "1:1", label: "Modelo",
    where: "La cuadrícula de fotos chicas del inicio: 6 por fila en escritorio y 3 en celular (unos 185 × 185 px cada una).",
  },
  highlight: {
    d: "1:1", m: "1:1", label: "Círculo destacado",
    where: "Los círculos tipo historias del inicio (84 × 84 px en escritorio y 68 × 68 px en celular). Se recorta en círculo.",
    tip: "Deja lo importante al centro: las esquinas no se ven.",
  },
  news: {
    d: "4:5", m: "4:5", label: "Novedad",
    where: "Las tarjetas del carrusel de Novedades del inicio (unos 260 × 325 px en escritorio y 240 × 300 px en celular).",
    tip: "Es el mismo formato de un post vertical de Instagram: puedes subir la misma imagen.",
  },
  party: {
    d: "4:5", m: "4:5", label: "Formulario de pedido especial",
    where: "La foto junto al formulario de pedido especial, solo en escritorio (unos 550 × 685 px). En celular no se muestra.",
  },
  notFound: {
    d: "4:5", m: "4:5", label: "Página no encontrada",
    where: "La foto de la página que sale cuando un link no existe (hasta 460 × 575 px).",
  },
} satisfies Record<string, Slot>;
export type SlotId = keyof typeof SLOTS;

/**
 * Imágenes que no son fotos con encuadre (logo, QR, insumos): mismo tipo de ayuda en el admin.
 * `size` es el tamaño ideal para subir.
 */
export type ImageSpec = { label: string; size: string; shape: string; where: string; tip?: string };
export const OTHER_IMAGES = {
  logo: {
    label: "Logo", size: "400 × 400 px (si es alargado, 800 × 400 px)", shape: "PNG con fondo transparente",
    where: "En la cabecera de todas las páginas (64 px de alto), en el pie (112 px de alto) y en el menú del panel. Se muestra completo, sin recortes.",
    tip: "Si es alargado, que no sea más de 2 veces más ancho que alto: si no, se achica para entrar en la cabecera.",
  },
  favicon: {
    label: "Ícono de la pestaña (favicon)", size: "512 × 512 px", shape: "cuadrada 1:1, PNG",
    where: "En la pestaña del navegador (16–32 px), en los favoritos, al guardar la tienda en la pantalla del celular y junto a tu tienda en los resultados de Google.",
    tip: "Se ve muy chiquito: usa solo el símbolo o la inicial de tu marca, centrado y con buen contraste, sin textos largos. Si no subes uno, se usa tu logo.",
  },
  share: {
    label: "Imagen al compartir", size: "1200 × 630 px", shape: "horizontal 1.91:1",
    where: "La foto que sale cuando alguien comparte el link de tu tienda por WhatsApp, Facebook o Instagram. Los productos usan su primera foto.",
    tip: "WhatsApp a veces la muestra cuadrada: deja lo importante al centro.",
  },
  yapeQr: {
    label: "QR de Yape", size: "600 × 600 px o más", shape: "cuadrada 1:1",
    where: "En el pago, junto al número de Yape (132 × 132 px). Tiene que verse nítido para que lo puedan escanear.",
    tip: "Usa la imagen que descargas en Yape («Mi QR» › Descargar), sin capturas de pantalla recortadas.",
  },
  local: {
    label: "Foto del local", size: "1280 × 800 px", shape: "horizontal 16:10",
    where: "En la página Locales: la primera es la principal (tarjeta y ficha del local) y las demás van debajo, en miniatura. Google también la usa para tu local.",
    tip: "La primera, de la fachada o la entrada, para que te reconozcan al llegar. Las demás, del interior.",
  },
  supply: {
    label: "Foto del insumo", size: "1080 × 1080 px", shape: "cuadrada 1:1",
    where: "En el inventario y, si el insumo se ofrece en una página a medida (p. ej. el configurador de arreglos), como miniatura cuadrada para el cliente.",
  },
} satisfies Record<string, ImageSpec>;

/** Ficha de ayuda de una sección con formato (portada, producto…), para mostrar igual que OTHER_IMAGES. */
export function slotSpec(slot: Slot): ImageSpec[] {
  const two = hasTwoFormats(slot);
  const one = (f: FormatId, who?: string): ImageSpec => ({
    label: who ? `${slot.label} · ${who}` : slot.label, size: idealSize(f), shape: FORMATS[f].label.toLowerCase(), where: slot.where, tip: slot.tip,
  });
  return two ? [one(slot.d, "escritorio"), one(slot.m, "celular")] : [one(slot.d)];
}

/** Listas de fotos cuyo nombre no coincide con el formato (models.photos → Modelo). */
const SLOT_ALIAS: Record<string, SlotId> = { photos: "models" };
export const slotFor = (key: string): Slot => (SLOTS as Record<string, Slot>)[SLOT_ALIAS[key] ?? key] ?? SLOTS.product;
export const hasTwoFormats = (s: Slot) => s.d !== s.m;

const clamp = (n: number, a: number, b: number) => Math.min(b, Math.max(a, n));
export function normFrame(f?: Partial<Frame>): Frame {
  return { x: clamp(f?.x ?? 50, 0, 100), y: clamp(f?.y ?? 50, 0, 100), zoom: clamp(f?.zoom ?? 1, 1, 3) };
}

export function frameOf(media: MediaMap | undefined, src: string, format: FormatId): Frame {
  return normFrame(media?.[src]?.frames?.[format]);
}

/** Estilo para un <img> con object-fit: cover dentro de un contenedor con overflow: hidden. */
export function frameStyle(f: Frame): { objectPosition: string; transform?: string; transformOrigin?: string } {
  const pos = `${f.x}% ${f.y}%`;
  return f.zoom > 1 ? { objectPosition: pos, transform: `scale(${f.zoom})`, transformOrigin: pos } : { objectPosition: pos };
}

/** Variables CSS para que la tienda cambie de encuadre según el ancho (ver `img.fr` en store.css). */
export function frameVars(d: Frame, m: Frame): Record<string, string> {
  return {
    "--px": `${d.x}%`, "--py": `${d.y}%`, "--pz": String(d.zoom),
    "--pxm": `${m.x}%`, "--pym": `${m.y}%`, "--pzm": String(m.zoom),
  };
}

/** ¿La foto alcanza para el formato? Devuelve un aviso o null. */
export function sizeWarning(width: number | undefined, format: FormatId, zoom = 1): string | null {
  if (!width) return null;
  const need = FORMATS[format].minW * zoom;
  if (width >= need) return null;
  return `La foto mide ${width} px de ancho y para ${FORMATS[format].label.toLowerCase()} se recomiendan ${Math.round(need)} px o más. Puede verse borrosa en pantallas grandes.`;
}

export const isLocal = (src: string | undefined) => !!src && src.startsWith("local:");

/* ── Copias livianas ──
 * Cada foto de Supabase puede tener copias WebP más chicas al lado: «…/abc.jpg» → «…/abc.w480.webp».
 * La tienda las ofrece con srcset y el navegador baja solo la que necesita (una miniatura de la grilla
 * pesa ~30 KB en vez de la foto entera). Son lo que más baja el tráfico, que es lo que cuesta servir.
 */

/** Anchos que se generan. Uno que no sea menor que la foto original no se genera. */
export const VARIANT_WIDTHS = [480, 960, 1600] as const;

/** Las copias solo existen para fotos del bucket «media» de Supabase. */
export const canHaveVariants = (src: string) => /\/storage\/v1\/object\/public\/media\/.+\.(jpe?g|png|webp)$/i.test(src) && !isVariant(src);

/** «…/abc.jpg» → «…/abc.w480.webp». */
export const variantUrl = (src: string, width: number) => src.replace(/\.(jpe?g|png|webp)$/i, `.w${width}.webp`);

export const isVariant = (src: string) => /\.w\d+\.webp$/i.test(src);

/** srcset de una foto con copias, o undefined si no tiene. Incluye la original cuando se sabe su ancho. */
export function srcSetOf(item: Pick<MediaItem, "src" | "variants" | "width"> | undefined, url: string | undefined): string | undefined {
  if (!item?.variants?.length || !url || url !== item.src) return undefined;
  const ws = [...item.variants].sort((a, b) => a - b);
  const parts = ws.map((w) => `${variantUrl(item.src, w)} ${w}w`);
  if (item.width && item.width > ws[ws.length - 1]) parts.push(`${item.src} ${item.width}w`);
  return parts.join(", ");
}
