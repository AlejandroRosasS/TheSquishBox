import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { todayLima } from "@/lib/news";
import { soles } from "@/lib/plans";
import { addDays, servicePeriodEnd } from "@/lib/billing/math";
import { aiRenewal, aiRenewed } from "@/lib/ai/billing";
import { waRenewal, waRenewed } from "@/lib/whatsapp/server";
import { platformCulqi } from "@/lib/billing/culqi";
import { OPEN_MSG, applyServicePaid, chargeAttempt, fmtDate, hasOpenAttempt, inDemo, notifyBilling, settings } from "@/lib/billing/server";
import { BILLING_LABEL, OPEN_STATUSES, SERVICE_COLS, optionsFrom, priceText, serviceFromRow, type Delivery, type PayMethod, type Service, type ServiceBilling, type ServiceOrder } from "@/lib/services";

/**
 * Servicios adicionales (migración 0043). Solo servidor.
 *
 * · La marca pide un servicio en Admin › Ajustes › Suscripción («Lo quiero»): queda «Solicitado» y avisa al bot de Shopin.
 * · Shopin lo acepta en Shopin › Servicios (o en la Ficha), confirmando el precio, y elige cómo se paga:
 *   tarjeta guardada (cobra al instante en la cuenta Culqi de la empresa, con comprobante como los planes),
 *   pago manual (Yape o transferencia, sin comprobante automático) o incluido en su plan.
 * · Mensual o anual: el cron diario de Shopin lo renueva al vencer. Si el cobro falla, reintenta cada día
 *   durante los días de gracia de Shopin › Cobros y luego lo pone en pausa. «No renovar» lo cierra al vencer.
 */

type Result = { ok: true; message: string } | { ok: false; message: string };

type OrderRow = {
  id: number;
  tenant_id: string;
  service_id: string | null;
  name: string;
  price: number;
  billing: ServiceBilling;
  min_months: number;
  included: boolean;
  status: string;
  pay_method: PayMethod | null;
  pay_state: string;
  paid_until: string | null;
  cancel_at_end: boolean;
  accepted_at: string | null;
};
const ORDER_COLS = "id, tenant_id, service_id, name, price, billing, min_months, included, status, pay_method, pay_state, paid_until, cancel_at_end, accepted_at";

const missing = (m: string) => (/option|code/.test(m) ? "Falta correr la migración 0050 en Supabase." : /service_|platform_services/.test(m) ? "Falta correr la migración 0043 en Supabase." : m);

const periodEnd = servicePeriodEnd;

async function loadOrder(db: SupabaseClient, id: number): Promise<OrderRow | null> {
  const { data } = await db.from("service_orders").select(ORDER_COLS).eq("id", id).maybeSingle();
  return (data as OrderRow | null) ?? null;
}

/** Catálogo completo (Shopin). ready = false si falta la migración 0043. */
export async function listServices(db: SupabaseClient = serviceClient()): Promise<{ ready: boolean; list: Service[]; missing?: string }> {
  const { data, error } = await db.from("platform_services").select(SERVICE_COLS).order("sort").order("name");
  if (error) return { ready: false, list: [], missing: /quote/.test(error.message) ? "0051_service_quote.sql" : /options|code/.test(error.message) ? "0050_service_options.sql" : "0043_services.sql" };
  return { ready: true, list: (data ?? []).map((r) => serviceFromRow(r as Record<string, unknown>)) };
}

/** Servicios activos para mostrar junto a las oportunidades (nombre, precio y reglas que lo sugieren). */
export async function offeredServices(): Promise<{ name: string; price: string; opportunities: string[] }[]> {
  const { list } = await listServices();
  return list.filter((s) => s.active && !s.code && s.opportunities.length).map((s) => ({ name: s.name, price: s.quote ? "Por cotizar" : priceText(s.price, s.billing, s.priceFrom, s.options), opportunities: s.opportunities }));
}

export type OrderView = ServiceOrder & { tenant: { id: string; slug: string; name: string } };

