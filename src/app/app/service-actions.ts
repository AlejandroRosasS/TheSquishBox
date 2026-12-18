"use server";

import { audit, shopinAccess } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { PLAN_IDS } from "@/lib/plans";
import { MAX_OPTIONS, OPPORTUNITY_RULES, SERVICE_BILLINGS } from "@/lib/services";
import { acceptOrder, addDelivery, closeOrder, deleteDelivery, extendManual, rejectOrder, setAdminNote } from "@/lib/shopin/services";

/** Shopin › Servicios: catálogo de servicios adicionales y pedidos de las marcas (solo Dueños de Shopin). */

type Result = { ok: true; message?: string } | { ok: false; message: string };

async function ownerOnly(): Promise<{ ok: true; userId: string } | { ok: false; message: string }> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  if (a.role !== "owner") return { ok: false, message: "Solo un dueño de Shopin puede cambiar esto." };
  return { ok: true, userId: a.userId };
}

const missing = (m: string) => (/quote/.test(m) ? "Falta correr la migración 0051_service_quote.sql en Supabase." : /options/.test(m) ? "Falta correr la migración 0050_service_options.sql en Supabase." : /service_|platform_services/.test(m) ? "Falta correr la migración 0043 en Supabase." : m);

export type ServiceInput = {
  id?: string;
  name: string;
  summary: string;
  details: string;
  price: string;
  options: { id: string; name: string; price: string; details: string }[];
  quote: boolean;
  priceFrom: boolean;
  billing: string;
  minMonths: string;
  plans: string[];
  includedIn: string[];
  opportunities: string[];
  deliveryLabel: string;
  monthlyTarget: string;
  active: boolean;
  sort: string;
};

/** Crea o edita un servicio del catálogo. */
export async function saveService(i: ServiceInput): Promise<Result & { id?: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const name = i.name.trim().slice(0, 80);
  if (!name) return { ok: false, message: "Ponle un nombre al servicio." };
  const priceTxt = i.price.trim().replace(",", ".");
  const price = priceTxt ? Number(priceTxt) : null;
  if (price != null && !(Number.isFinite(price) && price >= 0 && price <= 100000)) return { ok: false, message: "El precio va de S/ 0 a S/ 100,000 (IGV incluido)." };
  const rawOpts = Array.isArray(i.options) ? i.options.slice(0, MAX_OPTIONS) : [];
  const options: { id: string; name: string; price: number; details: string }[] = [];
  for (const [n, op] of rawOpts.entries()) {
    const oname = String(op?.name ?? "").trim().slice(0, 60);
    const oprice = Number(String(op?.price ?? "").trim().replace(",", "."));
    if (!oname) return { ok: false, message: `Ponle nombre al paquete ${n + 1}.` };
    if (!(String(op?.price ?? "").trim() && Number.isFinite(oprice) && oprice >= 0 && oprice <= 100000)) return { ok: false, message: `El precio del paquete «${oname}» va de S/ 0 a S/ 100,000 (IGV incluido).` };
    if (options.some((x) => x.name.toLowerCase() === oname.toLowerCase())) return { ok: false, message: `Hay dos paquetes llamados «${oname}».` };
    const id = /^[a-z0-9]{1,20}$/i.test(String(op?.id ?? "")) ? String(op.id) : Math.random().toString(36).slice(2, 10);
    options.push({ id, name: oname, price: Math.round(oprice * 100) / 100, details: String(op?.details ?? "").trim().slice(0, 200) });
  }
  const quote = i.quote === true;
  if (quote) options.length = 0;
  if (i.active && !quote && price == null && options.length === 0) return { ok: false, message: "Pon un precio, agrega paquetes o márcalo «Por cotizar» antes de activarlo." };
  if (!(SERVICE_BILLINGS as string[]).includes(i.billing)) return { ok: false, message: "Elige cómo se cobra." };
  const minMonths = i.billing === "once" ? 0 : Math.round(Number(i.minMonths || 0));
  if (!(minMonths >= 0 && minMonths <= 36)) return { ok: false, message: "Meses mínimos: de 0 a 36." };
  const target = i.monthlyTarget.trim() ? Math.round(Number(i.monthlyTarget)) : null;
  if (target != null && !(target >= 1 && target <= 1000)) return { ok: false, message: "Entregas por mes: de 1 a 1000, o vacío." };
  const plans = PLAN_IDS.filter((p) => i.plans.includes(p));
  if (i.active && plans.length === 0) return { ok: false, message: "Elige al menos un plan que lo vea." };
  const row = {
    name,
    summary: i.summary.trim().slice(0, 200),
    details: i.details.trim().slice(0, 4000),
    price: quote || options.length ? null : price,
    options,
    quote,
    price_from: i.priceFrom,
    billing: i.billing,
    min_months: minMonths,
    plans,
    included_in: PLAN_IDS.filter((p) => i.includedIn.includes(p)),
    opportunities: OPPORTUNITY_RULES.map((r) => r.key).filter((k) => i.opportunities.includes(k)),
    delivery_label: i.deliveryLabel.trim().slice(0, 40) || "Entrega",
    monthly_target: target,
    active: i.active,
    sort: Math.round(Number(i.sort || 0)) || 0,
    updated_at: new Date().toISOString(),
    updated_by: o.userId,
  };
  const db = serviceClient();
  const res = i.id ? await db.from("platform_services").update(row).eq("id", i.id).select("id").single() : await db.from("platform_services").insert(row).select("id").single();
  if (res.error) return { ok: false, message: missing(res.error.message) };
  await audit(o.userId, i.id ? "service.saved" : "service.created", null, { id: res.data.id, name, price, active: i.active });
  return { ok: true, id: res.data.id as string };
}

