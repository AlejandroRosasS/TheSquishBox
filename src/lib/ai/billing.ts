import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { todayLima } from "@/lib/news";
import { soles } from "@/lib/plans";
import { platformCulqi } from "@/lib/billing/culqi";
import { MIN_CHARGE, addMonth, quoteChange, round2 } from "@/lib/billing/math";
import { OPEN_MSG, applyServicePaid, chargeAttempt, fmtDate, hasOpenAttempt, notifyBilling, settings } from "@/lib/billing/server";
import { AI_MODE_LABEL, diagnosisCredit, diagnosisPending, exitFee, overageBlocks, packOf, packPrice, type AiConfig, type AiMode, type AiPackId } from "./config";
import { MISSING_0046, agentServiceId, aiConfig, aiStatus, diagnosisServiceId, loadProfile, usedSince } from "./server";

/**
 * Cobro del Asesor IA (migración 0046). Solo servidor. Usa el cobro de servicios adicionales (0043):
 * el pedido es un service_orders mensual con la tarjeta guardada de la marca en la cuenta Culqi de la empresa.
 *
 * · Contratar: cobra el primer mes al instante (sin aprobación de Shopin).
 * · Anual con pago mensual: min_months = compromiso; al terminarlo se renueva solo por otro periodo igual.
 *   Salida antes: se cobran N cuotas (o las que falten) y queda activo hasta el fin del mes pagado.
 * · Mes a mes: cancelar = no renueva; sigue activo hasta el fin del mes pagado (fecha futura). Se puede deshacer.
 * · Subir de pack: cobra hoy la diferencia prorrateada. Bajar (solo mes a mes): al próximo cobro.
 * · Exceso: se suma al cobro de renovación del mes siguiente.
 */

type Result = { ok: true; message: string } | { ok: false; message: string };

function addMonths(ymd: string, n: number) {
  let d = ymd;
  for (let i = 0; i < n; i++) d = addMonth(d);
  return d;
}

async function cardOf(db: SupabaseClient, tenantId: string) {
  const { billing } = await settings(db);
  if (!billing.enabled) return { error: "El cobro con tarjeta todavía no está activo. Escríbenos para activarte el Asesor IA." } as const;
  const k = await platformCulqi(db);
  if (!k) return { error: "El cobro con tarjeta todavía no está activo. Escríbenos para activarte el Asesor IA." } as const;
  const { data: p } = await db.from("billing_profiles").select("card_id, email, live").eq("tenant_id", tenantId).maybeSingle();
  if (!p?.card_id || p.live !== k.live) return { error: "Primero guarda una tarjeta en Ajustes › Suscripción." } as const;
  return { k, card: { cardId: p.card_id as string, email: (p.email as string) ?? "" } } as const;
}

