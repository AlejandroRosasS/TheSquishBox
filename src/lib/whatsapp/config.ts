/**
 * Paquetes de avisos por WhatsApp (migración 0049). Mismo modelo que el Asesor IA, pero con avisos en vez de créditos.
 * Sin dependencias de servidor: lo usan Shopin, el admin de la marca (navegador) y el servidor.
 *
 * · WhatsApp NUNCA viene incluido en un plan: cualquier plan (Free incluido) lo compra aparte, siempre.
 * · 1 aviso = 1 mensaje de plantilla entregado a 1 número (si avisas a 2 personas, son 2 avisos).
 * · Meta cobra cada plantilla de «utilidad» entregada (tarifa de Perú en soles, editable en Shopin).
 * · Packs chico, mediano y grande; anual con pago mensual (más barato) o mes a mes; exceso por bloques con tope.
 * Todo editable en Shopin › WhatsApp (platform_settings 'wa_packs').
 */

import type { AiMode } from "@/lib/ai/config";

export type WaPackId = "s" | "m" | "l";
export const WA_PACK_IDS: WaPackId[] = ["s", "m", "l"];
export type WaMode = AiMode;
export const WA_MODE_LABEL: Record<WaMode, string> = { monthly: "Mes a mes", annual: "Anual con pago mensual" };

export type WaPack = { id: WaPackId; name: string; messages: number; monthly: number; annual: number };

export type WaConfig = {
  /** Interruptor general: apagado, ninguna marca puede contratar (las que ya tienen siguen). */
  enabled: boolean;
  packs: WaPack[];
  /** Exceso: bloque de avisos y su precio con IGV. */
  overageBlock: number;
  overagePrice: number;
  /** Tope de exceso que se propone a la marca (soles al mes). */
  defaultOverageCap: number;
  /** Salida anticipada del anual: cuotas que se cobran (o las que falten, si son menos). */
  exitMonths: number;
  /** Meses de compromiso del anual. */
  commitmentMonths: number;
  /** Lo que cobra Meta por cada plantilla de utilidad entregada en Perú (S/, sin IGV). */
  metaPrice: number;
  /** Contar el IGV de Meta como costo (peor caso, hasta que el contador confirme el crédito fiscal). */
  metaIgvIsCost: boolean;
  /** Margen mínimo que exige Shopin › WhatsApp al guardar (0 a 1). */
  minMargin: number;
};

export const DEFAULT_WA: WaConfig = {
  enabled: false,
  packs: [
    { id: "s", name: "Chico", messages: 50, monthly: 39.9, annual: 32.9 },
    { id: "m", name: "Mediano", messages: 150, monthly: 109.9, annual: 89.9 },
    { id: "l", name: "Grande", messages: 400, monthly: 279.9, annual: 229.9 },
  ],
  overageBlock: 25,
  overagePrice: 24.9,
  defaultOverageCap: 49.8,
  exitMonths: 2,
  commitmentMonths: 12,
  // Tarifa oficial de Meta para Perú (utilidad) desde el 1 de octubre de 2026.
  metaPrice: 0.0998,
  metaIgvIsCost: true,
  minMargin: 0.7,
};

const num = (v: unknown, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};

export function waConfigFrom(raw: unknown): WaConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const packsRaw = Array.isArray(r.packs) ? (r.packs as Record<string, unknown>[]) : [];
  const packs = DEFAULT_WA.packs.map((d) => {
    const p = packsRaw.find((x) => x?.id === d.id) ?? {};
    return {
      id: d.id,
      name: typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 30) : d.name,
      messages: Math.round(num(p.messages, d.messages, 1, 100000)),
      monthly: num(p.monthly, d.monthly, 3, 10000),
      annual: num(p.annual, d.annual, 3, 10000),
    };
  });
  return {
    enabled: r.enabled === true,
    packs,
    overageBlock: Math.round(num(r.overageBlock, DEFAULT_WA.overageBlock, 1, 10000)),
    overagePrice: num(r.overagePrice, DEFAULT_WA.overagePrice, 3, 10000),
    defaultOverageCap: num(r.defaultOverageCap, DEFAULT_WA.defaultOverageCap, 0, 10000),
    exitMonths: Math.round(num(r.exitMonths, DEFAULT_WA.exitMonths, 0, 12)),
    commitmentMonths: Math.round(num(r.commitmentMonths, DEFAULT_WA.commitmentMonths, 1, 36)),
    metaPrice: num(r.metaPrice, DEFAULT_WA.metaPrice, 0.001, 10),
    metaIgvIsCost: r.metaIgvIsCost !== false,
    minMargin: num(r.minMargin, DEFAULT_WA.minMargin, 0, 0.95),
  };
}

