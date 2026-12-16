/**
 * Servicios adicionales de Shopin (Google anual, diseño, fotos, Plan de autoridad…): tipos y textos.
 * Lo usan el navegador y el servidor: no importa nada del servidor. Migración 0038.
 */
import { PLAN_IDS, PLAN_LABEL, soles, type PlanId } from "./plans";

export type ServiceBilling = "once" | "monthly" | "yearly";
export const SERVICE_BILLINGS: ServiceBilling[] = ["once", "monthly", "yearly"];
export const BILLING_LABEL: Record<ServiceBilling, string> = { once: "Pago único", monthly: "Mensual", yearly: "Anual" };
const PER: Record<ServiceBilling, string> = { once: "", monthly: " al mes", yearly: " al año" };

export type OrderStatus = "requested" | "active" | "done" | "paused" | "cancelled" | "rejected";
export const STATUS_LABEL: Record<OrderStatus, string> = {
  requested: "Solicitado",
  active: "En curso",
  done: "Entregado",
  paused: "En pausa",
  cancelled: "Cancelado",
  rejected: "No aceptado",
};
/** Clase de la pastilla de estado (de admin.css: la usan Shopin y el admin de la marca). */
export const STATUS_CLASS: Record<OrderStatus, string> = {
  requested: "pend",
  active: "listo",
  done: "entregado",
  paused: "prep",
  cancelled: "cancelado",
  rejected: "cancelado",
};
export const OPEN_STATUSES: OrderStatus[] = ["requested", "active", "paused"];

export type PayMethod = "card" | "manual" | "included";
export const PAY_LABEL: Record<PayMethod, string> = { card: "Tarjeta", manual: "Pago manual (Yape o transferencia)", included: "Incluido en su plan" };

/** Reglas de Shopin › Oportunidades que pueden sugerir un servicio (las de tipo «venta»). */
export const OPPORTUNITY_RULES = [
  { key: "photos", label: "Mejorar fotos y fichas de producto" },
  { key: "home", label: "Ordenar la portada y el catálogo" },
  { key: "carts", label: "Recuperar carritos abandonados por WhatsApp" },
  { key: "seo", label: "SEO y perfil de Google Business" },
  { key: "whatsapp", label: "Respuestas rápidas y catálogo en WhatsApp Business" },
  { key: "ads", label: "Campañas pagadas (Meta o Google Ads)" },
  { key: "culqi", label: "Activar pago con tarjeta (Culqi)" },
] as const;
export type OpportunityKey = (typeof OPPORTUNITY_RULES)[number]["key"];

/** Un servicio del catálogo, como lo edita Shopin › Servicios. */
export type Service = {
  id: string;
  name: string;
  summary: string;
  details: string;
  price: number | null;
  priceFrom: boolean;
  billing: ServiceBilling;
  minMonths: number;
  plans: PlanId[];
  includedIn: PlanId[];
  opportunities: string[];
  deliveryLabel: string;
  monthlyTarget: number | null;
  active: boolean;
  sort: number;
};

/** Fila de platform_services → Service. */
export function serviceFromRow(r: Record<string, unknown>): Service {
  const plans = (v: unknown) => (Array.isArray(v) ? v.filter((p): p is PlanId => (PLAN_IDS as string[]).includes(p as string)) : []);
  return {
    id: String(r.id),
    name: String(r.name ?? ""),
    summary: String(r.summary ?? ""),
    details: String(r.details ?? ""),
    price: r.price == null ? null : Number(r.price),
    priceFrom: r.price_from === true,
    billing: (SERVICE_BILLINGS as string[]).includes(r.billing as string) ? (r.billing as ServiceBilling) : "once",
    minMonths: Number(r.min_months ?? 0),
    plans: plans(r.plans),
    includedIn: plans(r.included_in),
    opportunities: Array.isArray(r.opportunities) ? r.opportunities.map(String) : [],
    deliveryLabel: String(r.delivery_label ?? "Entrega"),
    monthlyTarget: r.monthly_target == null ? null : Number(r.monthly_target),
    active: r.active === true,
    sort: Number(r.sort ?? 0),
  };
}

export const SERVICE_COLS = "id, name, summary, details, price, price_from, billing, min_months, plans, included_in, opportunities, delivery_label, monthly_target, active, sort";

