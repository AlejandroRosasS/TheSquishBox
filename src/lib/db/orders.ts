import type { Product } from "@/lib/types";
import type { PickupLocal } from "@/lib/locales";
import type { DemoOrder, LogEntry, Note, OrderStatus, PartyRequest, PartyStatus } from "@/lib/admin/types";
import { publicClient } from "./public";
import { adClick, gaVisit } from "@/lib/analytics";
import { withBase } from "@/lib/basePath";

/** Número de pedido visible: 42 → "0042". Las fiestas llevan prefijo: "F-0042"; los mensajes de Contacto, "C-0042". */
export const orderCode = (n: number) => String(n).padStart(4, "0");
/** `party`: el JSON guardado en orders.party (si es un mensaje de contacto, lleva kind "contact"). */
export const partyCode = (n: number, party?: unknown) => `${isContactParty(party) ? "C" : isArrangementParty(party) ? "A" : isQuoteParty(party) ? "Q" : isAppointmentParty(party) ? "R" : "F"}-${orderCode(n)}`;
/** Cita reservada en una agenda (migración 0033): kind "appointment". Código «R-0042». */
export const isAppointmentParty = (party: unknown) => !!party && typeof party === "object" && (party as Record<string, unknown>).kind === "appointment";
/** Pedido de cotización de un producto «a cotizar»: kind "quote". Código «Q-0042». */
export const isQuoteParty = (party: unknown) => !!party && typeof party === "object" && (party as Record<string, unknown>).kind === "quote";
/** Arreglo armado en el configurador a medida (Bloom): kind "arrangement". Código «A-0042». */
export const isArrangementParty = (party: unknown) => !!party && typeof party === "object" && (party as Record<string, unknown>).kind === "arrangement";
export const isContactParty = (party: unknown) => !!party && typeof party === "object" && (party as Record<string, unknown>).kind === "contact";

// ─────────── Tienda: crear pedidos (sin sesión, vía RPC) ───────────

export type PlaceOrderInput = {
  /** `answers`: respuestas a las preguntas al comprar ({id: respuesta}); la base las valida y guarda con el texto de la pregunta (migración 0042). */
  items: { variant_id: string; qty: number; answers?: Record<string, string> }[];
  /** `marketing`: el cliente marcó «quiero recibir promociones» (sin la casilla, no va). */
  customer: { name: string; phone: string; email: string; marketing?: boolean; doc: { type: "boleta"; dni: string } | { type: "factura"; ruc: string; razon: string } };
  delivery:
    | { mode: "delivery"; address: string; district: string; reference: string; date: string; time?: string; recipient: string }
    | { mode: "pickup"; date: string; time?: string; local?: PickupLocal };
  payment_method: string;
  gift_message: string;
};

/** Crea el pedido en la base. El precio, el stock y el delivery los calcula la base, no el navegador. */
export async function placeOrder(slug: string, input: PlaceOrderInput) {
  const { data, error } = await publicClient().rpc("place_order", { tenant_slug: slug, p: input });
  if (error) throw new Error(error.message);
  const row = (Array.isArray(data) ? data[0] : data) as { order_id: string; order_number: number; order_total: number };
  saveVisit(row.order_id);
  kickAlerts();
  return { id: row.order_id, number: row.order_number, total: Number(row.order_total) };
}

/**
 * Google Analytics: guarda con el pedido el identificador anónimo de la visita (cookies `_ga`) y el clic del anuncio, para que la compra
 * que manda el servidor al confirmarse el pago quede unida a esta visita. Si falla o no hay cookies, la compra
 * igual se registra (sin origen). Sin la migración 0021 la llamada falla y no pasa nada.
 */
function saveVisit(orderId: string) {
  // Con la migración 0026 también va el clic del anuncio de Google (gclid…), aunque no haya cookies de Analytics.
  const visit = { ...(gaVisit() ?? {}), ...(adClick() ?? {}) };
  if (!Object.keys(visit).length) return;
  void publicClient().rpc("set_order_visit", { p_order: orderId, p_visit: visit }).then(() => {}, () => {});
}

/**
 * Pide al servidor que envíe ya los avisos al equipo. Los avisos ya quedaron en cola dentro de la base
 * al guardar el pedido; si esta llamada falla, el cron los manda igual.
 */
export function kickAlerts() {
  if (typeof window === "undefined") return;
  void fetch(withBase("/api/alerts/dispatch"), { method: "POST", keepalive: true }).catch(() => {});
}

