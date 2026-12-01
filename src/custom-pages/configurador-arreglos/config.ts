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

export type ArrangementConfig = { bands: Band[]; items: ConfigItem[] };

/** Nombres genéricos: la marca pone los suyos. */
export const DEFAULT_CONFIG: ArrangementConfig = {
  bands: BAND_IDS.map((id, i) => ({ id, name: `Banda ${i + 1}`, min: null, max: null })),
  items: [],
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
  return { bands, items };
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
