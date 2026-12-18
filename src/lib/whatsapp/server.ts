import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { todayLima } from "@/lib/news";
import { soles } from "@/lib/plans";
import { platformCulqi } from "@/lib/billing/culqi";
import { MIN_CHARGE, addMonth, quoteChange, round2 } from "@/lib/billing/math";
import { OPEN_MSG, applyServicePaid, chargeAttempt, fmtDate, hasOpenAttempt, notifyBilling, settings } from "@/lib/billing/server";
import { exitFee } from "@/lib/ai/config";
import {
  WA_EMPTY,
  WA_MODE_LABEL,
  waConfigFrom,
  waOverageAllowance,
  waOverageBlocks,
  waPackOf,
  waPackPrice,
  type WaConfig,
  type WaMode,
  type WaPackId,
  type WaStatus,
} from "./config";

/**
 * Paquetes de avisos por WhatsApp (migración 0049). Solo servidor.
 * El pedido es un service_orders mensual (servicio code = 'wa_alerts') con la tarjeta guardada de la marca en la
 * cuenta Culqi de la empresa, igual que el Asesor IA: se cobra, renueva, cancela y sale del anual del mismo modo.
 * El consumo son los avisos de WhatsApp entregados (alert_outbox enviados) desde el inicio del mes del paquete.
 */

type Result = { ok: true; message: string } | { ok: false; message: string };

export const MISSING_0049 = "Falta correr la migración 0049_whatsapp_packs.sql en Supabase.";
const SERVICE_NAME = "Avisos por WhatsApp";
const orderName = (packName: string) => `${SERVICE_NAME} · ${packName}`;

function addMonths(ymd: string, n: number) {
  let d = ymd;
  for (let i = 0; i < n; i++) d = addMonth(d);
  return d;
}

export async function waConfig(db: SupabaseClient = serviceClient()): Promise<WaConfig> {
  const { data } = await db.from("platform_settings").select("value").eq("key", "wa_packs").maybeSingle();
  return waConfigFrom(data?.value);
}

/** Id del servicio «Avisos por WhatsApp» en platform_services (code = 'wa_alerts'). null = falta la migración. */
export async function waServiceId(db: SupabaseClient): Promise<string | null> {
  const { data, error } = await db.from("platform_services").select("id").eq("code", "wa_alerts").maybeSingle();
  return error ? null : ((data?.id as string) ?? null);
}

/** Avisos de WhatsApp entregados desde `since` (AAAA-MM-DD, hora de Lima). */
export async function waUsedSince(db: SupabaseClient, tenantId: string, since: string): Promise<number> {
  const { count } = await db
    .from("alert_outbox")
    .select("id", { count: "exact", head: true })
    .eq("tenant_id", tenantId)
    .eq("channel", "whatsapp")
    .eq("status", "sent")
    .gte("sent_at", `${since}T05:00:00Z`);
  return count ?? 0;
}

type OrderJoin = {
  id: number;
  price: number;
  status: string;
  paid_until: string | null;
  cancel_at_end: boolean;
  included: boolean;
  wa_subscriptions: { pack: WaPackId; mode: WaMode; messages: number; period_start: string; commitment_end: string | null; overage_mode: "pause" | "continue"; overage_cap: number } | null;
};

/** Paquete abierto de la marca (en curso o en pausa) con los avisos usados del mes. */
export async function waStatus(db: SupabaseClient, tenantId: string, cfg: WaConfig): Promise<{ ready: boolean; status: WaStatus }> {
  const sid = await waServiceId(db);
  if (!sid) return { ready: false, status: WA_EMPTY };
  const { data, error } = await db
    .from("service_orders")
    .select("id, price, status, paid_until, cancel_at_end, included, wa_subscriptions(pack, mode, messages, period_start, commitment_end, overage_mode, overage_cap)")
    .eq("tenant_id", tenantId)
    .eq("service_id", sid)
    .in("status", ["active", "paused"])
    .maybeSingle();
  if (error) return { ready: false, status: WA_EMPTY };
  const o = data as unknown as OrderJoin | null;
  const s = o?.wa_subscriptions ?? null;
  if (!o || !s) return { ready: true, status: WA_EMPTY };
  const used = await waUsedSince(db, tenantId, s.period_start);
  const overageCap = Number(s.overage_cap ?? 0);
  return {
    ready: true,
    status: {
      active: o.status === "active",
      paused: o.status === "paused",
      orderId: o.id,
      pack: s.pack,
      mode: s.mode,
      price: Number(o.price),
      messages: s.messages,
      used,
      overageMode: s.overage_mode,
      overageCap,
      overageMessages: o.included ? 0 : waOverageAllowance(cfg, s.overage_mode, overageCap),
      periodStart: s.period_start,
      paidUntil: o.paid_until,
      commitmentEnd: s.commitment_end,
      cancelAtEnd: o.cancel_at_end,
      included: o.included,
    },
  };
}