export type PlacePartyInput = {
  customer: { name: string; phone: string; email: string };
  delivery: { district: string; date: string } | Record<string, never>;
  /** Fiesta: caja, cantidad, opciones… · Contacto: kind "contact", motivo (reason) y mensaje (idea). */
  party:
    | { box: string; qty: string; size: string; extras: string; idea: string; refs: string[] }
    | { kind: "contact"; reason: string; idea: string; refs: string[] }
    | QuoteParty;
};

/** Cotización pedida desde la ficha de un producto. consent = aceptó el tratamiento de datos (obligatorio) y, aparte, recibir novedades. */
export type QuoteParty = {
  kind: "quote";
  product: { id: string; name: string };
  answers: { q: string; a: string }[];
  budget: string;
  date: string;
  idea: string;
  refs: string[];
  consent: { data: true; marketing: boolean; at: string };
};

export async function placePartyRequest(slug: string, input: PlacePartyInput): Promise<number> {
  const { data, error } = await publicClient().rpc("place_party_request", { tenant_slug: slug, p: input });
  if (error) throw new Error(error.message);
  kickAlerts();
  return Number(data);
}

// ─────────── Admin: filas de la base → vistas del admin ───────────

export type OrderRow = {
  id: string;
  number: number;
  kind: "store" | "party";
  status: string;
  payment_method: string | null;
  payment_status: string;
  customer: Record<string, unknown>;
  delivery: Record<string, unknown>;
  items: { variant_id?: string; product?: string; name?: string; variant?: string; price?: number; qty?: number; list_price?: number; campaign_id?: string; campaign?: string; details?: { q?: string; a?: string }[] }[];
  party: Record<string, unknown> | null;
  proposal: string | null;
  subtotal: number;
  delivery_fee: number | null;
  delivery_cost: number | null;
  total: number;
  gift_message: string | null;
  created_at: string;
  /** Lo pone la base al pasar a «Entregado» (migración 0017). */
  delivered_at?: string | null;
};

export type EventRow = { id: number; order_id: string; kind: string; text: string; created_at: string };

export const ORDER_COLUMNS =
  "id, number, kind, status, payment_method, payment_status, customer, delivery, items, party, proposal, subtotal, delivery_fee, delivery_cost, total, gift_message, created_at, delivered_at";

const TZ = "America/Lima";
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

const fmt = (opts: Intl.DateTimeFormatOptions, d: Date) => new Intl.DateTimeFormat("es-PE", opts).format(d).replace(/\./g, "");

/** "Sábado 31 oct, 10:42 a. m." */
export function whenLong(iso: string) {
  const d = new Date(iso);
  const day = fmt({ timeZone: TZ, weekday: "long", day: "numeric", month: "short" }, d).replace(",", "");
  const time = new Intl.DateTimeFormat("es-PE", { timeZone: TZ, hour: "numeric", minute: "2-digit" }).format(d);
  return `${cap(day)}, ${time}`;
}

/** "Sáb 31 oct, 10:42" */
export function whenShort(iso: string) {
  const d = new Date(iso);
  const day = fmt({ timeZone: TZ, weekday: "short", day: "numeric", month: "short" }, d).replace(",", "");
  const time = fmt({ timeZone: TZ, hour: "2-digit", minute: "2-digit", hour12: false }, d);
  return `${cap(day)}, ${time}`;
}