export const waPackOf = (c: WaConfig, id: string) => c.packs.find((p) => p.id === id) ?? null;
export const waPackPrice = (p: WaPack, mode: WaMode) => (mode === "annual" ? p.annual : p.monthly);

/** Costo real de un aviso entregado (S/): tarifa de Meta, con su IGV si se cuenta como costo. */
export const waUnitCost = (c: Pick<WaConfig, "metaPrice" | "metaIgvIsCost">) => c.metaPrice * (c.metaIgvIsCost ? 1.18 : 1);

/** Comisión de Culqi sobre el monto cobrado (3.44% + IGV ≈ 4.06%, redondeado hacia arriba). */
export const CULQI_RATE = 0.047;

/**
 * Margen (0 a 1) de un precio con IGV si la marca usa todos sus avisos: ingreso sin IGV, menos comisión de Culqi
 * (sobre el monto cobrado) y lo que cobra Meta por cada aviso.
 */
export function waWorstMargin(priceWithIgv: number, messages: number, c: Pick<WaConfig, "metaPrice" | "metaIgvIsCost">): number {
  const net = priceWithIgv / 1.18;
  if (net <= 0) return 0;
  const cost = messages * waUnitCost(c) + priceWithIgv * CULQI_RATE;
  return 1 - cost / net;
}

/** Revisa que todos los precios (packs en ambas modalidades y exceso) cumplan el margen mínimo. */
export function waMarginProblems(c: WaConfig): string[] {
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const out: string[] = [];
  for (const p of c.packs) {
    for (const mode of ["annual", "monthly"] as const) {
      const m = waWorstMargin(waPackPrice(p, mode), p.messages, c);
      if (m < c.minMargin - 1e-9) out.push(`Pack ${p.name} (${WA_MODE_LABEL[mode].toLowerCase()}): margen ${pct(m)}`);
    }
  }
  const o = waWorstMargin(c.overagePrice, c.overageBlock, c);
  if (o < c.minMargin - 1e-9) out.push(`Exceso: margen ${pct(o)}`);
  return out;
}

// ─────────── Estado del paquete de una marca ───────────

export type WaStatus = {
  active: boolean;
  paused: boolean;
  orderId: number | null;
  pack: WaPackId | null;
  mode: WaMode | null;
  price: number;
  /** Avisos al mes del pack. */
  messages: number;
  /** Avisos entregados en el mes en curso. */
  used: number;
  /** Avisos de exceso permitidos este mes (según el tope). */
  overageMessages: number;
  overageMode: "pause" | "continue";
  overageCap: number;
  periodStart: string | null;
  paidUntil: string | null;
  commitmentEnd: string | null;
  cancelAtEnd: boolean;
  included: boolean;
};

export const WA_EMPTY: WaStatus = {
  active: false,
  paused: false,
  orderId: null,
  pack: null,
  mode: null,
  price: 0,
  messages: 0,
  used: 0,
  overageMessages: 0,
  overageMode: "pause",
  overageCap: 0,
  periodStart: null,
  paidUntil: null,
  commitmentEnd: null,
  cancelAtEnd: false,
  included: false,
};

/** Avisos extra que permite el tope de exceso (bloques enteros). */
export function waOverageAllowance(c: Pick<WaConfig, "overageBlock" | "overagePrice">, mode: "pause" | "continue", cap: number): number {
  if (mode !== "continue" || cap <= 0) return 0;
  return Math.floor(cap / c.overagePrice + 1e-9) * c.overageBlock;
}

/** Bloques de exceso a cobrar por los avisos de más (redondeo hacia arriba). */
export function waOverageBlocks(c: Pick<WaConfig, "overageBlock">, messages: number, used: number): number {
  return used > messages ? Math.ceil((used - messages) / c.overageBlock) : 0;
}

export const waLeft = (s: Pick<WaStatus, "messages" | "used" | "overageMessages">) => Math.max(0, s.messages + s.overageMessages - s.used);

/** Prefijo de last_error de un aviso que no salió por falta de paquete o por avisos agotados. */
export const WA_BLOCK_ERROR = "Sin avisos de WhatsApp";
