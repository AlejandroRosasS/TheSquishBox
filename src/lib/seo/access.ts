/**
 * Inteligencia SEO · qué ve cada plan (platform_settings 'seo_rules', migración 0038, editable en Shopin › Planes).
 * Sin dependencias de servidor: lo usan el admin de la marca, Shopin y el informe por Telegram.
 */
import type { PlanId } from "@/lib/plans";

/** null = sin límite. */
export type SeoPlanRules = {
  /** Períodos que puede elegir (días). */
  periods: number[];
  /** Consultas y páginas visibles; el resto va con candado. */
  queries: number | null;
  pages: number | null;
  /** Palabras clave activas (la base no deja pasar de aquí). */
  keywords: number | null;
  /** Oportunidades completas; del resto solo se ve el título. */
  opportunities: number | null;
  /** Problemas del puntaje SEO con detalle y «Ir a editar». */
  checks: number | null;
  /** Gráfico diario, CTR y posición en el resumen. */
  chart: boolean;
  report: "weekly" | "monthly" | "none";
  alerts: boolean;
  /** Historial de cambios, antes y después, y «¿Google ya vio mi cambio?» (fase 3). */
  history: boolean;
  /** Ventas desde Google en soles (GA4, fase 4). */
  sales: boolean;
  /** Velocidad en celular de todas las páginas medidas (sin esto, solo el puntaje del inicio). */
  speed: boolean;
  /** Enlaces hacia la tienda: nada, referencia de Bing o DataForSEO completo (activable por marca). */
  links: "none" | "bing" | "full";
};

export type SeoRules = Record<PlanId, SeoPlanRules> & {
  /** Impresiones mínimas de una búsqueda para tomarla en cuenta (con menos es ruido). */
  minImpressions: number;
  page2From: number;
  page2To: number;
  /** Hasta qué posición se espera que una búsqueda reciba clics. */
  lowCtrMaxPos: number;
  /** Caída (%) de impresiones o clics que se avisa, si el período anterior tuvo al menos dropMinImpressions. */
  dropPct: number;
  dropMinImpressions: number;
  /** Impresiones en 28 días que activan la prueba de Pro (0 = apagada) y cuántos días dura. */
  trialImpressions: number;
  trialDays: number;
  /** Hora de Lima desde la que salen los informes. */
  reportHour: number;
};

export const DEFAULT_SEO_RULES: SeoRules = {
  free: { periods: [28], queries: 3, pages: 3, keywords: 3, opportunities: 0, checks: 3, chart: false, report: "monthly", alerts: false, history: false, sales: false, speed: false, links: "none" },
  pro: { periods: [7, 28, 90, 365], queries: null, pages: null, keywords: 50, opportunities: null, checks: null, chart: true, report: "weekly", alerts: true, history: false, sales: false, speed: true, links: "bing" },
  deluxe: { periods: [7, 28, 90, 365], queries: null, pages: null, keywords: null, opportunities: null, checks: null, chart: true, report: "weekly", alerts: true, history: true, sales: true, speed: true, links: "full" },
  minImpressions: 20,
  page2From: 11,
  page2To: 20,
  lowCtrMaxPos: 5,
  dropPct: 30,
  dropMinImpressions: 100,
  trialImpressions: 500,
  trialDays: 14,
  reportHour: 8,
};

const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const num = (v: unknown, d: number, min = 0, max = 1e9) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};
/** Límite: null = sin límite; número inválido = el valor por defecto. */
const cap = (v: unknown, d: number | null) => (v === null ? null : v === undefined ? d : num(v, d ?? 0, 0, 100000));