/** Borra un servicio del catálogo (los pedidos ya hechos se conservan con su nombre y precio). */
export async function deleteService(id: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const { error } = await serviceClient().from("platform_services").delete().eq("id", id);
  if (error) return { ok: false, message: missing(error.message) };
  await audit(o.userId, "service.deleted", null, { id });
  return { ok: true };
}

async function tenantOf(orderId: number): Promise<string | null> {
  const { data } = await serviceClient().from("service_orders").select("tenant_id").eq("id", orderId).maybeSingle();
  return (data?.tenant_id as string) ?? null;
}

/** Acciones sobre el pedido de una marca. */
export async function orderAction(
  orderId: number,
  a:
    | { kind: "accept"; price: string; method: string; note: string }
    | { kind: "reject"; note: string }
    | { kind: "done" | "cancel" | "extend" }
    | { kind: "note"; note: string },
): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  let r: { ok: boolean; message: string };
  if (a.kind === "accept") {
    if (!["card", "manual", "included"].includes(a.method)) return { ok: false, message: "Elige cómo se paga." };
    const price = Number(a.price.trim().replace(",", ".") || "0");
    r = await acceptOrder({ orderId, actor: o.userId, price, method: a.method as "card", adminNote: a.note });
  } else if (a.kind === "reject") r = await rejectOrder(orderId, a.note);
  else if (a.kind === "done") r = await closeOrder(orderId, "done");
  else if (a.kind === "cancel") r = await closeOrder(orderId, "cancelled");
  else if (a.kind === "extend") r = await extendManual(orderId);
  else if (a.kind === "note") r = await setAdminNote(orderId, a.note);
  else return { ok: false, message: "Acción no válida." };
  if (r.ok) await audit(o.userId, `service.order_${a.kind}`, await tenantOf(orderId), { order: orderId, ...(a.kind === "accept" ? { method: a.method, price: a.price } : {}) });
  return r.ok ? { ok: true, message: r.message } : { ok: false, message: r.message };
}

export async function deliveryAction(orderId: number, a: { kind: "add"; title: string; url: string; on: string; note: string } | { kind: "delete"; id: number }): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const r = a.kind === "add" ? await addDelivery(orderId, o.userId, a) : await deleteDelivery(a.id);
  return r.ok ? { ok: true, message: r.message } : { ok: false, message: r.message };
}
