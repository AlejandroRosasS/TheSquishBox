/**
 * Configurador de arreglos (a medida para Bloom): bandas de precio, insumos que ve el cliente y cálculo del precio.
 * Es configuración PRIVADA del equipo (tiene costos): vive en site_docs kind 'settings' (published, solo el equipo)
 * bajo `customPages["configurador-arreglos"]`. Lo que verá el cliente (sin costos) se publicará aparte.
 */
import { realMargin, roundPrice, suggestedPrice, type PricingRules } from "@/lib/pricing";
import type { Supply } from "@/lib/inventory";

export const MODULE_KEY = "configurador-arreglos";

export type BandId = "b1" | "b2" | "b3";
export const BAND_IDS: BandId[] = ["b1", "b2", "b3"];
export type Band = { id: BandId; name: string; min: number | null; max: number | null };

export type ItemKind = "flor" | "florero" | "extra";
export const KIND_LABEL: Record<ItemKind, string> = { flor: "Flor", florero: "Florero", extra: "Extra" };

/** Un insumo del inventario que aparece en el configurador. */
export type ConfigItem = {
  supplyId: string;
  kind: ItemKind;
  /** Color para ordenar y filtrar (hex). Vacío = sin color (floreros, extras). */
  color: string;
  colorName: string;
  /** Precio de venta por unidad de uso. null = el sugerido por las reglas de precio del cotizador. */
  price: number | null;
  /** Bandas en las que el cliente lo puede elegir. */
  bands: BandId[];
};

/** Paleta preferida: nombre + colores (de los insumos). El cliente la elige y ve solo flores de esos colores. */
export type Palette = { id: string; name: string; colors: string[] };

export type ArrangementConfig = { bands: Band[]; items: ConfigItem[]; palettes: Palette[] };

/** Nombres genéricos: la marca pone los suyos. */
export const DEFAULT_CONFIG: ArrangementConfig = {
  bands: BAND_IDS.map((id, i) => ({ id, name: `Banda ${i + 1}`, min: null, max: null })),
  items: [],
  palettes: [],
};

const num = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null);
const isBand = (v: unknown): v is BandId => typeof v === "string" && (BAND_IDS as string[]).includes(v);

