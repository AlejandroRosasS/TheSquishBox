/**
 * Planes de la plataforma (Free, Pro, Deluxe). Fase 1: solo se mide el consumo, no se cobra nada.
 * Precios (soles, IGV incluido) y topes viven en platform_settings 'plans' (migración 0029);
 * aquí están los valores por defecto por si la base todavía no los tiene.
 */

export type PlanId = "free" | "pro" | "deluxe";
export const PLAN_IDS: PlanId[] = ["free", "pro", "deluxe"];

export const PLAN_LABEL: Record<PlanId, string> = { free: "Free", pro: "Pro", deluxe: "Deluxe" };

/** null = sin límite. */
export type PlanLimits = { price: number; storageMb: number | null; visits: number | null; orders: number | null; videoMb: number };

export const DEFAULT_PLANS: Record<PlanId, PlanLimits> = {
  free: { price: 0, storageMb: 50, visits: 3000, orders: 30, videoMb: 0 },
  pro: { price: 19.9, storageMb: 1024, visits: 30000, orders: 300, videoMb: 0 },
  deluxe: { price: 69.9, storageMb: 5120, visits: 100000, orders: null, videoMb: 5120 },
};

/** Reglas del paso de plan (platform_settings 'plan_rules', editables en Shopin › Planes). */
export type PlanRules = { overMonths: number; noticeDays: number; nearPct: number; copyEmail: string };
export const DEFAULT_RULES: PlanRules = { overMonths: 2, noticeDays: 30, nearPct: 80, copyEmail: "contacto@prep4sales.com" };

export function rulesFrom(raw: unknown): PlanRules {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const int = (v: unknown, d: number, min: number, max: number) => {
    const n = Math.round(num(v, d));
    return n < min || n > max ? d : n;
  };
  return {
    overMonths: int(r.overMonths, DEFAULT_RULES.overMonths, 1, 12),
    noticeDays: int(r.noticeDays, DEFAULT_RULES.noticeDays, 0, 90),
    nearPct: int(r.nearPct, DEFAULT_RULES.nearPct, 50, 99),
    copyEmail: typeof r.copyEmail === "string" ? r.copyEmail.trim() : DEFAULT_RULES.copyEmail,
  };
}

/** Plan al que se pasa cuando se supera el tope (Deluxe ya es el último). */
export const nextPlan = (p: PlanId): PlanId | null => (p === "free" ? "pro" : p === "pro" ? "deluxe" : null);

export type Usage = {
  plan: PlanId;
  /** Cambio de plan programado (fase 2) y su fecha AAAA-MM-DD. */
  planNext: PlanId | null;
  planNextAt: string | null;
  /** Meses cerrados seguidos sobre el tope. */
  overMonths: number;
  rules: PlanRules;
  /** Gratis por decisión de la plataforma (pilotos y marcas clave). */
  comped: boolean;
  storageMb: number;
  videoMb: number;
  visits: number;
  views: number;
  orders: number;
  prevVisits: number;
  prevOrders: number;
  /** Primer día con visitas contadas (null = todavía ninguna). */
  countingSince: string | null;
  plans: Record<PlanId, PlanLimits>;
};

const isPlan = (v: unknown): v is PlanId => v === "free" || v === "pro" || v === "deluxe";
const num = (v: unknown, fallback = 0) => (v == null || v === "" || Number.isNaN(Number(v)) ? fallback : Number(v));
const limit = (v: unknown, fallback: number | null) => (v === null ? null : v === undefined ? fallback : num(v, fallback ?? 0));

export function plansFrom(raw: unknown): Record<PlanId, PlanLimits> {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, Record<string, unknown> | undefined>;
  return Object.fromEntries(
    PLAN_IDS.map((id) => {
      const d = DEFAULT_PLANS[id];
      const o = r[id] ?? {};
      return [id, { price: num(o.price, d.price), storageMb: limit(o.storageMb, d.storageMb), visits: limit(o.visits, d.visits), orders: limit(o.orders, d.orders), videoMb: num(o.videoMb, d.videoMb) }];
    }),
  ) as Record<PlanId, PlanLimits>;
}

