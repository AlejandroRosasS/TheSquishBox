/**
 * Planes de la plataforma (Free, Pro, Deluxe). Fase 1: solo se mide el consumo, no se cobra nada.
 * Precios (soles, IGV incluido) y topes viven en platform_settings 'plans' (migración 0029);
 * aquí están los valores por defecto por si la base todavía no los tiene.
 */

export type PlanId = "free" | "pro" | "deluxe";
export const PLAN_IDS: PlanId[] = ["free", "pro", "deluxe"];

export const PLAN_LABEL: Record<PlanId, string> = { free: "Free", pro: "Pro", deluxe: "Deluxe" };

/** null = sin límite. */
export type PlanLimits = { price: number; storageMb: number | null; visits: number | null; orders: number | null; emails: number | null; telegram: number | null; videoMb: number; locales: number | null; agendas: number | null; appointments: number | null };

export const DEFAULT_PLANS: Record<PlanId, PlanLimits> = {
  free: { price: 0, storageMb: 50, visits: 3000, orders: 30, emails: 100, telegram: 300, videoMb: 0, locales: 2, agendas: 2, appointments: 10 },
  pro: { price: 19.9, storageMb: 500, visits: 20000, orders: 300, emails: 300, telegram: 3000, videoMb: 0, locales: 6, agendas: 6, appointments: null },
  deluxe: { price: 69.9, storageMb: 5120, visits: 50000, orders: null, emails: 2000, telegram: null, videoMb: 5120, locales: null, agendas: null, appointments: null },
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

/**
 * Precio por exceso de los planes pagados (platform_settings 'overage', migración 0055). Pro y Deluxe no se
 * cortan al pasar lo incluido: el exceso de cada mes cerrado se suma a la próxima renovación. Free no tiene.
 * Precios en soles con IGV.
 */
export type OverageConfig = { enabled: boolean; visitsPer1000: number; emailsPer1000: number; videoPerGb: number; videoIncludedGb: number };
export const DEFAULT_OVERAGE: OverageConfig = { enabled: true, visitsPer1000: 1.5, emailsPer1000: 6, videoPerGb: 1.5, videoIncludedGb: 10 };

export function overageFrom(raw: unknown): OverageConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const price = (v: unknown, d: number) => {
    const n = num(v, d);
    return n >= 0 && n <= 1000 ? n : d;
  };
  return {
    enabled: r.enabled === undefined ? DEFAULT_OVERAGE.enabled : r.enabled === true,
    visitsPer1000: price(r.visitsPer1000, DEFAULT_OVERAGE.visitsPer1000),
    emailsPer1000: price(r.emailsPer1000, DEFAULT_OVERAGE.emailsPer1000),
    videoPerGb: price(r.videoPerGb, DEFAULT_OVERAGE.videoPerGb),
    videoIncludedGb: price(r.videoIncludedGb, DEFAULT_OVERAGE.videoIncludedGb),
  };
}

/** ¿Este plan paga exceso en vez de cortarse? */
export const hasOverage = (plan: PlanId, cfg: OverageConfig) => cfg.enabled && plan !== "free";

export type Overage = { visitsOver: number; emailsOver: number; videoGbOver: number; fee: number };

/** Exceso de un mes: lo que pasó de lo incluido y cuánto se cobra (redondeado al céntimo). */
export function overageOf(plan: PlanId, l: PlanLimits, used: { visits: number; emails: number; videoGb: number }, cfg: OverageConfig): Overage {
  if (!hasOverage(plan, cfg)) return { visitsOver: 0, emailsOver: 0, videoGbOver: 0, fee: 0 };
  const over = (u: number, max: number | null) => (max == null ? 0 : Math.max(0, Math.round(u) - max));
  const visitsOver = over(used.visits, l.visits);
  const emailsOver = over(used.emails, l.emails);
  const videoGbOver = l.videoMb > 0 ? Math.max(0, Math.round((used.videoGb - cfg.videoIncludedGb) * 100) / 100) : 0;
  const cents = Math.round((visitsOver / 1000) * cfg.visitsPer1000 * 100) + Math.round((emailsOver / 1000) * cfg.emailsPer1000 * 100) + Math.round(videoGbOver * cfg.videoPerGb * 100);
  return { visitsOver, emailsOver, videoGbOver, fee: cents / 100 };
}