export type WaState = { ready: boolean; config: WaConfig; status: WaStatus; hasCard: boolean };

/** Lo que necesita Admin › Notificaciones para mostrar o vender el paquete. */
export async function waState(tenantId: string): Promise<WaState> {
  const db = serviceClient();
  const cfg = await waConfig(db);
  const [{ ready, status }, card] = await Promise.all([
    waStatus(db, tenantId, cfg),
    db.from("billing_profiles").select("card_id").eq("tenant_id", tenantId).maybeSingle(),
  ]);
  return { ready, config: cfg, status, hasCard: Boolean(card.data?.card_id) };
}

async function cardOf(db: SupabaseClient, tenantId: string) {
  const { billing } = await settings(db);
  const off = "El cobro con tarjeta todavía no está activo. Escríbenos para activarte los avisos por WhatsApp.";
  if (!billing.enabled) return { error: off } as const;
  const k = await platformCulqi(db);
  if (!k) return { error: off } as const;
  const { data: p } = await db.from("billing_profiles").select("card_id, email, live").eq("tenant_id", tenantId).maybeSingle();
  if (!p?.card_id || p.live !== k.live) return { error: "Primero guarda una tarjeta en Ajustes › Suscripción." } as const;
  return { k, card: { cardId: p.card_id as string, email: (p.email as string) ?? "" } } as const;
}

