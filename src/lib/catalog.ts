import type { BuyQuestion, Catalog, LineDetail, Product, ProductKind, ProductSection, SaleMode, Variant } from "./types";
import { formatPrice } from "./format";

export const LOW_STOCK = 3;
/** Unidades que se pueden pedir de un producto que se vende sin control de stock. */
export const UNTRACKED_STOCK = 999;

/** false = se vende sin contar unidades. También entiende el `stockMode` de los productos del admin (vistas previas). */
export function tracksStock(p: Product & { stockMode?: "stock" | "none" }): boolean {
  return p.trackStock !== false && p.stockMode !== "none";
}

export function productKind(p: Pick<Product, "kind" | "variants">): ProductKind {
  return p.kind ?? (p.variants.length > 1 ? "options" : "simple");
}

/** El cliente tiene que elegir una opción (y cada una puede tener su precio). */
export function hasOptions(p: Pick<Product, "kind" | "variants">): boolean {
  return productKind(p) === "options" && p.variants.length > 1;
}

/** Foto a mostrar para una opción: la suya si tiene, si no la portada del producto. */
export function variantImage(p: Product, v: Variant): string {
  return v.image && p.images.includes(v.image) ? v.image : p.images[0];
}

// ─────────── cómo se vende: comprar y/o cotizar ───────────

export const SALE_MODES: SaleMode[] = ["buy", "quote", "book"];
export const MAX_QUOTE_QUESTIONS = 5;
export const MAX_SECTIONS = 8;
/** Preguntas al comprar por producto, opciones por pregunta y largo de una respuesta escrita (la base usa los mismos topes). */
export const MAX_BUY_QUESTIONS = 3;
export const MAX_BUY_OPTIONS = 8;
export const MAX_BUY_ANSWER = 120;

/** Lee las preguntas al comprar guardadas (base o JSON): solo las válidas. */
export function buyQuestionsFrom(raw: unknown): BuyQuestion[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
    .map((x): BuyQuestion => ({
      id: typeof x.id === "string" ? x.id.trim().slice(0, 40) : "",
      label: typeof x.label === "string" ? x.label.trim().slice(0, 80) : "",
      options: Array.isArray(x.options)
        ? [...new Set((x.options as unknown[]).filter((o): o is string => typeof o === "string").map((o) => o.trim().slice(0, 40)).filter(Boolean))].slice(0, MAX_BUY_OPTIONS)
        : [],
      required: x.required !== false,
    }))
    .filter((q) => q.id && q.label && !seen.has(q.id) && (seen.add(q.id), true))
    .map((q) => (q.options.length === 1 ? { ...q, options: [] } : q))
    .slice(0, MAX_BUY_QUESTIONS);
}

/** «¿Para niño o niña? Niña» / «Talla: M» (sin «?:» cuando la pregunta ya termina en signo). */
export const detailLabel = (q: string) => (/[?:]$/.test(q.trim()) ? q.trim() : `${q.trim()}:`);

/** Respuestas de una línea del carrito → texto para mostrar, en el orden de las preguntas. */
export function lineDetails(p: Pick<Product, "buyQuestions">, answers: Record<string, string> | undefined): LineDetail[] {
  if (!answers) return [];
  return (p.buyQuestions ?? []).flatMap((q) => (answers[q.id]?.trim() ? [{ q: q.label, a: answers[q.id].trim() }] : []));
}

/** Falta responder alguna pregunta obligatoria (o la respuesta no es una de las opciones). Devuelve la primera. */
export function missingAnswer(p: Pick<Product, "buyQuestions">, answers: Record<string, string>): BuyQuestion | null {
  for (const q of p.buyQuestions ?? []) {
    const a = (answers[q.id] ?? "").trim();
    if (q.options.length && a && !q.options.includes(a)) return q;
    if (q.required && !a) return q;
  }
  return null;
}

export function saleModes(p: Pick<Product, "saleModes">): SaleMode[] {
  const m = (p.saleModes ?? []).filter((x) => SALE_MODES.includes(x));
  return m.length ? m : ["buy"];
}
export const canBuy = (p: Pick<Product, "saleModes">) => saleModes(p).includes("buy");
export const canQuote = (p: Pick<Product, "saleModes">) => saleModes(p).includes("quote");
/** Se reserva una cita (necesita una agenda elegida). */
export const canBook = (p: Pick<Product, "saleModes" | "bookAgenda">) => saleModes(p).includes("book") && !!p.bookAgenda;
/** Sin carrito (solo se cotiza o se reserva): sin stock y sin precio fijo (para Google es un servicio). */
export const quoteOnly = (p: Pick<Product, "saleModes">) => !canBuy(p);

/** «Desde S/ 300» o «A cotizar». */
export function quotePriceLabel(p: Pick<Product, "priceFrom">, currency: string): string {
  return p.priceFrom && p.priceFrom > 0 ? `Desde ${formatPrice(p.priceFrom, currency)}` : "A cotizar";
}