/** «S/ 299.00 al mes», «Desde S/ 150.00», «Por cotizar». */
export function priceText(price: number | null, billing: ServiceBilling, from = false): string {
  if (price == null) return "Por cotizar";
  return `${from ? "Desde " : ""}${soles(price)}${PER[billing]}`;
}

export const plansText = (ids: PlanId[]) => (ids.length === PLAN_IDS.length ? "Todos los planes" : ids.length ? ids.map((p) => PLAN_LABEL[p]).join(", ") : "Ningún plan");

// ─────────── Lo que ve la marca (función tenant_services) ───────────

export type CatalogItem = {
  id: string;
  name: string;
  summary: string;
  details: string;
  price: number | null;
  priceFrom: boolean;
  billing: ServiceBilling;
  minMonths: number;
  included: boolean;
  deliveryLabel: string;
  monthlyTarget: number | null;
};

export type Delivery = { id: number; title: string; url: string | null; on: string; note: string | null };

export type ServiceOrder = {
  id: number;
  serviceId: string | null;
  name: string;
  price: number;
  billing: ServiceBilling;
  minMonths: number;
  included: boolean;
  status: OrderStatus;
  payMethod: PayMethod | null;
  payState: "none" | "ok" | "failed";
  paidUntil: string | null;
  cancelAtEnd: boolean;
  note: string | null;
  adminNote: string | null;
  requestedAt: string;
  acceptedAt: string | null;
  closedAt: string | null;
  deliveryLabel: string;
  monthlyTarget: number | null;
  deliveries: Delivery[];
};

export type TenantServices = { plan: PlanId; catalog: CatalogItem[]; orders: ServiceOrder[] };

export function tenantServicesFrom(raw: unknown): TenantServices | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  return {
    plan: (PLAN_IDS as string[]).includes(r.plan as string) ? (r.plan as PlanId) : "free",
    catalog: Array.isArray(r.catalog) ? (r.catalog as CatalogItem[]).map((c) => ({ ...c, price: c.price == null ? null : Number(c.price) })) : [],
    orders: Array.isArray(r.orders) ? (r.orders as ServiceOrder[]).map((o) => ({ ...o, price: Number(o.price), deliveries: Array.isArray(o.deliveries) ? o.deliveries : [] })) : [],
  };
}

/** Primer día en que la marca puede dejar de renovar: fecha de aceptación + meses mínimos (AAAA-MM-DD). */
export function minEnd(acceptedAt: string | null, minMonths: number): string | null {
  if (!acceptedAt || minMonths <= 0) return null;
  const d = new Date(acceptedAt);
  d.setUTCMonth(d.getUTCMonth() + minMonths);
  return d.toISOString().slice(0, 10);
}

/** Entregas por mes (AAAA-MM, hora de Lima), de la más nueva a la más vieja: el reporte mensual. */
export function deliveriesByMonth(list: Delivery[]): { month: string; items: Delivery[] }[] {
  const map = new Map<string, Delivery[]>();
  for (const d of list) {
    const m = d.on.slice(0, 7);
    map.set(m, [...(map.get(m) ?? []), d]);
  }
  return [...map.entries()].sort((a, b) => b[0].localeCompare(a[0])).map(([month, items]) => ({ month, items }));
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "setiembre", "octubre", "noviembre", "diciembre"];
export const monthName = (ym: string) => {
  const [y, m] = ym.split("-").map(Number);
  return `${MONTHS[m - 1] ?? ym} ${y}`;
};

/** Solo enlaces http(s) se muestran como link. */
export const safeUrl = (u: string | null | undefined) => (u && /^https?:\/\/[^\s]+$/i.test(u) ? u : null);

/** Plural en español de la etiqueta de entrega: Mención → Menciones, Foto → Fotos, Ajuste → Ajustes. */
export function pluralLabel(w: string): string {
  const t = w.trim() || "Entrega";
  if (/ón$/i.test(t)) return t.replace(/ón$/i, "ones");
  if (/[aeiouáéó]$/i.test(t)) return `${t}s`;
  if (/z$/i.test(t)) return t.replace(/z$/i, "ces");
  return `${t}es`;
}

/** Mes (AAAA-MM) en hora de Lima. */
export const limaMonth = (ms: number = Date.now()) => new Date(ms).toLocaleDateString("en-CA", { timeZone: "America/Lima" }).slice(0, 7);