/** Contratar un paquete (cobra el primer mes al instante). Solo dueños: lo valida la acción. */
export async function buyWa(tenantId: string, userId: string, packId: WaPackId, mode: WaMode): Promise<Result> {
  const db = serviceClient();
  const cfg = await waConfig(db);
  if (!cfg.enabled) return { ok: false, message: "Los avisos por WhatsApp todavía no están a la venta." };
  const pack = waPackOf(cfg, packId);
  if (!pack) return { ok: false, message: "Ese paquete no existe." };
  const sid = await waServiceId(db);
  if (!sid) return { ok: false, message: MISSING_0049 };
  const { status } = await waStatus(db, tenantId, cfg);
  if (status.orderId) return { ok: false, message: "Ya tienes un paquete de WhatsApp. Para cambiarlo usa «Cambiar de paquete»." };
  const c = await cardOf(db, tenantId);
  if ("error" in c) return { ok: false, message: c.error as string };
  if (await hasOpenAttempt(db, tenantId)) return { ok: false, message: OPEN_MSG };

  const today = todayLima();
  const price = waPackPrice(pack, mode);
  const name = orderName(pack.name);
  const { data: o, error } = await db
    .from("service_orders")
    .insert({ tenant_id: tenantId, service_id: sid, name, price, billing: "monthly", min_months: mode === "annual" ? cfg.commitmentMonths : 0, included: false, status: "requested", note: WA_MODE_LABEL[mode], requested_by: userId })
    .select("id")
    .single();
  if (error) return { ok: false, message: /one_open/.test(error.message) ? "Ya tienes un paquete de WhatsApp (o un pedido en curso)." : error.message };
  const orderId = o.id as number;
  await db.from("wa_subscriptions").insert({
    order_id: orderId,
    tenant_id: tenantId,
    pack: pack.id,
    mode,
    messages: pack.messages,
    period_start: today,
    commitment_end: mode === "annual" ? addMonths(today, cfg.commitmentMonths) : null,
    overage_mode: "pause",
    overage_cap: cfg.defaultOverageCap,
  });
  const end = addMonth(today);
  const { r, paid, open } = await chargeAttempt(db, c.k, { tenantId, kind: "service", plan: null, serviceOrderId: orderId, description: `Shopin · ${name}`, start: today, end, amount: price }, c.card);
  if (open) return { ok: false, message: OPEN_MSG };
  if (r.kind === "declined") {
    await db.from("service_orders").update({ status: "cancelled", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", orderId);
    return { ok: false, message: `Tu banco rechazó el cobro: ${r.message}` };
  }
  if (r.kind === "unknown") return { ok: false, message: "Culqi no confirmó el cobro. Lo revisamos y, si se cobró, tus avisos por WhatsApp se activan solos." };
  if (paid) await applyServicePaid(db, paid, r.charge);
  else await db.from("service_orders").update({ status: "active", pay_method: "card", pay_state: "ok", accepted_at: new Date().toISOString(), paid_until: end }).eq("id", orderId);
  return {
    ok: true,
    message: mode === "annual"
      ? `Listo: activamos tus avisos por WhatsApp (paquete ${pack.name}, ${pack.messages} avisos al mes, anual). Cobramos ${soles(price)}; cada mes son ${soles(price)} hasta el ${fmtDate(addMonths(today, cfg.commitmentMonths))} y se renueva solo. Prende WhatsApp y agrega los celulares que reciben los avisos.`
      : `Listo: activamos tus avisos por WhatsApp (paquete ${pack.name}, ${pack.messages} avisos al mes). Cobramos ${soles(price)}; se renueva solo el ${fmtDate(end)}. Prende WhatsApp y agrega los celulares que reciben los avisos.`,
  };
}

/** Cambiar de paquete: subir cobra hoy la diferencia prorrateada; bajar aplica al próximo cobro. */
export async function changeWaPack(tenantId: string, packId: WaPackId): Promise<Result> {
  const db = serviceClient();
  const cfg = await waConfig(db);
  const { status: s } = await waStatus(db, tenantId, cfg);
  if (!s.orderId || !s.mode || !s.pack) return { ok: false, message: "No tienes un paquete de WhatsApp activo." };
  const to = waPackOf(cfg, packId);
  if (!to) return { ok: false, message: "Ese paquete no existe." };
  if (to.id === s.pack) {
    await db.from("wa_subscriptions").update({ next_pack: null, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
    return { ok: true, message: `Sigues con el paquete ${to.name}.` };
  }
  const toPrice = waPackPrice(to, s.mode);
  if (to.messages < s.messages) {
    if (s.mode === "annual" && s.commitmentEnd && (s.paidUntil ?? "") < s.commitmentEnd) return { ok: false, message: `En el plan anual no puedes bajar de paquete hasta el ${fmtDate(s.commitmentEnd)}.` };
    await db.from("wa_subscriptions").update({ next_pack: to.id, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
    return { ok: true, message: `Listo: desde el ${s.paidUntil ? fmtDate(s.paidUntil) : "próximo cobro"} pasas al paquete ${to.name} (${soles(toPrice)} al mes).` };
  }
  const q = quoteChange({ today: todayLima(), fromPrice: s.price, toPrice, paidUntil: s.paidUntil });
  if (q.amount >= MIN_CHARGE && !s.included) {
    const c = await cardOf(db, tenantId);
    if ("error" in c) return { ok: false, message: c.error as string };
    if (await hasOpenAttempt(db, tenantId)) return { ok: false, message: OPEN_MSG };
    const today = todayLima();
    const { r, open } = await chargeAttempt(db, c.k, { tenantId, kind: "service", plan: null, serviceOrderId: s.orderId, description: `Shopin · WhatsApp: cambio a paquete ${to.name}`, start: today, end: today, amount: q.amount }, c.card);
    if (open) return { ok: false, message: OPEN_MSG };
    if (r.kind !== "paid") return { ok: false, message: r.kind === "declined" ? `Tu banco rechazó el cobro: ${r.message}` : "Culqi no confirmó el cobro. Lo revisamos y te escribimos." };
  }
  await db.from("service_orders").update({ price: s.included ? 0 : toPrice, name: orderName(to.name), updated_at: new Date().toISOString() }).eq("id", s.orderId);
  await db.from("wa_subscriptions").update({ pack: to.id, messages: to.messages, next_pack: null, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
  return { ok: true, message: `Listo: ya tienes el paquete ${to.name} (${to.messages} avisos al mes)${q.amount >= MIN_CHARGE && !s.included ? `. Cobramos ${soles(q.amount)} por los días que faltan` : ""}.` };
}

/** Qué pasa al acabarse los avisos: parar o seguir con exceso hasta un tope (soles al mes). */
export async function setWaOverage(tenantId: string, mode: "pause" | "continue", cap: number): Promise<Result> {
  const db = serviceClient();
  const cfg = await waConfig(db);
  const { status: s } = await waStatus(db, tenantId, cfg);
  if (!s.orderId) return { ok: false, message: "No tienes un paquete de WhatsApp activo." };
  const c = Math.max(0, Math.min(2000, Math.round((Number(cap) || 0) * 100) / 100));
  if (mode === "continue" && c < cfg.overagePrice) return { ok: false, message: `El tope debe ser de al menos ${soles(cfg.overagePrice)} (un bloque de ${cfg.overageBlock} avisos).` };
  await db.from("wa_subscriptions").update({ overage_mode: mode, overage_cap: c, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
  return {
    ok: true,
    message: mode === "continue"
      ? `Listo: al acabarse tus avisos sigues con exceso hasta ${soles(c)} al mes, que se suman a tu próximo cobro.`
      : "Listo: al acabarse tus avisos, WhatsApp para hasta el próximo mes (Telegram y correo siguen avisando).",
  };
}

/** Cancelar (no renovar) o deshacerlo. En el anual, dentro del compromiso, hay que usar la salida con pago. */
export async function setWaCancel(tenantId: string, value: boolean): Promise<Result> {
  const db = serviceClient();
  const cfg = await waConfig(db);
  const { status: s } = await waStatus(db, tenantId, cfg);
  if (!s.orderId) return { ok: false, message: "No tienes un paquete de WhatsApp activo." };
  if (value && s.mode === "annual" && s.commitmentEnd && (s.paidUntil ?? "") < s.commitmentEnd) {
    const fee = exitFee({ price: s.price, exitMonths: cfg.exitMonths, paidUntil: s.paidUntil, commitmentEnd: s.commitmentEnd });
    return { ok: false, message: `Tu plan anual va hasta el ${fmtDate(s.commitmentEnd)}. Para salir antes se cobran ${fee.months} cuotas (${soles(fee.amount)}): usa «Salir del plan anual».` };
  }
  await db.from("service_orders").update({ cancel_at_end: value, updated_at: new Date().toISOString() }).eq("id", s.orderId);
  if (!value) return { ok: true, message: "Listo: tu paquete de WhatsApp se seguirá renovando." };
  return { ok: true, message: s.paidUntil ? `Listo: tus avisos por WhatsApp siguen hasta el ${fmtDate(s.paidUntil)} y no se renovarán. Puedes deshacerlo hasta esa fecha.` : "Listo: tu paquete de WhatsApp no se renovará." };
}

/** Salida anticipada del anual: cobra las cuotas de salida y deja de renovar al fin del mes pagado. */
export async function exitWaAnnual(tenantId: string): Promise<Result> {
  const db = serviceClient();
  const cfg = await waConfig(db);
  const { status: s } = await waStatus(db, tenantId, cfg);
  if (!s.orderId || s.mode !== "annual") return { ok: false, message: "No tienes un plan anual de WhatsApp." };
  const fee = exitFee({ price: s.price, exitMonths: cfg.exitMonths, paidUntil: s.paidUntil, commitmentEnd: s.commitmentEnd });
  if (fee.amount >= MIN_CHARGE && !s.included) {
    const c = await cardOf(db, tenantId);
    if ("error" in c) return { ok: false, message: c.error as string };
    if (await hasOpenAttempt(db, tenantId)) return { ok: false, message: OPEN_MSG };
    const today = todayLima();
    const { r, open } = await chargeAttempt(db, c.k, { tenantId, kind: "service", plan: null, serviceOrderId: s.orderId, description: `Shopin · WhatsApp: salida del plan anual (${fee.months} cuotas)`, start: today, end: today, amount: fee.amount }, c.card);
    if (open) return { ok: false, message: OPEN_MSG };
    if (r.kind !== "paid") return { ok: false, message: r.kind === "declined" ? `Tu banco rechazó el cobro: ${r.message}` : "Culqi no confirmó el cobro. Lo revisamos y te escribimos." };
  }
  await db.from("service_orders").update({ cancel_at_end: true, updated_at: new Date().toISOString() }).eq("id", s.orderId);
  await db.from("wa_subscriptions").update({ commitment_end: null, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
  await notifyBilling(db, tenantId, "srv_exit", `wa-exit-${s.orderId}`, "Saliste del plan anual de avisos por WhatsApp", [
    fee.amount >= MIN_CHARGE ? `Cobramos ${soles(fee.amount)} (${fee.months} cuotas) por la salida anticipada.` : "No se cobró salida.",
    s.paidUntil ? `Tus avisos por WhatsApp siguen hasta el ${fmtDate(s.paidUntil)}.` : "",
  ].filter(Boolean), "Ver mis servicios");
  return { ok: true, message: `Listo: saliste del plan anual${fee.amount >= MIN_CHARGE ? ` (cobramos ${soles(fee.amount)})` : ""}. Tus avisos siguen hasta el ${s.paidUntil ? fmtDate(s.paidUntil) : "fin del mes pagado"}.` };
}

// ─────────── Renovación (cron diario de Shopin, dentro de runServiceRenewals) ───────────

/** Monto de la renovación de un paquete: precio (o el del paquete nuevo si bajó) + exceso del mes que termina. null = no es de WhatsApp. */
export async function waRenewal(db: SupabaseClient, orderId: number, until: string): Promise<{ amount: number; price: number; overage: number; label: string } | null> {
  const { data: s, error } = await db.from("wa_subscriptions").select("tenant_id, pack, mode, messages, period_start, overage_billed_for, next_pack").eq("order_id", orderId).maybeSingle();
  if (error || !s) return null;
  const cfg = await waConfig(db);
  const next = s.next_pack ? waPackOf(cfg, s.next_pack as string) : null;
  const { data: o } = await db.from("service_orders").select("price").eq("id", orderId).maybeSingle();
  const price = next ? waPackPrice(next, s.mode as WaMode) : Number(o?.price ?? 0);
  let overage = 0;
  if (s.overage_billed_for !== s.period_start) {
    const used = await waUsedSince(db, s.tenant_id as string, s.period_start as string);
    overage = round2(waOverageBlocks(cfg, s.messages as number, used) * cfg.overagePrice);
  }
  return { amount: round2(price + overage), price, overage, label: `${SERVICE_NAME}${overage ? ` + exceso ${soles(overage)}` : ""} · ${fmtDate(until)}` };
}

/** Después de renovar: nuevo mes de avisos, paquete nuevo si bajó, exceso cobrado y compromiso anual renovado. Idempotente. */
export async function waRenewed(db: SupabaseClient, orderId: number, until: string) {
  const { data: s, error } = await db.from("wa_subscriptions").select("period_start, next_pack, mode, commitment_end").eq("order_id", orderId).maybeSingle();
  if (error || !s || (s.period_start as string) >= until) return;
  const cfg = await waConfig(db);
  const next = s.next_pack ? waPackOf(cfg, s.next_pack as string) : null;
  const patch: Record<string, unknown> = { period_start: until, overage_billed_for: s.period_start, next_pack: null, updated_at: new Date().toISOString() };
  if (next) {
    patch.pack = next.id;
    patch.messages = next.messages;
    await db.from("service_orders").update({ price: waPackPrice(next, s.mode as WaMode), name: orderName(next.name) }).eq("id", orderId);
  }
  if (s.mode === "annual" && s.commitment_end && until >= (s.commitment_end as string)) patch.commitment_end = addMonths(s.commitment_end as string, cfg.commitmentMonths);
  await db.from("wa_subscriptions").update(patch).eq("order_id", orderId);
}

/** Paquetes sin costo (pilotos): el mes de avisos se reinicia solo cada mes. */
export async function rollIncludedWa(today = todayLima()): Promise<number> {
  const db = serviceClient();
  const { data, error } = await db.from("wa_subscriptions").select("order_id, period_start, service_orders!inner(status, included)").eq("service_orders.included", true).eq("service_orders.status", "active");
  if (error) return 0;
  let n = 0;
  for (const r of data ?? []) {
    let start = r.period_start as string;
    while (addMonth(start) <= today) start = addMonth(start);
    if (start !== r.period_start) {
      await db.from("wa_subscriptions").update({ period_start: start, updated_at: new Date().toISOString() }).eq("order_id", r.order_id);
      n++;
    }
  }
  return n;
}

/** Shopin › WhatsApp: dar un paquete sin costo (pilotos), o quitarlo. */
export async function giveIncludedWa(tenantId: string, actor: string, packId: WaPackId | null): Promise<Result> {
  const db = serviceClient();
  const cfg = await waConfig(db);
  const sid = await waServiceId(db);
  if (!sid) return { ok: false, message: MISSING_0049 };
  const { status: s } = await waStatus(db, tenantId, cfg);
  const now = new Date().toISOString();
  if (!packId) {
    if (!s.orderId) return { ok: true, message: "La marca no tiene paquete de WhatsApp." };
    if (!s.included) return { ok: false, message: "La marca lo paga con tarjeta: que lo cancele ella, o ciérralo en Servicios." };
    await db.from("service_orders").update({ status: "cancelled", closed_at: now, updated_at: now }).eq("id", s.orderId);
    return { ok: true, message: "Paquete de WhatsApp quitado." };
  }
  const pack = waPackOf(cfg, packId);
  if (!pack) return { ok: false, message: "Ese paquete no existe." };
  if (s.orderId) {
    if (!s.included) return { ok: false, message: "La marca ya lo paga con tarjeta." };
    await db.from("wa_subscriptions").update({ pack: pack.id, messages: pack.messages, updated_at: now }).eq("order_id", s.orderId);
    await db.from("service_orders").update({ name: orderName(pack.name), updated_at: now }).eq("id", s.orderId);
    return { ok: true, message: `Ahora tiene el paquete ${pack.name} sin costo.` };
  }
  const { data: o, error } = await db
    .from("service_orders")
    .insert({ tenant_id: tenantId, service_id: sid, name: orderName(pack.name), price: 0, billing: "monthly", included: true, status: "active", pay_method: "included", accepted_at: now, requested_by: actor, admin_note: "Piloto sin costo (Shopin)." })
    .select("id")
    .single();
  if (error) return { ok: false, message: error.message };
  await db.from("wa_subscriptions").insert({ order_id: o.id, tenant_id: tenantId, pack: pack.id, mode: "monthly", messages: pack.messages, period_start: todayLima(), overage_mode: "pause", overage_cap: 0 });
  return { ok: true, message: `Listo: la marca tiene el paquete ${pack.name} de WhatsApp sin costo.` };
}

// ─────────── Consumo por marca (Shopin › WhatsApp) ───────────

export type WaUsageRow = { slug: string; name: string; pack: WaPackId | null; mode: WaMode | null; price: number; included: boolean; messages: number; used: number; month: number };

/** Avisos entregados por marca este mes calendario (lo que factura Meta) y el paquete de cada una. */
export async function waUsageByBrand(month: string): Promise<{ ready: boolean; rows: WaUsageRow[] }> {
  const db = serviceClient();
  const cfg = await waConfig(db);
  if (!(await waServiceId(db))) return { ready: false, rows: [] };
  const { data } = await db.from("alert_outbox").select("tenant_id").eq("channel", "whatsapp").eq("status", "sent").gte("sent_at", `${month}-01T05:00:00Z`);
  const sent = new Map<string, number>();
  for (const r of data ?? []) sent.set(r.tenant_id as string, (sent.get(r.tenant_id as string) ?? 0) + 1);
  const { data: tenants } = await db.from("tenants").select("id, slug, name");
  const rows: WaUsageRow[] = [];
  for (const t of tenants ?? []) {
    const { status } = await waStatus(db, t.id as string, cfg);
    const m = sent.get(t.id as string) ?? 0;
    if (!status.orderId && !m) continue;
    rows.push({ slug: t.slug as string, name: t.name as string, pack: status.pack, mode: status.mode, price: status.price, included: status.included, messages: status.messages, used: status.used, month: m });
  }
  return { ready: true, rows: rows.sort((a, b) => b.month - a.month) };
}