/** Fecha elegida por el cliente (AAAA-MM-DD) → "Mar 3 nov". */
export function dayLabel(ymd: unknown) {
  if (typeof ymd !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return typeof ymd === "string" ? ymd : "";
  return cap(fmt({ timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }, new Date(`${ymd}T12:00:00Z`)).replace(",", ""));
}

const str = (v: unknown) => (typeof v === "string" ? v : v == null ? "" : String(v));
const num = (v: unknown) => (v == null || v === "" ? null : Number(v));

export const STATUS_FROM_DB: Record<string, OrderStatus> = {
  new: "nuevo", quoted: "nuevo", accepted: "nuevo", preparing: "prep", ready: "listo", awaiting_courier: "espera", in_transit: "transito", delivered: "entregado", cancelled: "cancelado",
};
export const STATUS_TO_DB: Record<OrderStatus, string> = {
  nuevo: "new", prep: "preparing", listo: "ready", espera: "awaiting_courier", transito: "in_transit", entregado: "delivered", cancelado: "cancelled",
};
export const PARTY_FROM_DB: Record<string, PartyStatus> = {
  new: "nueva", quoted: "cotizada", accepted: "aceptada", cancelled: "descartada", preparing: "aceptada", ready: "aceptada", awaiting_courier: "aceptada", in_transit: "aceptada", delivered: "aceptada",
};
export const PARTY_TO_DB: Record<PartyStatus, string> = { nueva: "new", cotizada: "quoted", aceptada: "accepted", descartada: "cancelled" };

const PAY_NAMES: Record<string, string> = { yape: "Yape", plin: "Plin", tarjeta: "tarjeta" };

function paymentLabel(r: OrderRow) {
  const m = PAY_NAMES[r.payment_method ?? ""] ?? r.payment_method ?? "";
  if (r.payment_status === "paid") return `Pagado con ${m}`;
  if (r.payment_status === "refunded") return "Devuelto";
  if (r.payment_status === "failed") return `Pago fallido · ${m}`;
  return `Pago por confirmar · ${m}`;
}

function docLabel(doc: unknown) {
  const d = (doc ?? {}) as Record<string, string>;
  const mask = (s: string) => (s.length > 3 ? `${s[0]}${"•".repeat(s.length - 3)}${s.slice(-2)}` : s);
  if (d.type === "factura") return `Factura · RUC ${d.ruc ?? ""}${d.razon ? ` · ${d.razon}` : ""}`;
  if (d.type === "boleta") return `Boleta · DNI ${mask(str(d.dni))}`;
  return "—";
}

function eventsOf(events: EventRow[], orderId: string) {
  const mine = events.filter((e) => e.order_id === orderId).sort((a, b) => b.created_at.localeCompare(a.created_at));
  const notes: Note[] = mine.filter((e) => e.kind === "note").map((e) => ({ who: "Equipo", when: whenShort(e.created_at), text: e.text }));
  const log: LogEntry[] = mine.filter((e) => e.kind !== "note").map((e) => ({ t: e.text, when: whenShort(e.created_at) }));
  return { notes, log };
}

export type DbOrder = DemoOrder & { link: string; refund: string; dbId: string; paymentStatus: string; createdIso: string; deliveredIso?: string; reviewAskedAt?: string; reviewDoneAt?: string };

/** Respuestas a las preguntas al comprar guardadas en una línea del pedido (migración 0042). */
export function itemDetails(it: { details?: unknown }): { q: string; a: string }[] {
  if (!Array.isArray(it.details)) return [];
  return (it.details as Record<string, unknown>[]).map((d) => ({ q: str(d?.q), a: str(d?.a) })).filter((d) => d.q && d.a);
}

/** Local de recojo elegido en el checkout (delivery.local), si lo hay. */
export function pickupLocalOf(d: Record<string, unknown>): PickupLocal | null {
  const l = d.local as Record<string, unknown> | undefined;
  if (!l || typeof l !== "object" || typeof l.name !== "string" || !l.name.trim()) return null;
  return { id: typeof l.id === "string" ? l.id : "", name: l.name, address: typeof l.address === "string" ? l.address : "" };
}

/** Pedido de la base → forma que usan las pantallas del admin. Los ítems guardan nombre y precio del momento de compra. */
export function toAdminOrder(r: OrderRow, events: EventRow[], catalog: { products: Product[] }): DbOrder {
  const c = r.customer as Record<string, unknown>;
  const d = r.delivery as Record<string, unknown>;
  const pickup = d.mode === "pickup";
  const fee = pickup ? 0 : Number(r.delivery_fee ?? 0);
  const local = pickup ? pickupLocalOf(d) : null;
  return {
    id: orderCode(r.number),
    dbId: r.id,
    client: str(c.name),
    phone: str(c.phone),
    email: str(c.email),
    ...(typeof c.marketing === "boolean" ? { marketing: c.marketing } : {}),
    createdAt: whenLong(r.created_at),
    createdIso: r.created_at,
    ...(r.delivered_at ? { deliveredIso: r.delivered_at } : {}),
    payment: paymentLabel(r),
    payMethod: r.payment_method ?? "",
    paymentStatus: r.payment_status,
    lines: r.items.map((it) => {
      const p = catalog.products.find((x) => x.id === it.product);
      const v = p?.variants.find((x) => x.dbId === it.variant_id);
      return {
        productId: str(it.product), variantId: v?.id ?? "", qty: Number(it.qty ?? 1), price: Number(it.price ?? 0), name: str(it.name), variantLabel: str(it.variant),
        ...(itemDetails(it).length ? { details: itemDetails(it) } : {}),
        ...(it.campaign_id ? { campaignId: it.campaign_id, campaign: str(it.campaign), listPrice: Number(it.list_price ?? it.price ?? 0) } : {}),
      };
    }),
    district: pickup ? (local ? `Recojo · ${local.name}` : "Recojo") : str(d.district),
    address: pickup ? local?.address ?? "" : str(d.address),
    reference: pickup ? "" : str(d.reference),
    date: [dayLabel(d.date), str(d.time)].filter(Boolean).join(" · "),
    doc: docLabel(c.doc),
    deliveryFee: fee,
    ...(!pickup && r.delivery_fee == null ? { deliveryToAgree: true } : {}),
    ...(!pickup && d.agreed === true ? { deliveryAgreed: true } : {}),
    ...(!pickup && str(d.courier) ? { courier: str(d.courier) } : {}),
    deliveryReal: num(r.delivery_cost),
    gift: str(r.gift_message),
    ...eventsOf(events, r.id),
    status: STATUS_FROM_DB[r.status] ?? "nuevo",
    delivery: "pendconf",
    link: str(d.diff_link) || "none",
    refund: str(d.refund) || "none",
  };
}

export type DbParty = PartyRequest & { dbId: string };

function arrangementOf(p: Record<string, unknown>): NonNullable<PartyRequest["arrangement"]> {
  const band = (p.band ?? {}) as Record<string, unknown>;
  const lines = (Array.isArray(p.lines) ? p.lines : []) as Record<string, unknown>[];
  const photos = Array.isArray(p.photos) ? p.photos.length : 0;
  return {
    band: str(band.name),
    range: str(band.range),
    palette: str(p.palette),
    lines: lines.map((l) => ({ name: str(l.name), kind: str(l.kind), colorName: str(l.colorName), color: str(l.color), qty: Number(l.qty) || 0, unit: str(l.unit), amount: Number(l.amount) || 0 })),
    estimate: Number(p.estimate) || 0,
    photos: photos || Number(p.photosCount) || 0,
    photosPurged: p.photosPurged === true,
  };
}

function quoteOf(p: Record<string, unknown>): NonNullable<DbParty["quote"]> {
  const prod = (p.product ?? {}) as Record<string, unknown>;
  const consent = (p.consent ?? {}) as Record<string, unknown>;
  const answers = (Array.isArray(p.answers) ? p.answers : []) as Record<string, unknown>[];
  return {
    productId: str(prod.id),
    product: str(prod.name),
    answers: answers.map((a) => ({ q: str(a.q), a: str(a.a) })).filter((a) => a.q && a.a),
    budget: str(p.budget),
    marketing: consent.marketing === true,
    consentAt: str(consent.at),
  };
}

function appointmentOf(p: Record<string, unknown>): NonNullable<DbParty["appointment"]> {
  const ag = (p.agenda ?? {}) as Record<string, unknown>;
  const ty = (p.type ?? {}) as Record<string, unknown>;
  const prod = (p.product ?? {}) as Record<string, unknown>;
  const consent = (p.consent ?? {}) as Record<string, unknown>;
  return {
    agendaId: str(ag.id),
    agenda: str(ag.name),
    modality: str(ag.modality),
    type: str(ty.name),
    minutes: Number(ty.minutes) || 0,
    startsAt: str(p.startsAt),
    endsAt: str(p.endsAt),
    status: str(p.status) || "pending",
    product: str(prod.name),
    marketing: consent.marketing === true,
    consentAt: str(consent.at),
  };
}

export function toAdminParty(r: OrderRow): DbParty {
  const c = r.customer as Record<string, unknown>;
  const d = r.delivery as Record<string, unknown>;
  const p = (r.party ?? {}) as Record<string, unknown>;
  const quote = (p.quote ?? {}) as Record<string, unknown>;
  const refs = Array.isArray(p.refs) ? (p.refs as string[]) : [];
  return {
    id: partyCode(r.number, p),
    dbId: r.id,
    ...(isContactParty(p) ? { contact: true, reason: str(p.reason) } : {}),
    ...(isArrangementParty(p) ? { arrangement: arrangementOf(p) } : {}),
    ...(isQuoteParty(p) ? { quote: quoteOf(p) } : {}),
    ...(isAppointmentParty(p) ? { appointment: appointmentOf(p) } : {}),
    name: str(c.name),
    when: whenShort(r.created_at),
    phone: str(c.phone),
    mail: str(c.email),
    qty: str(p.qty),
    theme: str(p.theme),
    box: str(p.box),
    size: str(p.size),
    extras: str(p.extras),
    date: dayLabel(d.date),
    district: str(d.district),
    idea: str(p.idea),
    img: refs[0] ?? "",
    refs,
    status: PARTY_FROM_DB[r.status] ?? "nueva",
    price: str(quote.price),
    deliveryFee: str(quote.deliveryFee),
    proposal: r.proposal ?? "",
  };
}