/** Frase para el cliente con los precios de exceso de su plan (null si no tiene). */
export function overageText(plan: PlanId, l: PlanLimits, cfg: OverageConfig): string | null {
  if (!hasOverage(plan, cfg)) return null;
  const parts = [`${soles(cfg.visitsPer1000)} por cada 1.000 visitas extra`];
  if (l.emails != null) parts.push(`${soles(cfg.emailsPer1000)} por cada 1.000 avisos por correo extra`);
  if (l.videoMb > 0) parts.push(`${soles(cfg.videoPerGb)} por cada GB de video visto sobre los ${cfg.videoIncludedGb} GB incluidos al mes`);
  const list = parts.length > 1 ? `${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}` : parts[0];
  return `Si en un mes pasas lo que incluye tu plan, tu tienda sigue funcionando igual y el exceso se suma a tu siguiente cobro: ${list} (IGV incluido).`;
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
  /** Avisos de pedidos enviados este mes (y el anterior) por correo y por Telegram. */
  emails: number;
  telegram: number;
  prevVisits: number;
  prevOrders: number;
  prevEmails: number;
  prevTelegram: number;
  /** Primer día con visitas contadas (null = todavía ninguna). */
  countingSince: string | null;
  plans: Record<PlanId, PlanLimits>;
  /** Precios de exceso de los planes pagados (migración 0055). */
  overage: OverageConfig;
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
      return [id, { price: num(o.price, d.price), storageMb: limit(o.storageMb, d.storageMb), visits: limit(o.visits, d.visits), orders: limit(o.orders, d.orders), emails: limit(o.emails, d.emails), telegram: limit(o.telegram, d.telegram), videoMb: num(o.videoMb, d.videoMb), locales: limit(o.locales, d.locales), agendas: limit(o.agendas, d.agendas), appointments: limit(o.appointments, d.appointments) }];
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
    emails: num(r.emails),
    telegram: num(r.telegram),
    prevVisits: num(r.prev_visits),
    prevOrders: num(r.prev_orders),
    prevEmails: num(r.prev_emails),
    prevTelegram: num(r.prev_telegram),
    countingSince: typeof r.counting_since === "string" ? r.counting_since : null,
    plans: plansFrom(r.limits),
    overage: overageFrom(r.overage),
  };
}

export type Meter = { key: "storage" | "visits" | "orders" | "emails" | "telegram" | "video"; label: string; used: number; max: number | null; pct: number; text: string; left: string | null; level: "ok" | "near" | "over" };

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
    meter("emails", "Avisos por correo este mes", u.emails, l.emails, fmtN, ""),
    meter("telegram", "Avisos por Telegram este mes", u.telegram, l.telegram, fmtN, ""),
  ];
  if (l.videoMb > 0 || u.videoMb > 0) list.push(meter("video", "Espacio de videos", u.videoMb, l.videoMb || 0, fmtMb, ""));
  return list;
}

export type MonthCounts = { visits: number; orders: number; emails: number; telegram: number };

/**
 * ¿Pasó algún tope mensual de su plan (visitas, pedidos, avisos por correo o Telegram)?
 * El espacio no cuenta para pasar de plan. Los avisos cortados por tope también cuentan aquí.
 */
export function overLimit(c: MonthCounts, l: PlanLimits): boolean {
  const over = (used: number, max: number | null) => max != null && used > max;
  return over(c.visits, l.visits) || over(c.orders, l.orders) || over(c.emails, l.emails) || over(c.telegram, l.telegram);
}

export const thisMonth = (u: Usage): MonthCounts => ({ visits: u.visits, orders: u.orders, emails: u.emails, telegram: u.telegram });
export const lastMonth = (u: Usage): MonthCounts => ({ visits: u.prevVisits, orders: u.prevOrders, emails: u.prevEmails, telegram: u.prevTelegram });

/** Mayor porcentaje usado entre los topes mensuales y el espacio (para «estás cerca»). */
export function topPct(u: MonthCounts & { storageMb: number }, l: PlanLimits): number {
  const pct = (used: number, max: number | null) => (max ? (used / max) * 100 : 0);
  return Math.max(pct(u.visits, l.visits), pct(u.orders, l.orders), pct(u.emails, l.emails), pct(u.telegram, l.telegram), pct(u.storageMb, l.storageMb));
}

/** Tope mensual de avisos (correo y Telegram) de una marca: usados este mes y máximo de su plan (null = sin límite). */
export type QuotaChannel = "email" | "telegram";
export type Quota = { plan: PlanId; used: Record<QuotaChannel, number>; max: Record<QuotaChannel, number | null>; /** Pro y Deluxe con exceso: los correos no se cortan (se cobran). */ overage?: boolean };

/** ¿Este aviso ya no entra en el tope? (WhatsApp no tiene tope.) */
export const isCut = (q: Quota, ch: string) => (ch === "email" || ch === "telegram") && !(ch === "email" && q.overage) && q.max[ch] != null && q.used[ch] >= (q.max[ch] as number);

/** Inicio del mes en curso, hora de Lima (UTC-5, sin horario de verano). */
export function monthStartIso(now = Date.now()): string {
  return `${new Date(now - 5 * 3600_000).toISOString().slice(0, 7)}-01T05:00:00.000Z`;
}

export const soles = (n: number) => `S/ ${n.toFixed(2)}`;