/** Contratar un pack (cobra el primer mes). Solo dueños: lo valida la acción. */
export async function buyAgent(tenantId: string, userId: string, packId: AiPackId, mode: AiMode): Promise<Result> {
  const db = serviceClient();
  const cfg = await aiConfig(db);
  if (!cfg.enabled) return { ok: false, message: "El Asesor IA todavía no está a la venta." };
  const pack = packOf(cfg, packId);
  if (!pack) return { ok: false, message: "Ese pack no existe." };
  const sid = await agentServiceId(db);
  if (!sid) return { ok: false, message: MISSING_0046 };
  const { status } = await aiStatus(db, tenantId, cfg);
  if (status.orderId) return { ok: false, message: "Ya tienes el Asesor IA. Para cambiar de pack usa «Cambiar de pack»." };
  const c = await cardOf(db, tenantId);
  if ("error" in c) return { ok: false, message: c.error as string };
  if (await hasOpenAttempt(db, tenantId)) return { ok: false, message: OPEN_MSG };

  const today = todayLima();
  const price = packPrice(pack, mode);
  const name = `Asesor IA de SEO y GEO · ${pack.name}`;
  // Diagnóstico comprado hace pocos días: se descuenta una vez del primer mes.
  const prof = await loadProfile(db, tenantId);
  const credit = diagnosisCredit(cfg, prof.diagnosis, today, price);
  const firstCharge = round2(price - credit);
  const { data: o, error } = await db
    .from("service_orders")
    .insert({ tenant_id: tenantId, service_id: sid, name, price, billing: "monthly", min_months: mode === "annual" ? cfg.commitmentMonths : 0, included: false, status: "requested", note: AI_MODE_LABEL[mode], requested_by: userId })
    .select("id")
    .single();
  if (error) return { ok: false, message: /one_open/.test(error.message) ? "Ya tienes el Asesor IA (o un pedido en curso)." : error.message };
  const orderId = o.id as number;
  await db.from("ai_subscriptions").insert({
    order_id: orderId,
    tenant_id: tenantId,
    pack: pack.id,
    mode,
    credits: pack.credits,
    period_start: today,
    commitment_end: mode === "annual" ? addMonths(today, cfg.commitmentMonths) : null,
    overage_mode: "pause",
    overage_cap: cfg.defaultOverageCap,
  });
  const end = addMonth(today);
  const { r, paid, open } = await chargeAttempt(db, c.k, { tenantId, kind: "service", plan: null, serviceOrderId: orderId, description: `Shopin · ${name}${credit ? ` (descuento diagnóstico ${soles(credit)})` : ""}`, start: today, end, amount: firstCharge }, c.card);
  if (open) return { ok: false, message: OPEN_MSG };
  if (r.kind === "declined" || r.kind === "unknown") {
    if (r.kind === "declined") {
      await db.from("service_orders").update({ status: "cancelled", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", orderId);
      return { ok: false, message: `Tu banco rechazó el cobro: ${r.message}` };
    }
    if (credit) await db.from("ai_profiles").update({ diagnosis_credited: true }).eq("tenant_id", tenantId);
    return { ok: false, message: "Culqi no confirmó el cobro. Lo revisamos y, si se cobró, tu Asesor IA se activa solo." };
  }
  if (paid) await applyServicePaid(db, paid, r.charge);
  else await db.from("service_orders").update({ status: "active", pay_method: "card", pay_state: "ok", accepted_at: new Date().toISOString(), paid_until: end }).eq("id", orderId);
  if (credit) await db.from("ai_profiles").update({ diagnosis_credited: true }).eq("tenant_id", tenantId);
  const charged = credit ? `${soles(firstCharge)} (descontamos ${soles(credit)} de tu diagnóstico)` : soles(price);
  return {
    ok: true,
    message: mode === "annual"
      ? `Listo: activamos tu Asesor IA (pack ${pack.name}, anual). Cobramos ${charged}; desde el próximo mes son ${soles(price)} al mes hasta el ${fmtDate(addMonths(today, cfg.commitmentMonths))} y se renueva solo.`
      : `Listo: activamos tu Asesor IA (pack ${pack.name}, mes a mes). Cobramos ${charged}; se renueva solo el ${fmtDate(end)} por ${soles(price)}.`,
  };
}

/** Cambiar de pack: subir cobra hoy la diferencia prorrateada; bajar (mes a mes) aplica al próximo cobro. */
export async function changePack(tenantId: string, packId: AiPackId): Promise<Result> {
  const db = serviceClient();
  const cfg = await aiConfig(db);
  const { status: s } = await aiStatus(db, tenantId, cfg);
  if (!s.orderId || !s.mode || !s.pack) return { ok: false, message: "No tienes el Asesor IA activo." };
  const to = packOf(cfg, packId);
  const from = packOf(cfg, s.pack);
  if (!to || !from) return { ok: false, message: "Ese pack no existe." };
  if (to.id === s.pack) {
    await db.from("ai_subscriptions").update({ next_pack: null, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
    return { ok: true, message: `Sigues con el pack ${to.name}.` };
  }
  const toPrice = packPrice(to, s.mode);
  if (to.credits < s.credits) {
    if (s.mode === "annual" && s.commitmentEnd && (s.paidUntil ?? "") < s.commitmentEnd) return { ok: false, message: `En el plan anual no puedes bajar de pack hasta el ${fmtDate(s.commitmentEnd)}.` };
    await db.from("ai_subscriptions").update({ next_pack: to.id, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
    return { ok: true, message: `Listo: desde el ${s.paidUntil ? fmtDate(s.paidUntil) : "próximo cobro"} pasas al pack ${to.name} (${soles(toPrice)} al mes).` };
  }
  const q = quoteChange({ today: todayLima(), fromPrice: s.price, toPrice, paidUntil: s.paidUntil });
  if (q.amount >= MIN_CHARGE && !s.included) {
    const c = await cardOf(db, tenantId);
    if ("error" in c) return { ok: false, message: c.error as string };
    if (await hasOpenAttempt(db, tenantId)) return { ok: false, message: OPEN_MSG };
    // El cobro de la diferencia no mueve el periodo: start = end = hoy.
    const today = todayLima();
    const { r, open } = await chargeAttempt(db, c.k, { tenantId, kind: "service", plan: null, serviceOrderId: s.orderId, description: `Shopin · Asesor IA: cambio a pack ${to.name}`, start: today, end: today, amount: q.amount }, c.card);
    if (open) return { ok: false, message: OPEN_MSG };
    if (r.kind !== "paid") return { ok: false, message: r.kind === "declined" ? `Tu banco rechazó el cobro: ${r.message}` : "Culqi no confirmó el cobro. Lo revisamos y te escribimos." };
  }
  await db.from("service_orders").update({ price: s.included ? 0 : toPrice, name: `Asesor IA de SEO y GEO · ${to.name}`, updated_at: new Date().toISOString() }).eq("id", s.orderId);
  await db.from("ai_subscriptions").update({ pack: to.id, credits: to.credits, next_pack: null, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
  return { ok: true, message: `Listo: ya tienes el pack ${to.name} (${to.credits} créditos al mes)${q.amount >= MIN_CHARGE && !s.included ? `. Cobramos ${soles(q.amount)} por los días que faltan` : ""}.` };
}

/** Qué pasa al acabarse los créditos: pausar o seguir con exceso hasta un tope (soles al mes). */
export async function setOverage(tenantId: string, mode: "pause" | "continue", cap: number): Promise<Result> {
  const db = serviceClient();
  const cfg = await aiConfig(db);
  const { status: s } = await aiStatus(db, tenantId, cfg);
  if (!s.orderId) return { ok: false, message: "No tienes el Asesor IA activo." };
  const c = Math.max(0, Math.min(1000, Math.round((Number(cap) || 0) * 100) / 100));
  if (mode === "continue" && c < cfg.overagePrice) return { ok: false, message: `El tope debe ser de al menos ${soles(cfg.overagePrice)} (un bloque de ${cfg.overageBlock} créditos).` };
  await db.from("ai_subscriptions").update({ overage_mode: mode, overage_cap: c, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
  return { ok: true, message: mode === "continue" ? `Listo: al acabarse tus créditos sigues con exceso hasta ${soles(c)} al mes, que se suman a tu próximo cobro.` : "Listo: al acabarse tus créditos, el asesor se pausa hasta el próximo mes." };
}

/** Cancelar (no renovar) o deshacerlo. En el anual, dentro del compromiso, hay que usar la salida con pago. */
export async function setCancel(tenantId: string, value: boolean): Promise<Result> {
  const db = serviceClient();
  const cfg = await aiConfig(db);
  const { status: s } = await aiStatus(db, tenantId, cfg);
  if (!s.orderId) return { ok: false, message: "No tienes el Asesor IA activo." };
  if (value && s.mode === "annual" && s.commitmentEnd && (s.paidUntil ?? "") < s.commitmentEnd) {
    const fee = exitFee({ price: s.price, exitMonths: cfg.exitMonths, paidUntil: s.paidUntil, commitmentEnd: s.commitmentEnd });
    return { ok: false, message: `Tu plan anual va hasta el ${fmtDate(s.commitmentEnd)}. Para salir antes se cobran ${fee.months} cuotas (${soles(fee.amount)}): usa «Salir del plan anual».` };
  }
  await db.from("service_orders").update({ cancel_at_end: value, updated_at: new Date().toISOString() }).eq("id", s.orderId);
  if (!value) return { ok: true, message: "Listo: tu Asesor IA se seguirá renovando." };
  return { ok: true, message: s.paidUntil ? `Listo: tu Asesor IA sigue activo hasta el ${fmtDate(s.paidUntil)} y no se renovará. Puedes deshacerlo hasta esa fecha.` : "Listo: tu Asesor IA no se renovará." };
}

/** Salida anticipada del anual: cobra las cuotas de salida y deja de renovar al fin del mes pagado. */
export async function exitAnnual(tenantId: string): Promise<Result> {
  const db = serviceClient();
  const cfg = await aiConfig(db);
  const { status: s } = await aiStatus(db, tenantId, cfg);
  if (!s.orderId || s.mode !== "annual") return { ok: false, message: "No tienes un plan anual del Asesor IA." };
  const fee = exitFee({ price: s.price, exitMonths: cfg.exitMonths, paidUntil: s.paidUntil, commitmentEnd: s.commitmentEnd });
  if (fee.amount >= MIN_CHARGE && !s.included) {
    const c = await cardOf(db, tenantId);
    if ("error" in c) return { ok: false, message: c.error as string };
    if (await hasOpenAttempt(db, tenantId)) return { ok: false, message: OPEN_MSG };
    const today = todayLima();
    const { r, open } = await chargeAttempt(db, c.k, { tenantId, kind: "service", plan: null, serviceOrderId: s.orderId, description: `Shopin · Asesor IA: salida del plan anual (${fee.months} cuotas)`, start: today, end: today, amount: fee.amount }, c.card);
    if (open) return { ok: false, message: OPEN_MSG };
    if (r.kind !== "paid") return { ok: false, message: r.kind === "declined" ? `Tu banco rechazó el cobro: ${r.message}` : "Culqi no confirmó el cobro. Lo revisamos y te escribimos." };
  }
  await db.from("service_orders").update({ cancel_at_end: true, updated_at: new Date().toISOString() }).eq("id", s.orderId);
  await db.from("ai_subscriptions").update({ commitment_end: null, updated_at: new Date().toISOString() }).eq("order_id", s.orderId);
  await notifyBilling(db, tenantId, "srv_exit", `ai-exit-${s.orderId}`, "Saliste del plan anual del Asesor IA", [
    fee.amount >= MIN_CHARGE ? `Cobramos ${soles(fee.amount)} (${fee.months} cuotas) por la salida anticipada.` : "No se cobró salida.",
    s.paidUntil ? `Tu Asesor IA sigue activo hasta el ${fmtDate(s.paidUntil)}.` : "",
  ].filter(Boolean), "Ver mis servicios");
  return { ok: true, message: `Listo: saliste del plan anual${fee.amount >= MIN_CHARGE ? ` (cobramos ${soles(fee.amount)})` : ""}. Tu asesor sigue activo hasta el ${s.paidUntil ? fmtDate(s.paidUntil) : "fin del mes pagado"}.` };
}

// ─────────── Renovación (cron diario de Shopin, dentro de runServiceRenewals) ───────────

/** Monto de la renovación de un pedido del asesor: pack (o el pack nuevo si bajó) + exceso del mes que termina. */
export async function aiRenewal(db: SupabaseClient, orderId: number, until: string, cfg?: AiConfig): Promise<{ amount: number; price: number; overage: number; label: string } | null> {
  const { data: s } = await db.from("ai_subscriptions").select("tenant_id, pack, mode, credits, period_start, overage_billed_for, next_pack").eq("order_id", orderId).maybeSingle();
  if (!s) return null;
  const c = cfg ?? (await aiConfig(db));
  const next = s.next_pack ? packOf(c, s.next_pack as string) : null;
  const { data: o } = await db.from("service_orders").select("price").eq("id", orderId).maybeSingle();
  const price = next ? packPrice(next, s.mode as AiMode) : Number(o?.price ?? 0);
  let overage = 0;
  if (s.overage_billed_for !== s.period_start) {
    const used = await usedSince(db, s.tenant_id as string, s.period_start as string);
    overage = round2(overageBlocks(c, s.credits as number, used) * c.overagePrice);
  }
  return { amount: round2(price + overage), price, overage, label: `Asesor IA${overage ? ` + exceso ${soles(overage)}` : ""} · ${fmtDate(until)}` };
}

/** Después de renovar: nuevo mes de créditos, pack nuevo si bajó, exceso cobrado y compromiso anual renovado. */
export async function aiRenewed(db: SupabaseClient, orderId: number, until: string) {
  const { data: s } = await db.from("ai_subscriptions").select("period_start, next_pack, mode, commitment_end").eq("order_id", orderId).maybeSingle();
  if (!s || (s.period_start as string) >= until) return;
  const cfg = await aiConfig(db);
  const next = s.next_pack ? packOf(cfg, s.next_pack as string) : null;
  const patch: Record<string, unknown> = { period_start: until, overage_billed_for: s.period_start, next_pack: null, updated_at: new Date().toISOString() };
  if (next) {
    patch.pack = next.id;
    patch.credits = next.credits;
    await db.from("service_orders").update({ price: packPrice(next, s.mode as AiMode), name: `Asesor IA de SEO y GEO · ${next.name}` }).eq("id", orderId);
  }
  if (s.mode === "annual" && s.commitment_end && until >= (s.commitment_end as string)) patch.commitment_end = addMonths(s.commitment_end as string, cfg.commitmentMonths);
  await db.from("ai_subscriptions").update(patch).eq("order_id", orderId);
}

/** Pedidos incluidos (pilotos sin cobro): el mes de créditos se reinicia solo cada mes. */
export async function rollIncluded(today = todayLima()): Promise<number> {
  const db = serviceClient();
  const { data, error } = await db.from("ai_subscriptions").select("order_id, period_start, service_orders!inner(status, included)").eq("service_orders.included", true).eq("service_orders.status", "active");
  if (error) return 0;
  let n = 0;
  for (const r of data ?? []) {
    let start = r.period_start as string;
    while (addMonth(start) <= today) start = addMonth(start);
    if (start !== r.period_start) {
      await db.from("ai_subscriptions").update({ period_start: start, updated_at: new Date().toISOString() }).eq("order_id", r.order_id);
      n++;
    }
  }
  return n;
}

/** Shopin › Ficha: dar el asesor sin costo (pilotos) con un pack, o quitarlo. */
export async function giveIncluded(tenantId: string, actor: string, packId: AiPackId | null): Promise<Result> {
  const db = serviceClient();
  const cfg = await aiConfig(db);
  const sid = await agentServiceId(db);
  if (!sid) return { ok: false, message: MISSING_0046 };
  const { status: s } = await aiStatus(db, tenantId, cfg);
  const now = new Date().toISOString();
  if (!packId) {
    if (!s.orderId) return { ok: true, message: "La marca no tiene el Asesor IA." };
    if (!s.included) return { ok: false, message: "La marca lo paga con tarjeta: que lo cancele ella, o ciérralo en Servicios." };
    await db.from("service_orders").update({ status: "cancelled", closed_at: now, updated_at: now }).eq("id", s.orderId);
    return { ok: true, message: "Asesor IA quitado." };
  }
  const pack = packOf(cfg, packId);
  if (!pack) return { ok: false, message: "Ese pack no existe." };
  if (s.orderId) {
    if (!s.included) return { ok: false, message: "La marca ya lo paga con tarjeta." };
    await db.from("ai_subscriptions").update({ pack: pack.id, credits: pack.credits, updated_at: now }).eq("order_id", s.orderId);
    await db.from("service_orders").update({ name: `Asesor IA de SEO y GEO · ${pack.name}`, updated_at: now }).eq("id", s.orderId);
    return { ok: true, message: `Ahora tiene el pack ${pack.name} sin costo.` };
  }
  const { data: o, error } = await db
    .from("service_orders")
    .insert({ tenant_id: tenantId, service_id: sid, name: `Asesor IA de SEO y GEO · ${pack.name}`, price: 0, billing: "monthly", included: true, status: "active", pay_method: "included", accepted_at: now, requested_by: actor, admin_note: "Piloto sin costo (Shopin)." })
    .select("id")
    .single();
  if (error) return { ok: false, message: error.message };
  await db.from("ai_subscriptions").insert({ order_id: o.id, tenant_id: tenantId, pack: pack.id, mode: "monthly", credits: pack.credits, period_start: todayLima(), overage_mode: "pause", overage_cap: 0 });
  return { ok: true, message: `Listo: la marca tiene el Asesor IA (pack ${pack.name}) sin costo.` };
}

// ─────────── Diagnóstico de tienda (pago único, migración 0047) ───────────

/** Comprar el diagnóstico: cobra al instante con la tarjeta guardada y habilita la bienvenida sin pack. */
export async function buyDiagnosis(tenantId: string, userId: string): Promise<Result> {
  const db = serviceClient();
  const cfg = await aiConfig(db);
  if (!cfg.enabled || !cfg.diagnosis.enabled) return { ok: false, message: "El diagnóstico todavía no está a la venta." };
  const sid = await diagnosisServiceId(db);
  if (!sid) return { ok: false, message: "Falta correr la migración 0047_ai_diagnosis.sql en Supabase." };
  const { status } = await aiStatus(db, tenantId, cfg);
  if (status.active) return { ok: false, message: "Tu pack ya incluye la evaluación de tu tienda: úsala en «Bienvenida»." };
  const prof = await loadProfile(db, tenantId);
  // Pago único por diagnóstico: se puede volver a comprar para actualizarlo, pero no si hay uno pagado sin usar.
  if (diagnosisPending(prof)) return { ok: false, message: "Ya tienes un diagnóstico pagado sin usar: toca «Empezar la evaluación»." };
  const c = await cardOf(db, tenantId);
  if ("error" in c) return { ok: false, message: c.error as string };
  if (await hasOpenAttempt(db, tenantId)) return { ok: false, message: OPEN_MSG };

  const today = todayLima();
  const price = cfg.diagnosis.price;
  const name = "Diagnóstico de tienda con IA";
  const { data: o, error } = await db
    .from("service_orders")
    .insert({ tenant_id: tenantId, service_id: sid, name, price, billing: "once", min_months: 0, included: false, status: "requested", requested_by: userId })
    .select("id")
    .single();
  if (error) return { ok: false, message: /one_open/.test(error.message) ? "Ya tienes un diagnóstico en curso." : error.message };
  const orderId = o.id as number;
  const { r, paid, open } = await chargeAttempt(db, c.k, { tenantId, kind: "service", plan: null, serviceOrderId: orderId, description: `Shopin · ${name}`, start: today, end: today, amount: price }, c.card);
  if (open) return { ok: false, message: OPEN_MSG };
  if (r.kind === "declined") {
    await db.from("service_orders").update({ status: "cancelled", closed_at: new Date().toISOString(), updated_at: new Date().toISOString() }).eq("id", orderId);
    return { ok: false, message: `Tu banco rechazó el cobro: ${r.message}` };
  }
  if (r.kind === "unknown") return { ok: false, message: "Culqi no confirmó el cobro. Lo revisamos y, si se cobró, tu diagnóstico se activa solo." };
  if (paid) await applyServicePaid(db, paid, r.charge);
  else await aiDiagnosisPaid(db, orderId);
  const days = cfg.diagnosis.creditDays;
  return { ok: true, message: `Listo: cobramos ${soles(price)}. Toca «Empezar la evaluación» para ${prof.evaluation ? "actualizar" : "hacer"} tu diagnóstico.${days > 0 ? ` Si contratas un pack en los próximos ${days} días, te descontamos ${soles(price)} del primer mes.` : ""}` };
}

/** Cobro del diagnóstico confirmado (al instante o por webhook): habilita la bienvenida y cierra el pedido. Idempotente. */
export async function aiDiagnosisPaid(db: SupabaseClient, orderId: number): Promise<void> {
  const { data: o } = await db.from("service_orders").select("id, tenant_id, price, service_id, status").eq("id", orderId).maybeSingle();
  if (!o) return;
  const sid = await diagnosisServiceId(db);
  if (!sid || o.service_id !== sid) return;
  const now = new Date().toISOString();
  // Cada compra (primera o actualización) habilita una evaluación nueva; la misma orden no se aplica dos veces.
  const { data: p } = await db.from("ai_profiles").select("diagnosis_order_id").eq("tenant_id", o.tenant_id).maybeSingle();
  if (Number(p?.diagnosis_order_id ?? 0) !== Number(o.id)) {
    await db.from("ai_profiles").upsert({ tenant_id: o.tenant_id, diagnosis_order_id: o.id, diagnosis_paid_at: now, diagnosis_price: o.price, diagnosis_credited: false, updated_at: now });
  }
  if (o.status !== "done") await db.from("service_orders").update({ status: "done", pay_method: "card", pay_state: "ok", closed_at: now, updated_at: now }).eq("id", o.id);
}