/** Respuesta de la función tenant_usage(slug). null = sin migración o sin permiso. */
export function usageFromRpc(data: unknown): Usage | null {
  const r = data as Record<string, unknown> | null;
  if (!r || typeof r !== "object") return null;
  return {
    plan: isPlan(r.plan) ? r.plan : "free",
    planNext: isPlan(r.plan_next) ? r.plan_next : null,
    planNextAt: typeof r.plan_next_at === "string" ? r.plan_next_at : null,
    overMonths: num(r.over_months),
    rules: rulesFrom(r.rules),
    comped: Boolean(r.comped),
    storageMb: num(r.storage_mb),
    videoMb: num(r.video_mb),
    visits: num(r.visits),
    views: num(r.views),
    orders: num(r.orders),
    prevVisits: num(r.prev_visits),
    prevOrders: num(r.prev_orders),
    countingSince: typeof r.counting_since === "string" ? r.counting_since : null,
    plans: plansFrom(r.limits),
  };
}

export type Meter = { key: "storage" | "visits" | "orders" | "video"; label: string; used: number; max: number | null; pct: number; text: string; left: string | null; level: "ok" | "near" | "over" };

const fmtMb = (n: number) => (n >= 1000 ? `${(n / 1024).toLocaleString("es-PE", { maximumFractionDigits: 1 })} GB` : `${Math.round(n * 10) / 10} MB`);
const fmtN = (n: number) => Math.round(n).toLocaleString("es-PE");

function meter(key: Meter["key"], label: string, used: number, max: number | null, fmt: (n: number) => string, unit: string): Meter {
  if (max == null) return { key, label, used, max, pct: 0, text: `${fmt(used)}${unit} · sin límite`, left: null, level: "ok" };
  const pct = max > 0 ? Math.min(100, Math.round((used / max) * 100)) : 100;
  const level = used > max ? "over" : pct >= 80 ? "near" : "ok";
  const rest = Math.max(0, max - used);
  return {
    key,
    label,
    used,
    max,
    pct,
    text: `${fmt(used)} de ${fmt(max)}${unit}`,
    left: used > max ? `Pasaste el tope por ${fmt(used - max)}${unit}` : `Te quedan ${fmt(rest)}${unit}`,
    level,
  };
}

/** Barras de consumo contra los topes del plan actual. */
export function meters(u: Usage): Meter[] {
  const l = u.plans[u.plan];
  const list = [
    meter("storage", "Espacio de fotos", u.storageMb, l.storageMb, fmtMb, ""),
    meter("visits", "Visitas este mes", u.visits, l.visits, fmtN, ""),
    meter("orders", "Pedidos web este mes", u.orders, l.orders, fmtN, ""),
  ];
  if (l.videoMb > 0 || u.videoMb > 0) list.push(meter("video", "Espacio de videos", u.videoMb, l.videoMb || 0, fmtMb, ""));
  return list;
}

/** ¿Pasó el tope de visitas o de pedidos de su plan? (el espacio no cuenta para pasar de plan). */
export function overLimit(visits: number, orders: number, l: PlanLimits): boolean {
  return (l.visits != null && visits > l.visits) || (l.orders != null && orders > l.orders);
}

/** Mayor porcentaje usado entre visitas, pedidos y espacio (para «estás cerca»). */
export function topPct(u: Pick<Usage, "visits" | "orders" | "storageMb">, l: PlanLimits): number {
  const pct = (used: number, max: number | null) => (max ? (used / max) * 100 : 0);
  return Math.max(pct(u.visits, l.visits), pct(u.orders, l.orders), pct(u.storageMb, l.storageMb));
}

export const soles = (n: number) => `S/ ${n.toFixed(2)}`;