/** Lee lo guardado en products.extra (base) o en el JSON del catálogo: solo campos válidos. */
export function saleFieldsFrom(raw: Record<string, unknown> | null | undefined): Pick<Product, "saleModes" | "priceFrom" | "sections" | "quoteQuestions" | "bookAgenda" | "buyQuestions"> {
  const r = raw ?? {};
  const modes = Array.isArray(r.saleModes) ? (r.saleModes as unknown[]).filter((x): x is SaleMode => SALE_MODES.includes(x as SaleMode)) : [];
  const from = Number(r.priceFrom);
  const sections = Array.isArray(r.sections)
    ? (r.sections as unknown[])
        .map((x) => (x && typeof x === "object" ? (x as Record<string, unknown>) : {}))
        .map((x): ProductSection => ({ title: typeof x.title === "string" ? x.title.trim() : "", body: typeof x.body === "string" ? x.body.trim() : "" }))
        .filter((x) => x.title && x.body)
        .slice(0, MAX_SECTIONS)
    : [];
  const qs = Array.isArray(r.quoteQuestions) ? (r.quoteQuestions as unknown[]).filter((x): x is string => typeof x === "string" && !!x.trim()).map((x) => x.trim()).slice(0, MAX_QUOTE_QUESTIONS) : [];
  return {
    ...(modes.length && !(modes.length === 1 && modes[0] === "buy") ? { saleModes: modes } : {}),
    ...(Number.isFinite(from) && from > 0 ? { priceFrom: from } : {}),
    ...(sections.length ? { sections } : {}),
    ...(qs.length ? { quoteQuestions: qs } : {}),
    ...(modes.includes("book") && typeof r.bookAgenda === "string" && r.bookAgenda ? { bookAgenda: r.bookAgenda } : {}),
    ...(buyQuestionsFrom(r.buyQuestions).length ? { buyQuestions: buyQuestionsFrom(r.buyQuestions) } : {}),
  };
}

export function isSoldOut(p: Product): boolean {
  if (quoteOnly(p)) return false;
  if (p.status === "sold_out") return true;
  return tracksStock(p) && p.variants.every((v) => v.stock <= 0);
}

/** Unidades que se pueden vender de una opción (sin control de stock = sin tope práctico). */
export function unitsLeft(p: Product, v: Variant): number {
  return tracksStock(p) ? v.stock : UNTRACKED_STOCK;
}

/** Tope de unidades por línea que acepta la base al crear el pedido. */
export const MAX_LINE_QTY = 50;

/** Pedido mínimo del producto (unidades por opción): entero entre 1 y MAX_LINE_QTY. */
export function minQty(p: Pick<Product, "minQty">): number {
  const n = Math.floor(Number(p.minQty ?? 1));
  return Number.isFinite(n) ? Math.min(MAX_LINE_QTY, Math.max(1, n)) : 1;
}

export function minPrice(p: Product): number {
  // Los que solo se cotizan van al final al ordenar por precio y fuera de los rangos con tope.
  if (quoteOnly(p)) return p.priceFrom && p.priceFrom > 0 ? p.priceFrom : Number.POSITIVE_INFINITY;
  return Math.min(...p.variants.map((v) => v.price));
}

export function totalStock(p: Product): number {
  return p.variants.reduce((s, v) => s + Math.max(0, v.stock), 0);
}

export function lineName(catalog: Catalog, lineId: string): string {
  return catalog.lines.find((l) => l.id === lineId)?.name ?? lineId;
}

export function priceLabel(p: Product, currency: string, soldOutSuffix?: string): string {
  if (quoteOnly(p)) return quotePriceLabel(p, currency);
  if (isSoldOut(p)) return soldOutSuffix ? `Agotado · ${soldOutSuffix}` : "Agotado";
  const prices = p.variants.map((v) => v.price);
  const min = Math.min(...prices);
  const same = prices.every((x) => x === min);
  return `${same ? "" : "Desde "}${formatPrice(min, currency)}`;
}

/** Precio regular a mostrar tachado en la tarjeta: el de la opción más barata, si está en oferta. */
export function saleListPrice(p: Product): number | undefined {
  if (quoteOnly(p)) return undefined;
  if (!p.variants.length) return undefined;
  const cheapest = p.variants.reduce((a, v) => (v.price < a.price ? v : a));
  return cheapest.listPrice && cheapest.listPrice > cheapest.price ? cheapest.listPrice : undefined;
}

export const onSale = (p: Product) => p.variants.some((v) => v.listPrice !== undefined && v.listPrice > v.price);

export type BadgeInfo = { text: string; cls: string } | null;

/** Badge de la tarjeta: agotado y stock bajo se calculan; el resto viene del catálogo. */
export function productBadge(p: Product): BadgeInfo {
  if (quoteOnly(p)) return p.badge ? { text: p.badge, cls: /^nuevo/i.test(p.badge) ? "new" : "soft" } : null;
  if (isSoldOut(p)) return { text: "Agotado", cls: "sold" };
  const stock = totalStock(p);
  if (tracksStock(p) && stock <= LOW_STOCK) return { text: `Últimas ${stock}`, cls: "low" };
  if (onSale(p)) return { text: "Oferta", cls: "new" };
  if (!p.badge) return null;
  if (/^nuevo/i.test(p.badge)) return { text: p.badge, cls: "new" };
  if (/^últim/i.test(p.badge)) return { text: p.badge, cls: "low" };
  return { text: p.badge, cls: "soft" };
}

export function variantStockLabel(v: Variant, p?: Product): string {
  const n = p ? unitsLeft(p, v) : v.stock;
  if (n <= 0) return "Agotado";
  if (n <= LOW_STOCK) return `Últimas ${n}`;
  return "";
}

export function visibleProducts(c: Catalog): Product[] {
  return c.products.filter((p) => p.status !== "draft");
}