function planRules(raw: unknown, d: SeoPlanRules): SeoPlanRules {
  const r = isObj(raw) ? raw : {};
  const periods = Array.isArray(r.periods) ? r.periods.map(Number).filter((n) => [7, 28, 90, 365].includes(n)) : d.periods;
  return {
    periods: periods.length ? [...new Set(periods)].sort((a, b) => a - b) : d.periods,
    queries: cap(r.queries, d.queries),
    pages: cap(r.pages, d.pages),
    keywords: cap(r.keywords, d.keywords),
    opportunities: cap(r.opportunities, d.opportunities),
    checks: cap(r.checks, d.checks),
    chart: typeof r.chart === "boolean" ? r.chart : d.chart,
    report: r.report === "weekly" || r.report === "monthly" || r.report === "none" ? r.report : d.report,
    alerts: typeof r.alerts === "boolean" ? r.alerts : d.alerts,
    history: typeof r.history === "boolean" ? r.history : d.history,
    sales: typeof r.sales === "boolean" ? r.sales : d.sales,
    speed: typeof r.speed === "boolean" ? r.speed : d.speed,
    links: r.links === "none" || r.links === "bing" || r.links === "full" ? r.links : d.links,
  };
}

export function seoRulesFrom(raw: unknown): SeoRules {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_SEO_RULES;
  return {
    free: planRules(r.free, d.free),
    pro: planRules(r.pro, d.pro),
    deluxe: planRules(r.deluxe, d.deluxe),
    minImpressions: num(r.minImpressions, d.minImpressions, 1, 100000),
    page2From: num(r.page2From, d.page2From, 2, 100),
    page2To: num(r.page2To, d.page2To, 2, 100),
    lowCtrMaxPos: num(r.lowCtrMaxPos, d.lowCtrMaxPos, 1, 20),
    dropPct: num(r.dropPct, d.dropPct, 5, 95),
    dropMinImpressions: num(r.dropMinImpressions, d.dropMinImpressions, 1, 1000000),
    trialImpressions: num(r.trialImpressions, d.trialImpressions, 0, 10000000),
    trialDays: num(r.trialDays, d.trialDays, 1, 90),
    reportHour: num(r.reportHour, d.reportHour, 0, 23),
  };
}

export type SeoAccess = {
  plan: PlanId;
  comped: boolean;
  /** Plan con el que se ve Inteligencia SEO (prueba y «Ver como Free» incluidos). */
  effective: PlanId;
  trialUntil: string | null;
  previewFree: boolean;
  /** «Ver como» puesto en Shopin (null = según su plan). */
  preview: PlanId | null;
  /** ¿La marca tiene Google Analytics 4 conectado en Shopin? (fase 4) */
  ga: boolean;
  rules: SeoRules;
  /** Reglas del plan efectivo. */
  can: SeoPlanRules;
};

const isPlan = (v: unknown): v is PlanId => v === "free" || v === "pro" || v === "deluxe";

/** Respuesta de seo_access(slug). Sin migración 0038 se ve todo (como hasta ahora). */
export function accessFrom(raw: unknown): SeoAccess {
  const r = isObj(raw) ? raw : {};
  const rules = seoRulesFrom(r.rules);
  const plan = isPlan(r.plan) ? r.plan : "pro";
  const effective = isPlan(r.effective) ? r.effective : plan;
  return {
    plan,
    comped: Boolean(r.comped),
    effective,
    trialUntil: typeof r.trial_until === "string" ? r.trial_until : null,
    previewFree: Boolean(r.preview_free),
    preview: isPlan(r.preview) ? r.preview : null,
    ga: r.ga === undefined ? true : Boolean(r.ga),
    rules,
    can: rules[effective],
  };
}

/** Acceso completo (Shopin ve todo, y sin migración tampoco se recorta nada). */
export const FULL_ACCESS: SeoAccess = accessFrom({ plan: "deluxe", effective: "deluxe" });

/** Cuántos se muestran de una lista según un límite (null = todos). */
export const shown = (total: number, lim: number | null) => (lim == null ? total : Math.min(total, lim));

/** ¿La marca está en la prueba de Pro? */
export const inTrial = (a: SeoAccess, today: string) => a.plan === "free" && !a.previewFree && !a.preview && Boolean(a.trialUntil && a.trialUntil >= today);