/** Pedidos de servicios con sus entregas (de todas las marcas o de una). Abiertos primero. */
export async function listOrders(tenantId?: string): Promise<{ ready: boolean; list: OrderView[] }> {
  const db = serviceClient();
  let q = db.from("service_orders").select("*, platform_services(delivery_label, monthly_target), tenants(slug, name)").order("requested_at", { ascending: false }).limit(300);
  if (tenantId) q = q.eq("tenant_id", tenantId);
  const { data, error } = await q;
  if (error) return { ready: false, list: [] };
  const ids = (data ?? []).map((o) => o.id as number);
  const { data: dl } = ids.length ? await db.from("service_deliveries").select("id, order_id, title, url, delivered_on, note").in("order_id", ids).order("delivered_on", { ascending: false }) : { data: [] };
  const byOrder = new Map<number, Delivery[]>();
  for (const d of dl ?? []) byOrder.set(d.order_id as number, [...(byOrder.get(d.order_id as number) ?? []), { id: d.id as number, title: d.title as string, url: (d.url as string) ?? null, on: d.delivered_on as string, note: (d.note as string) ?? null }]);
  const rank = (s: string) => (s === "requested" ? 0 : s === "active" || s === "paused" ? 1 : 2);
  const list: OrderView[] = (data ?? []).map((o) => {
    const svc = (o.platform_services ?? null) as { delivery_label: string; monthly_target: number | null } | null;
    const t = (o.tenants ?? null) as { slug: string; name: string } | null;
    return {
      id: o.id,
      serviceId: o.service_id,
      name: o.name,
      option: o.option_name ?? null,
      price: Number(o.price),
      billing: o.billing,
      minMonths: o.min_months,
      included: o.included,
      status: o.status,
      payMethod: o.pay_method,
      payState: o.pay_state,
      paidUntil: o.paid_until,
      cancelAtEnd: o.cancel_at_end,
      note: o.note,
      adminNote: o.admin_note,
      requestedAt: o.requested_at,
      acceptedAt: o.accepted_at,
      closedAt: o.closed_at,
      deliveryLabel: svc?.delivery_label ?? "Entrega",
      monthlyTarget: svc?.monthly_target ?? null,
      deliveries: byOrder.get(o.id as number) ?? [],
      tenant: { id: o.tenant_id, slug: t?.slug ?? "", name: t?.name ?? "Marca" },
    };
  });
  list.sort((a, b) => rank(a.status) - rank(b.status));
  return { ready: true, list };
}

// ─────────── La marca ───────────

/** «Lo quiero»: la marca pide un servicio del catálogo de su plan. Solo dueños (lo valida la acción). */
export async function requestService(tenantId: string, userId: string, serviceId: string, rawNote: string, optionId: string | null = null): Promise<Result> {
  const db = serviceClient();
  const { data: s, error } = await db.from("platform_services").select("id, code, name, price, price_from, billing, min_months, plans, included_in, active, options, quote").eq("id", serviceId).maybeSingle();
  if (error) return { ok: false, message: missing(error.message) };
  if (!s || !s.active || s.code) return { ok: false, message: "Ese servicio ya no está disponible." };
  const options = optionsFrom(s.options);
  const option = options.length ? options.find((o) => o.id === optionId) ?? null : null;
  if (options.length && !option) return { ok: false, message: "Elige un paquete." };
  const { data: acct } = await db.from("tenant_accounts").select("plan").eq("tenant_id", tenantId).maybeSingle();
  const plan = (acct?.plan as string | null) ?? "free";
  if (!(s.plans as string[]).includes(plan)) return { ok: false, message: "Ese servicio no está disponible en tu plan." };
  const included = (s.included_in as string[]).includes(plan);
  const note = rawNote.trim().slice(0, 600) || null;
  const { error: e2 } = await db.from("service_orders").insert({
    tenant_id: tenantId,
    service_id: s.id,
    name: option ? `${s.name} · ${option.name}` : s.name,
    option_name: option?.name ?? null,
    price: included ? 0 : Number(option ? option.price : s.price ?? 0),
    billing: s.billing,
    min_months: s.min_months,
    included,
    note,
    requested_by: userId,
  });
  if (e2) return { ok: false, message: /one_open/.test(e2.message) ? "Ya pediste este servicio: lo verás abajo en «Tus servicios»." : missing(e2.message) };
  if (s.quote && !included && !option) {
    return { ok: true, message: `Listo: pediste «${s.name}». Te escribimos para agendar una reunión, conocer tu marca y armar tu propuesta con precio. No se cobra nada hasta que la apruebes.` };
  }
  return {
    ok: true,
    message: included
      ? `Listo: pediste «${s.name}», que viene incluido en tu plan. Te escribimos para coordinar.`
      : `Listo: pediste «${option ? `${s.name} · ${option.name}` : s.name}». Te escribimos para coordinar${s.price_from ? " y confirmar el precio" : ""}. No se cobra nada hasta que lo confirmemos.`,
  };
}