export function normalizeConfig(v: unknown): ArrangementConfig {
  const o = (v && typeof v === "object" ? v : {}) as Partial<ArrangementConfig>;
  const bands = BAND_IDS.map((id, i) => {
    const b = (Array.isArray(o.bands) ? o.bands : []).find((x) => x && (x as Band).id === id) as Partial<Band> | undefined;
    return { id, name: typeof b?.name === "string" && b.name.trim() ? b.name : DEFAULT_CONFIG.bands[i].name, min: num(b?.min), max: num(b?.max) };
  });
  const items = (Array.isArray(o.items) ? o.items : []).flatMap((x): ConfigItem[] => {
    const it = (x ?? {}) as Partial<ConfigItem>;
    if (typeof it.supplyId !== "string" || !it.supplyId) return [];
    return [{
      supplyId: it.supplyId,
      kind: it.kind && it.kind in KIND_LABEL ? it.kind : "flor",
      color: typeof it.color === "string" ? it.color : "",
      colorName: typeof it.colorName === "string" ? it.colorName : "",
      price: num(it.price),
      bands: Array.isArray(it.bands) ? it.bands.filter(isBand) : [],
    }];
  });
  const palettes = (Array.isArray(o.palettes) ? o.palettes : []).flatMap((x): Palette[] => {
    const pl = (x ?? {}) as Partial<Palette>;
    if (typeof pl.id !== "string" || !pl.id) return [];
    return [{ id: pl.id, name: typeof pl.name === "string" ? pl.name : "", colors: Array.isArray(pl.colors) ? pl.colors.filter((c): c is string => typeof c === "string" && /^#[0-9a-f]{6}$/i.test(c)).map((c) => c.toUpperCase()) : [] }];
  });
  return { bands, items, palettes };
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Costo por unidad de uso con su merma esperada. */
export function unitCost(supply: Supply | undefined, avgCost: number): number {
  return r2(avgCost * (1 + (supply?.wastePct ?? 0) / 100));
}

/** Precio por unidad: el manual o el sugerido (sin redondear: se redondea el total del arreglo). */
export function unitPrice(item: ConfigItem, cost: number, rules: PricingRules): number {
  return item.price ?? suggestedPrice(cost, { ...rules, rounding: "none" }).withIgv;
}

export type SimLine = { supplyId: string; qty: number };
export type SimResult = {
  rows: { supplyId: string; name: string; qty: number; cost: number; price: number }[];
  cost: number;
  /** Suma de precios antes de redondear. */
  subtotal: number;
  price: number;
  margin: number | null;
  /** Insumos sin costo todavía (sin compras): el margen no es real. */
  missingCost: string[];
  band: Band | undefined;
  /** below / above: el precio se sale del rango de la banda. */
  fit: "ok" | "below" | "above" | "no-range";
};

export function simulate(
  lines: SimLine[],
  bandId: BandId,
  cfg: ArrangementConfig,
  supplies: Map<string, Supply>,
  avgCost: (id: string) => number,
  rules: PricingRules,
): SimResult {
  const rows: SimResult["rows"] = [];
  const missingCost: string[] = [];
  for (const l of lines) {
    const item = cfg.items.find((i) => i.supplyId === l.supplyId);
    const s = supplies.get(l.supplyId);
    if (!item || !s || !(l.qty > 0)) continue;
    const c = unitCost(s, avgCost(s.id));
    if (!c) missingCost.push(s.name);
    rows.push({ supplyId: s.id, name: s.name, qty: l.qty, cost: r2(c * l.qty), price: r2(unitPrice(item, c, rules) * l.qty) });
  }
  const cost = r2(rows.reduce((n, r) => n + r.cost, 0));
  const subtotal = r2(rows.reduce((n, r) => n + r.price, 0));
  const price = roundPrice(subtotal, rules.rounding);
  const band = cfg.bands.find((b) => b.id === bandId);
  const fit: SimResult["fit"] =
    !band || (band.min === null && band.max === null) ? "no-range"
    : band.min !== null && price < band.min ? "below"
    : band.max !== null && price > band.max ? "above"
    : "ok";
  return { rows, cost, subtotal, price, margin: cost ? realMargin(price, cost, rules) : null, missingCost, band, fit };
}

/** «S/ 120 – S/ 180», «desde S/ 120», «hasta S/ 180» o «sin rango». */
export function bandRange(b: Band, money: (n: number) => string): string {
  if (b.min !== null && b.max !== null) return `${money(b.min)} – ${money(b.max)}`;
  if (b.min !== null) return `desde ${money(b.min)}`;
  if (b.max !== null) return `hasta ${money(b.max)}`;
  return "sin rango";
}

// ─────────── Lo que ve el cliente (sin costos) ───────────

/** Versión pública del configurador: va en el documento publicado de la marca (tenant.customPages[...].data). */
export type PublicItem = { id: string; name: string; kind: ItemKind; color: string; colorName: string; unit: string; price: number; photo: string; bands: BandId[] };
export type ArrangementPublic = {
  bands: Band[];
  items: PublicItem[];
  palettes: Palette[];
  rounding: PricingRules["rounding"];
  /** Fecha en que se calcularon los precios (ISO). */
  pricedAt: string;
};

/** Arma la versión pública: precios de venta ya calculados, sin costos ni márgenes. */
export function toPublic(cfg: ArrangementConfig, supplies: Map<string, Supply>, avgCost: (id: string) => number, rules: PricingRules, now = new Date()): ArrangementPublic {
  const items: PublicItem[] = cfg.items.flatMap((it) => {
    const s = supplies.get(it.supplyId);
    if (!s || s.archived || !it.bands.length) return [];
    const price = Math.round(unitPrice(it, unitCost(s, avgCost(s.id)), rules) * 100) / 100;
    return [{ id: s.id, name: s.name, kind: it.kind, color: it.color, colorName: it.colorName.trim(), unit: s.unit, price, photo: s.photos[0] ?? "", bands: it.bands }];
  });
  const used = new Set(items.map((i) => i.color.toUpperCase()).filter(Boolean));
  const palettes = cfg.palettes
    .map((p) => ({ ...p, name: p.name.trim(), colors: p.colors.filter((c) => used.has(c)) }))
    .filter((p) => p.name && p.colors.length);
  return { bands: cfg.bands, items, palettes, rounding: rules.rounding, pricedAt: now.toISOString() };
}

export function normalizePublic(v: unknown): ArrangementPublic | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Partial<ArrangementPublic>;
  if (!Array.isArray(o.items) || !Array.isArray(o.bands)) return null;
  const cfg = normalizeConfig({ bands: o.bands, items: [], palettes: o.palettes });
  const items = o.items.flatMap((x): PublicItem[] => {
    const i = (x ?? {}) as Partial<PublicItem>;
    if (typeof i.id !== "string" || typeof i.name !== "string" || typeof i.price !== "number") return [];
    return [{ id: i.id, name: i.name, kind: i.kind && i.kind in KIND_LABEL ? i.kind : "flor", color: typeof i.color === "string" ? i.color : "", colorName: typeof i.colorName === "string" ? i.colorName : "", unit: typeof i.unit === "string" ? i.unit : "", price: Math.max(0, i.price), photo: typeof i.photo === "string" ? i.photo : "", bands: Array.isArray(i.bands) ? i.bands.filter(isBand) : [] }];
  });
  const rounding = o.rounding && ["none", "sol", "9", "10"].includes(o.rounding) ? o.rounding : "sol";
  return { bands: cfg.bands, items, palettes: cfg.palettes, rounding, pricedAt: typeof o.pricedAt === "string" ? o.pricedAt : "" };
}

export type Choice = { id: string; qty: number };

/** Precio estimado del arreglo para el cliente (con los precios publicados). Solo cuenta insumos de la banda. */
export function estimate(data: ArrangementPublic, bandId: BandId, picks: Choice[]): { lines: { item: PublicItem; qty: number; amount: number }[]; total: number } {
  const lines = picks.flatMap((p) => {
    const item = data.items.find((i) => i.id === p.id && i.bands.includes(bandId));
    const qty = Math.floor(p.qty);
    return item && qty > 0 && qty <= 999 ? [{ item, qty, amount: Math.round(item.price * qty * 100) / 100 }] : [];
  });
  const sum = lines.reduce((n, l) => n + l.amount, 0);
  return { lines, total: roundPrice(sum, data.rounding) };
}

/** Tono del color (0-360) para ordenar por colores; grises y blancos van después y lo sin color al final. */
export function hue(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 999;
  const n = parseInt(m[1], 16);
  const r = (n >> 16) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  if (d < 0.08) return 400 + max * 100;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}