/** «No renovar» (o volver a renovar) un servicio mensual o anual, respetando los meses mínimos. */
export async function setNoRenew(tenantId: string, orderId: number, value: boolean): Promise<Result> {
  const db = serviceClient();
  const o = await loadOrder(db, orderId);
  if (!o || o.tenant_id !== tenantId) return { ok: false, message: "No encontramos ese servicio." };
  if (!OPEN_STATUSES.includes(o.status as "active")) return { ok: false, message: "Ese servicio ya terminó." };
  if (value && o.status === "requested") {
    // Retirar un pedido que Shopin todavía no aceptó (nada se cobró).
    await db.from("service_orders").update({ status: "cancelled", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", o.id).eq("status", "requested");
    return { ok: true, message: "Listo: retiramos tu pedido." };
  }
  if (o.billing === "once") return { ok: false, message: "Ese servicio es de pago único: no se renueva." };
  if (value && o.min_months > 0 && o.accepted_at) {
    const min = new Date(o.accepted_at);
    min.setUTCMonth(min.getUTCMonth() + o.min_months);
    const minYmd = min.toISOString().slice(0, 10);
    if ((o.paid_until ?? todayLima()) < minYmd) return { ok: false, message: `Este servicio tiene un mínimo de ${o.min_months} meses: puedes dejar de renovarlo desde el ${fmtDate(minYmd)}.` };
  }
  await db.from("service_orders").update({ cancel_at_end: value, updated_at: new Date().toISOString() }).eq("id", o.id);
  return value
    ? { ok: true, message: o.paid_until ? `Listo: «${o.name}» sigue hasta el ${fmtDate(o.paid_until)} y no se vuelve a cobrar.` : `Listo: «${o.name}» no se renovará.` }
    : { ok: true, message: `Listo: «${o.name}» se seguirá renovando.` };
}

// ─────────── Shopin ───────────

export type AcceptInput = { orderId: number; actor: string; price: number; method: PayMethod; adminNote?: string };

/** Acepta un pedido: confirma el precio y lo cobra (tarjeta), lo registra pagado (manual) o lo da incluido. */
export async function acceptOrder(i: AcceptInput): Promise<Result> {
  const db = serviceClient();
  const o = await loadOrder(db, i.orderId);
  if (!o) return { ok: false, message: "No existe ese pedido." };
  if (o.status !== "requested" && o.status !== "paused") return { ok: false, message: "Ese pedido ya no está por aceptar." };
  if (!(i.price >= 0 && i.price <= 100000)) return { ok: false, message: "El precio va de S/ 0 a S/ 100,000." };
  const price = i.method === "included" ? 0 : Math.round(i.price * 100) / 100;
  if (i.method === "card" && price < 3) return { ok: false, message: "Culqi no cobra menos de S/ 3.00: usa pago manual o «Incluido»." };
  const today = todayLima();
  const end = periodEnd(today, o.billing);
  const recurring = o.billing !== "once";
  const now = new Date().toISOString();
  const note = i.adminNote?.trim().slice(0, 600) || null;
  await db.from("service_orders").update({ price, ...(note ? { admin_note: note } : {}), updated_at: now }).eq("id", o.id);

  if (i.method === "card") {
    const { billing } = await settings(db);
    if (!billing.enabled) return { ok: false, message: "El cobro con tarjeta está apagado en Shopin › Cobros. Usa «Pago manual» o préndelo." };
    const k = await platformCulqi(db);
    if (!k) return { ok: false, message: "Faltan las llaves de Culqi de la empresa (Shopin › Cobros)." };
    const { data: p } = await db.from("billing_profiles").select("card_id, email, live").eq("tenant_id", o.tenant_id).maybeSingle();
    if (!p?.card_id || p.live !== k.live) return { ok: false, message: "La marca no tiene tarjeta guardada. Pídele que la agregue en Ajustes › Suscripción, o usa «Pago manual»." };
    if (await hasOpenAttempt(db, o.tenant_id)) return { ok: false, message: "La marca tiene un cobro por confirmar: revísalo en Shopin › Cobros antes de cobrar otro." };
    const { r, paid, open } = await chargeAttempt(
      db,
      k,
      { tenantId: o.tenant_id, kind: "service", plan: null, serviceOrderId: o.id, description: `Shopin · ${o.name}`, start: today, end, amount: price },
      { cardId: p.card_id as string, email: (p.email as string) ?? "" },
    );
    if (open) return { ok: false, message: OPEN_MSG };
    if (r.kind === "declined") return { ok: false, message: `Culqi rechazó el cobro: ${r.message}` };
    if (r.kind === "unknown") return { ok: false, message: "Culqi no confirmó el cobro. Quedó por confirmar en Shopin › Cobros; si se cobró, el servicio se activa solo." };
    if (paid) await applyServicePaid(db, paid, r.charge);
    else {
      // Cobrado pero sin registrar (queda en Shopin › Cobros): el servicio igual arranca.
      await db.from("service_orders").update({ status: "active", pay_method: "card", pay_state: "ok", accepted_at: now, ...(recurring ? { paid_until: end } : {}) }).eq("id", o.id);
    }
    return { ok: true, message: `Aceptado y cobrado: ${soles(price)} a la tarjeta de la marca.` };
  }

  await db
    .from("service_orders")
    .update({
      status: "active",
      pay_method: i.method,
      pay_state: i.method === "manual" ? "ok" : "none",
      included: i.method === "included" || o.included,
      paid_until: recurring && i.method === "manual" ? end : null,
      accepted_at: o.accepted_at ?? now,
      updated_at: now,
    })
    .eq("id", o.id);
  await notifyBilling(db, o.tenant_id, "srv_ok", `order-${o.id}-${today}`, `Aceptamos tu pedido: ${o.name}`, [
    `Confirmamos el servicio «${o.name}»${i.method === "included" ? ", incluido en tu plan" : ` por ${priceText(price, o.billing)} (IGV incluido)`}.`,
    i.method === "manual"
      ? `Registramos tu pago${recurring ? `: cubre hasta el ${fmtDate(end)}` : ""}.`
      : "No se te cobra nada por este servicio.",
    ...(note ? [note] : []),
    "Verás cada avance en Ajustes › Suscripción › Servicios.",
  ], "Ver mis servicios");
  return { ok: true, message: i.method === "manual" ? `Aceptado con pago manual${recurring ? ` hasta el ${fmtDate(end)}` : ""}.` : "Aceptado sin costo." };
}

/** Registra un pago manual de un servicio mensual o anual: extiende un periodo más. */
export async function extendManual(orderId: number): Promise<Result> {
  const db = serviceClient();
  const o = await loadOrder(db, orderId);
  if (!o || o.billing === "once") return { ok: false, message: "Solo los servicios mensuales o anuales se extienden." };
  if (o.status !== "active" && o.status !== "paused") return { ok: false, message: "Ese servicio no está en curso." };
  const today = todayLima();
  const start = o.paid_until && o.paid_until > today ? o.paid_until : today;
  const end = periodEnd(start, o.billing);
  await db.from("service_orders").update({ status: "active", pay_method: "manual", pay_state: "ok", paid_until: end, updated_at: new Date().toISOString() }).eq("id", o.id);
  return { ok: true, message: `Pago registrado: cubre hasta el ${fmtDate(end)}.` };
}

/** Rechaza un pedido (la marca ve la nota). */
export async function rejectOrder(orderId: number, rawNote: string): Promise<Result> {
  const db = serviceClient();
  const o = await loadOrder(db, orderId);
  if (!o || o.status !== "requested") return { ok: false, message: "Ese pedido ya no está por aceptar." };
  const note = rawNote.trim().slice(0, 600) || null;
  await db.from("service_orders").update({ status: "rejected", admin_note: note, closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", o.id);
  await notifyBilling(db, o.tenant_id, "srv_no", `order-${o.id}`, `Sobre tu pedido: ${o.name}`, [
    `Por ahora no podemos tomar el servicio «${o.name}».`,
    ...(note ? [note] : []),
    "No se te cobró nada.",
  ], "Ver mis servicios");
  return { ok: true, message: "Pedido rechazado. Le avisamos a la marca." };
}

/** Cierra un servicio: «done» (pago único entregado) o «cancelled» (deja de renovarse desde hoy). */
export async function closeOrder(orderId: number, to: "done" | "cancelled"): Promise<Result> {
  const db = serviceClient();
  const o = await loadOrder(db, orderId);
  if (!o || !OPEN_STATUSES.includes(o.status as "active")) return { ok: false, message: "Ese servicio ya terminó." };
  if (to === "done" && o.status !== "active") return { ok: false, message: "Solo un servicio en curso se marca como entregado." };
  await db.from("service_orders").update({ status: to, closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", o.id);
  if (to === "done") {
    await notifyBilling(db, o.tenant_id, "srv_done", `order-${o.id}`, `Terminamos: ${o.name}`, [`Terminamos el servicio «${o.name}». Puedes ver lo entregado en Ajustes › Suscripción › Servicios.`], "Ver mis servicios");
  }
  return { ok: true, message: to === "done" ? "Marcado como entregado. Le avisamos a la marca." : "Servicio cancelado: no se vuelve a cobrar." };
}

export async function setAdminNote(orderId: number, raw: string): Promise<Result> {
  const { error } = await serviceClient().from("service_orders").update({ admin_note: raw.trim().slice(0, 600) || null, updated_at: new Date().toISOString() }).eq("id", orderId);
  return error ? { ok: false, message: missing(error.message) } : { ok: true, message: "Nota guardada." };
}

export async function addDelivery(orderId: number, actor: string, raw: { title: string; url: string; on: string; note: string }): Promise<Result> {
  const db = serviceClient();
  const o = await loadOrder(db, orderId);
  if (!o) return { ok: false, message: "No existe ese servicio." };
  const title = raw.title.trim().slice(0, 160);
  if (!title) return { ok: false, message: "Escribe qué se entregó." };
  const url = raw.url.trim();
  if (url && !/^https?:\/\/[^\s]+$/i.test(url)) return { ok: false, message: "El link debe empezar con https://" };
  const on = /^\d{4}-\d{2}-\d{2}$/.test(raw.on) ? raw.on : todayLima();
  const { error } = await db.from("service_deliveries").insert({ order_id: o.id, tenant_id: o.tenant_id, title, url: url || null, delivered_on: on, note: raw.note.trim().slice(0, 400) || null, created_by: actor });
  return error ? { ok: false, message: missing(error.message) } : { ok: true, message: "Entrega registrada: la marca ya la ve en su admin." };
}

export async function deleteDelivery(id: number): Promise<Result> {
  const { error } = await serviceClient().from("service_deliveries").delete().eq("id", id);
  return error ? { ok: false, message: missing(error.message) } : { ok: true, message: "Entrega borrada." };
}

// ─────────── Renovación diaria (cron de Shopin) ───────────

export type ServiceLine = { order: number; line: string };

export async function runServiceRenewals(today = todayLima()): Promise<ServiceLine[]> {
  const db = serviceClient();
  const { data, error } = await db.from("service_orders").select(ORDER_COLS).eq("status", "active").neq("billing", "once").lte("paid_until", today);
  if (error) return /service_orders/.test(error.message) ? [] : [{ order: 0, line: error.message }];
  const { billing } = await settings(db);
  const k = billing.enabled ? await platformCulqi(db) : null;
  const out: ServiceLine[] = [];
  for (const o of (data ?? []) as OrderRow[]) {
    const until = o.paid_until!;
    const now = new Date().toISOString();
    // Asesor IA o paquete de WhatsApp: el monto incluye el exceso del mes que termina y el pack nuevo si bajó
    // (null = otro servicio).
    const ai = (await aiRenewal(db, o.id, until)) ?? (await waRenewal(db, o.id, until));
    if (o.cancel_at_end) {
      await db.from("service_orders").update({ status: "cancelled", closed_at: now, updated_at: now }).eq("id", o.id);
      out.push({ order: o.id, line: ai?.overage ? `no renovar: cerrado (exceso pendiente ${soles(ai.overage)}: cobrar a mano)` : "no renovar: cerrado" });
      continue;
    }
    const amount = ai ? ai.amount : o.price;
    const graceEnd = addDays(until, billing.graceDays);
    const pause = async (why: string) => {
      await db.from("service_orders").update({ status: "paused", pay_state: "failed", updated_at: now }).eq("id", o.id);
      await notifyBilling(db, o.tenant_id, "srv_paused", `order-${o.id}-${until}`, `Pausamos tu servicio: ${o.name}`, [
        `No pudimos cobrar la renovación de «${o.name}» (${priceText(o.price, o.billing)}), así que lo pusimos en pausa.`,
        "Escríbenos para retomarlo. Tu tienda sigue funcionando igual.",
      ], "Ver mis servicios");
      out.push({ order: o.id, line: `${why}: en pausa` });
    };
    if (o.pay_method !== "card") {
      // Pago manual: Shopin registra cada pago. Si pasa la gracia sin pago, se pausa.
      if (today >= graceEnd) await pause("pago manual vencido");
      else out.push({ order: o.id, line: `pago manual vencido el ${until}: registrar el pago en Shopin` });
      continue;
    }
    if (!k) {
      out.push({ order: o.id, line: "cobro con tarjeta apagado: no se renueva" });
      continue;
    }
    if (await inDemo(db, o.tenant_id)) {
      // Marca en demo: no se cobra ni se pausa (decidido por Alejandro 2026-12-18).
      out.push({ order: o.id, line: "marca en demo: sin cobro" });
      continue;
    }
    if (await hasOpenAttempt(db, o.tenant_id)) {
      out.push({ order: o.id, line: "cobro por confirmar: revisar en Shopin › Cobros" });
      continue;
    }
    const { data: p } = await db.from("billing_profiles").select("card_id, email, live").eq("tenant_id", o.tenant_id).maybeSingle();
    const card = p?.card_id && p.live === k.live ? (p.card_id as string) : null;
    let error = "no hay tarjeta guardada";
    if (card) {
      const end = periodEnd(until, o.billing);
      const { r, paid } = await chargeAttempt(
        db,
        k,
        { tenantId: o.tenant_id, kind: "service", plan: null, serviceOrderId: o.id, description: `Shopin · ${ai ? ai.label : o.name}`, start: until, end, amount },
        { cardId: card, email: (p?.email as string) ?? "" },
      );
      if (r.kind === "paid") {
        if (paid) await applyServicePaid(db, paid, r.charge);
        else {
          await db.from("service_orders").update({ paid_until: end, pay_state: "ok", updated_at: now }).eq("id", o.id);
          if (ai) {
            await aiRenewed(db, o.id, until);
            await waRenewed(db, o.id, until);
          }
        }
        out.push({ order: o.id, line: `renovado ${soles(amount)} hasta ${end}` });
        continue;
      }
      if (r.kind === "unknown") {
        out.push({ order: o.id, line: `sin confirmar: ${r.message}` });
        continue;
      }
      error = r.message;
    }
    if (today >= graceEnd) {
      await pause(card ? "rechazado" : "sin tarjeta");
      continue;
    }
    await db.from("service_orders").update({ pay_state: "failed", updated_at: now }).eq("id", o.id);
    await notifyBilling(db, o.tenant_id, "srv_failed", `order-${o.id}-${until}`, `No pudimos renovar: ${o.name}`, [
      `No pudimos cobrar ${soles(amount)} por «${o.name}» (${BILLING_LABEL[o.billing].toLowerCase()}): ${error}.`,
      `Tienes hasta el ${fmtDate(graceEnd)} para ${card ? "revisar o cambiar tu tarjeta" : "agregar una tarjeta"} en Ajustes › Suscripción. Volveremos a intentarlo cada día.`,
    ], "Ver mi suscripción");
    out.push({ order: o.id, line: `${card ? "rechazado" : "sin tarjeta"}: reintento hasta ${graceEnd}` });
  }
  return out;
}
