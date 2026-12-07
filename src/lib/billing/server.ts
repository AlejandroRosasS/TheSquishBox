import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { todayLima } from "@/lib/news";
import { PLAN_IDS, PLAN_LABEL, plansFrom, soles, usageFromRpc, type PlanId, type PlanLimits } from "@/lib/plans";
import { applyPlan } from "@/lib/shopin/planReview";
import { emailOwners } from "@/lib/team/owners";
import { cardLabel } from "@/lib/culqi/server";
import { addDays, addMonth, quoteChange, retryToday, type Quote } from "./math";
import { chargeCard, deleteCard, ensureCustomer, platformCulqi, saveCard, type Payer, type PlatformCulqi } from "./culqi";

/**
 * Cobro de planes (fase 3). Cobro propio con tarjeta guardada en la cuenta Culqi de la plataforma.
 *
 * · La marca cambia de plan en Ajustes › Suscripción: subir cobra hoy (mes completo desde Free, o la
 *   diferencia por los días que faltan si ya pagaba); bajar o pasar a Free se aplica al terminar el periodo.
 * · Cada día (cron de Shopin) se renuevan los periodos vencidos. Si el cobro falla o no hay tarjeta:
 *   gracia de N días con reintentos; al terminar, la marca vuelve a las reglas de Free (la tienda nunca se corta).
 * · Las marcas «gratis» (comped), suspendidas o de baja nunca se cobran. Todo queda apagado hasta
 *   prender platform_settings 'billing'.enabled en Shopin › Planes.
 */

export type BillingSettings = { enabled: boolean; graceDays: number; retryDays: number[] };
export const DEFAULT_BILLING: BillingSettings = { enabled: false, graceDays: 7, retryDays: [1, 3, 5] };

export function billingFrom(raw: unknown): BillingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const grace = Number(r.graceDays);
  const retry = Array.isArray(r.retryDays) ? r.retryDays.map(Number).filter((n) => Number.isInteger(n) && n > 0 && n < 60) : DEFAULT_BILLING.retryDays;
  return {
    enabled: r.enabled === true,
    graceDays: Number.isInteger(grace) && grace >= 1 && grace <= 30 ? grace : DEFAULT_BILLING.graceDays,
    retryDays: retry.length ? [...new Set(retry)].sort((a, b) => a - b) : DEFAULT_BILLING.retryDays,
  };
}

type Account = {
  tenant_id: string;
  plan: PlanId | null;
  comped: boolean | null;
  status: string;
  paid_until: string | null;
  billing_state: "none" | "active" | "grace" | "lapsed";
  grace_until: string | null;
  plan_next: PlanId | null;
  plan_next_at: string | null;
};
type Profile = { tenant_id: string; customer_id: string | null; card_id: string | null; card_brand: string | null; card_last4: string | null; email: string | null; live: boolean };

const ACCOUNT_COLS = "tenant_id, plan, comped, status, paid_until, billing_state, grace_until, plan_next, plan_next_at";

async function settings(db: SupabaseClient) {
  const { data } = await db.from("platform_settings").select("key, value").in("key", ["billing", "plans"]);
  const get = (k: string) => data?.find((r) => r.key === k)?.value;
  return { billing: billingFrom(get("billing")), plans: plansFrom(get("plans")) };
}

async function brandOf(db: SupabaseClient, tenantId: string) {
  const [{ data }, { data: doc }] = await Promise.all([
    db.from("tenants").select("slug, name").eq("id", tenantId).maybeSingle(),
    // El dominio de la tienda vive en el doc «tenant» publicado (igual que en Shopin › Marcas).
    db.from("site_docs").select("domain:body->>domain").eq("tenant_id", tenantId).eq("kind", "tenant").eq("stage", "published").maybeSingle(),
  ]);
  const domain = typeof doc?.domain === "string" && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(doc.domain) ? doc.domain : null;
  return { slug: (data?.slug as string) ?? "", name: (data?.name as string) ?? "", url: domain ? `https://${domain}/admin/ajustes#suscripcion` : "https://shopin.prep4sales.com/shopin" };
}

async function claim(db: SupabaseClient, tenantId: string, kind: string, period: string): Promise<number | null> {
  const { data, error } = await db.from("plan_notices").insert({ tenant_id: tenantId, kind, period }).select("id").maybeSingle();
  return error || !data ? null : (data.id as number);
}

/** Aviso de cobro a los dueños (una vez por tipo y clave). */
async function notifyBilling(db: SupabaseClient, tenantId: string, kind: string, key: string, subject: string, lines: string[]) {
  const id = await claim(db, tenantId, kind, key);
  if (!id) return;
  const b = await brandOf(db, tenantId);
  const m = await emailOwners(db, tenantId, b.name, `bill-${tenantId}-${kind}-${key}`, subject, lines, b.url, "Ver mi suscripción");
  await db.from("plan_notices").update({ sent_to: m.to, ok: !m.error, error: m.error }).eq("id", id);
}

const fmtDate = (ymd: string) => ymd.split("-").reverse().join("/");

async function recordCharge(
  db: SupabaseClient,
  k: PlatformCulqi,
  row: { tenantId: string; kind: "start" | "upgrade" | "renewal"; plan: PlanId; start: string; end: string; amount: number; ok: boolean; chargeId?: string; error?: string },
) {
  return db.from("billing_charges").insert({
    tenant_id: row.tenantId,
    kind: row.kind,
    plan: row.plan,
    period_start: row.start,
    period_end: row.end,
    amount: row.amount,
    status: row.ok ? "paid" : "failed",
    charge_id: row.chargeId ?? null,
    error: row.error ?? null,
    live: k.live,
  });
}

// ─────────── Autoservicio de la marca ───────────

export type QuoteView = Quote & { plan: PlanId; price: number; hasCard: boolean; card: string };

export type ChangeInput = {
  tenantId: string;
  userId: string;
  plan: PlanId;
  /** Token de Culqi Checkout: guarda una tarjeta nueva (obligatorio si no hay tarjeta y hay que cobrar). */
  token?: string;
  auth3DS?: Record<string, unknown>;
  payer?: Payer;
  ruc?: string;
  businessName?: string;
};

export type ChangeResult =
  | { ok: true; message: string }
  | { ok: false; review: true; amount: number; email: string }
  | { ok: false; message: string; needCard?: boolean };

async function loadAccount(db: SupabaseClient, tenantId: string) {
  const [{ data: a }, { data: p }] = await Promise.all([
    db.from("tenant_accounts").select(ACCOUNT_COLS).eq("tenant_id", tenantId).maybeSingle(),
    db.from("billing_profiles").select("tenant_id, customer_id, card_id, card_brand, card_last4, email, live").eq("tenant_id", tenantId).maybeSingle(),
  ]);
  return { acct: a as Account | null, profile: p as Profile | null };
}

/** Cuánto pagaría hoy por pasar a `plan` (lo muestra el pop-up antes de pedir la tarjeta). */
export async function quotePlan(tenantId: string, plan: PlanId): Promise<{ ok: true; quote: QuoteView; publicKey: string } | { ok: false; message: string }> {
  const db = serviceClient();
  const { billing, plans } = await settings(db);
  if (!billing.enabled) return { ok: false, message: "El cambio de plan con tarjeta todavía no está disponible." };
  const k = await platformCulqi(db);
  if (!k) return { ok: false, message: "El cobro con tarjeta todavía no está configurado." };
  const { acct, profile } = await loadAccount(db, tenantId);
  if (acct?.comped) return { ok: false, message: "Tu plan es sin costo: no hace falta cambiarlo." };
  const from = (acct?.plan ?? "free") as PlanId;
  const paidUntil = acct?.billing_state === "active" ? acct.paid_until : null;
  const q = quoteChange({ today: todayLima(), fromPrice: plans[from].price, toPrice: plans[plan].price, paidUntil });
  const card = profile?.card_id ? [profile.card_brand, profile.card_last4 ? `•••• ${profile.card_last4}` : ""].filter(Boolean).join(" ") : "";
  return { ok: true, quote: { ...q, plan, price: plans[plan].price, hasCard: Boolean(profile?.card_id && profile.live === k.live), card }, publicKey: k.publicKey };
}

/** Guarda (o reemplaza) la tarjeta de la marca. */
async function storeCard(db: SupabaseClient, k: PlatformCulqi, i: ChangeInput, profile: Profile | null): Promise<{ ok: true; cardId: string; email: string } | ChangeResult> {
  if (!i.token || !/^tkn_(test|live)_[A-Za-z0-9]+$/.test(i.token)) return { ok: false, message: "Agrega una tarjeta para continuar.", needCard: true };
  if (!i.payer?.email || !/@/.test(i.payer.email)) return { ok: false, message: "Falta el correo para los recibos." };
  const cust = profile?.customer_id && profile.live === k.live ? { ok: true as const, id: profile.customer_id } : await ensureCustomer(k, i.payer);
  if (!cust.ok) return { ok: false, message: cust.message };
  const card = await saveCard(k, cust.id, i.token, i.auth3DS);
  if (card.kind === "review") return { ok: false, review: true, amount: 0, email: i.payer.email };
  if (card.kind === "declined") return { ok: false, message: card.message };
  if (profile?.card_id && profile.card_id !== card.id && profile.live === k.live) await deleteCard(k, profile.card_id);
  const { error } = await db.from("billing_profiles").upsert({
    tenant_id: i.tenantId,
    live: k.live,
    customer_id: cust.id,
    card_id: card.id,
    card_brand: card.brand || null,
    card_last4: card.last4 || null,
    email: i.payer.email,
    ruc: i.ruc?.replace(/\D/g, "").slice(0, 11) || null,
    business_name: i.businessName?.trim().slice(0, 120) || null,
    updated_at: new Date().toISOString(),
    updated_by: i.userId,
  });
  if (error) return { ok: false, message: "Tu tarjeta quedó registrada en Culqi pero no pudimos guardarla. Escríbenos." };
  return { ok: true, cardId: card.id, email: i.payer.email };
}

/** Cambia el plan de la marca (o programa la baja). Lo llama /api/plan/cambiar, solo dueños. */
export async function changePlan(i: ChangeInput): Promise<ChangeResult> {
  if (!PLAN_IDS.includes(i.plan)) return { ok: false, message: "Plan inválido." };
  const db = serviceClient();
  const { billing, plans } = await settings(db);
  if (!billing.enabled) return { ok: false, message: "El cambio de plan con tarjeta todavía no está disponible." };
  const k = await platformCulqi(db);
  if (!k) return { ok: false, message: "El cobro con tarjeta todavía no está configurado." };
  const { acct, profile } = await loadAccount(db, i.tenantId);
  if (!acct) return { ok: false, message: "No encontramos tu cuenta." };
  if (acct.comped) return { ok: false, message: "Tu plan es sin costo: no hace falta cambiarlo." };
  if (acct.status === "suspended" || acct.status === "closed") return { ok: false, message: "Tu tienda no está activa. Escríbenos." };
  const today = todayLima();
  const from = (acct.plan ?? "free") as PlanId;
  const active = acct.billing_state === "active" && acct.paid_until != null && acct.paid_until > today;
  if (from === i.plan && (active || i.plan === "free")) {
    // Mismo plan: si había una baja programada, se anula.
    if (acct.plan_next) {
      await db.from("tenant_accounts").update({ plan_next: null, plan_next_at: null }).eq("tenant_id", i.tenantId);
      return { ok: true, message: `Listo: sigues en el plan ${PLAN_LABEL[from]}.` };
    }
    return { ok: false, message: `Ya estás en el plan ${PLAN_LABEL[from]}.` };
  }

  // A Free: solo si las fotos entran en el espacio de Free. Se aplica al terminar lo pagado.
  if (i.plan === "free") {
    const { data } = await db.rpc("tenant_usage", { tenant_slug: (await brandOf(db, i.tenantId)).slug });
    const u = usageFromRpc(data);
    const cap = plans.free.storageMb;
    if (u && cap != null && u.storageMb > cap) return { ok: false, message: `Para pasar a Free tus fotos deben ocupar hasta ${cap} MB (hoy ${u.storageMb} MB). Borra fotos que no uses en Fotos.` };
    if (active) {
      await db.from("tenant_accounts").update({ plan_next: "free", plan_next_at: acct.paid_until }).eq("tenant_id", i.tenantId);
      return { ok: true, message: `Listo: tu plan ${PLAN_LABEL[from]} sigue hasta el ${fmtDate(acct.paid_until!)} y después pasas a Free. No se te cobra más.` };
    }
    await applyPlan(i.tenantId, "free", plans, false, i.userId);
    await db.from("tenant_accounts").update({ billing_state: "none", grace_until: null }).eq("tenant_id", i.tenantId);
    return { ok: true, message: "Listo: tu tienda está en el plan Free." };
  }

  const q = quoteChange({ today, fromPrice: plans[from].price, toPrice: plans[i.plan].price, paidUntil: active ? acct.paid_until : null });
  if (q.kind === "downgrade") {
    await db.from("tenant_accounts").update({ plan_next: i.plan, plan_next_at: acct.paid_until }).eq("tenant_id", i.tenantId);
    return { ok: true, message: `Listo: desde el ${fmtDate(acct.paid_until!)} pasas al plan ${PLAN_LABEL[i.plan]} (${soles(plans[i.plan].price)} al mes).` };
  }

  // Subir o empezar a pagar: tarjeta nueva (si mandó token) o la guardada.
  let cardId = profile?.live === k.live ? profile?.card_id ?? null : null;
  let email = profile?.email ?? i.payer?.email ?? "";
  if (i.token) {
    const saved = await storeCard(db, k, i, profile);
    if (!("cardId" in saved)) return saved;
    cardId = saved.cardId;
    email = saved.email;
  }
  if (!cardId) return { ok: false, message: "Agrega una tarjeta para continuar.", needCard: true };

  let chargeId: string | undefined;
  let label = "";
  if (q.amount > 0) {
    const r = await chargeCard(k, {
      cardId,
      email,
      amount: q.amount,
      description: `Shopin · Plan ${PLAN_LABEL[i.plan]}`,
      metadata: { canal: "shopin-plan", tenant_id: i.tenantId, plan: i.plan, kind: q.kind, period_start: q.periodStart },
    });
    await recordCharge(db, k, { tenantId: i.tenantId, kind: q.kind, plan: i.plan, start: q.periodStart, end: q.periodEnd, amount: q.amount, ok: r.kind === "paid", chargeId: r.kind === "paid" ? r.charge.id : undefined, error: r.kind === "declined" ? `${r.code}: ${r.message}` : undefined });
    if (r.kind === "declined") return { ok: false, message: r.message };
    chargeId = r.charge.id;
    label = cardLabel(r.charge);
  }
  await applyPlan(i.tenantId, i.plan, plans, false, i.userId);
  await db.from("tenant_accounts").update({ paid_until: q.periodEnd, billing_state: "active", grace_until: null }).eq("tenant_id", i.tenantId);
  if (chargeId) {
    await notifyBilling(db, i.tenantId, "pay_ok", chargeId, `Recibo: plan ${PLAN_LABEL[i.plan]} · ${soles(q.amount)}`, [
      `Cobramos ${soles(q.amount)} (IGV incluido)${label ? ` a tu tarjeta ${label}` : ""} por el plan ${PLAN_LABEL[i.plan]}.`,
      `Cubre del ${fmtDate(q.periodStart)} al ${fmtDate(q.periodEnd)}. El próximo cobro es el ${fmtDate(q.periodEnd)} por ${soles(plans[i.plan].price)}.`,
      "Puedes cambiar de plan o de tarjeta cuando quieras en Ajustes › Suscripción.",
    ]);
  }
  return { ok: true, message: q.amount > 0 ? `¡Listo! Tu tienda ya está en el plan ${PLAN_LABEL[i.plan]}. Cobramos ${soles(q.amount)}.` : `¡Listo! Tu tienda ya está en el plan ${PLAN_LABEL[i.plan]}.` };
}

/** Cambia la tarjeta. Si la marca estaba en gracia, cobra de inmediato con la nueva. */
export async function changeCard(i: Omit<ChangeInput, "plan">): Promise<ChangeResult> {
  const db = serviceClient();
  const { billing, plans } = await settings(db);
  if (!billing.enabled) return { ok: false, message: "El cobro con tarjeta todavía no está disponible." };
  const k = await platformCulqi(db);
  if (!k) return { ok: false, message: "El cobro con tarjeta todavía no está configurado." };
  const { acct, profile } = await loadAccount(db, i.tenantId);
  const saved = await storeCard(db, k, { ...i, plan: "free" }, profile);
  if (!("cardId" in saved)) return saved;
  if (acct && (acct.billing_state === "grace" || (acct.plan && acct.plan !== "free" && !acct.comped && (!acct.paid_until || acct.paid_until <= todayLima())))) {
    const line = await renewOne(db, k, billing, plans, acct, { ...(profile ?? ({} as Profile)), card_id: saved.cardId, email: saved.email, live: k.live }, todayLima(), true);
    return { ok: true, message: `Tarjeta guardada. ${line}` };
  }
  return { ok: true, message: "Tarjeta guardada. Los próximos cobros irán a esta tarjeta." };
}

// ─────────── Cobro diario (cron de Shopin) ───────────

/** Renueva (o reintenta) el periodo de una marca. Devuelve una línea para el registro. */
async function renewOne(db: SupabaseClient, k: PlatformCulqi, billing: BillingSettings, plans: Record<PlanId, PlanLimits>, a: Account, p: Profile | null, today: string, force = false): Promise<string> {
  const plan = (a.plan ?? "free") as PlanId;
  const price = plans[plan].price;
  const inGrace = a.billing_state === "grace" && a.grace_until;
  const graceStart = inGrace ? addDays(a.grace_until!, -billing.graceDays) : today;
  if (inGrace && !force && !retryToday({ today, graceStart, retryDays: billing.retryDays })) return "en gracia (sin reintento hoy)";

  const start = !a.paid_until || inGrace || a.paid_until < today ? today : a.paid_until;
  const end = addMonth(start);
  const card = p?.card_id && p.live === k.live ? p.card_id : null;
  let error = "No hay tarjeta guardada";
  if (card && price > 0) {
    const r = await chargeCard(k, { cardId: card, email: p?.email ?? "", amount: price, description: `Shopin · Plan ${PLAN_LABEL[plan]}`, metadata: { canal: "shopin-plan", tenant_id: a.tenant_id, plan, kind: "renewal", period_start: start } });
    const ins = await recordCharge(db, k, { tenantId: a.tenant_id, kind: "renewal", plan, start, end, amount: price, ok: r.kind === "paid", chargeId: r.kind === "paid" ? r.charge.id : undefined, error: r.kind === "declined" ? `${r.code}: ${r.message}` : undefined });
    if (r.kind === "paid") {
      if (ins.error) return `cobro ${r.charge.id} hecho pero no registrado: ${ins.error.message}`;
      await db.from("tenant_accounts").update({ paid_until: end, billing_state: "active", grace_until: null, monthly_fee: price }).eq("tenant_id", a.tenant_id);
      await notifyBilling(db, a.tenant_id, "pay_ok", r.charge.id, `Recibo: plan ${PLAN_LABEL[plan]} · ${soles(price)}`, [
        `Cobramos ${soles(price)} (IGV incluido)${cardLabel(r.charge) ? ` a tu tarjeta ${cardLabel(r.charge)}` : ""} por el plan ${PLAN_LABEL[plan]}.`,
        `Cubre del ${fmtDate(start)} al ${fmtDate(end)}.`,
      ]);
      return `cobrado ${soles(price)} hasta ${end}`;
    }
    error = r.message;
  }

  // Sin cobro: empieza la gracia, sigue en gracia o vuelve a Free.
  if (!inGrace) {
    const until = addDays(today, billing.graceDays);
    await db.from("tenant_accounts").update({ billing_state: "grace", grace_until: until }).eq("tenant_id", a.tenant_id);
    await notifyBilling(db, a.tenant_id, "pay_failed", today, card ? "No pudimos cobrar tu plan" : "Agrega una tarjeta para tu plan", [
      card ? `No pudimos cobrar ${soles(price)} por tu plan ${PLAN_LABEL[plan]}: ${error}.` : `Tu tienda está en el plan ${PLAN_LABEL[plan]} (${soles(price)} al mes) y todavía no tiene tarjeta.`,
      `Tienes hasta el ${fmtDate(until)} para ${card ? "revisar tu tarjeta o cambiarla" : "agregarla"} en Ajustes › Suscripción. Volveremos a intentar el cobro en estos días.`,
      "Tu tienda y tus pedidos siguen funcionando. Si no se completa el pago, tu tienda vuelve a las reglas del plan Free.",
    ]);
    return `${card ? "rechazado" : "sin tarjeta"}: gracia hasta ${until}`;
  }
  if (today >= a.grace_until!) {
    await applyPlan(a.tenant_id, "free", plans, false);
    await db.from("tenant_accounts").update({ billing_state: "lapsed", grace_until: null, paid_until: null }).eq("tenant_id", a.tenant_id);
    await notifyBilling(db, a.tenant_id, "pay_lapsed", today, "Tu tienda volvió al plan Free", [
      `No pudimos cobrar tu plan ${PLAN_LABEL[plan]}, así que tu tienda volvió a las reglas del plan Free.`,
      "Tu tienda y tus pedidos siguen funcionando. Puedes volver a tu plan cuando quieras en Ajustes › Suscripción.",
    ]);
    return "gracia vencida: vuelve a Free";
  }
  return `reintento fallido (${error})`;
}

export type BillingLine = { slug: string; line: string };

export async function runBilling(today = todayLima()): Promise<BillingLine[]> {
  const db = serviceClient();
  const { billing, plans } = await settings(db);
  if (!billing.enabled) return [];
  const k = await platformCulqi(db);
  if (!k) return [{ slug: "-", line: "Faltan las llaves de Culqi de la plataforma" }];
  // Marcas que ya pasaron a Free (baja programada aplicada por la revisión): dejan de estar «al día».
  await db.from("tenant_accounts").update({ billing_state: "none", grace_until: null }).eq("plan", "free").in("billing_state", ["active", "grace"]);
  const { data: accts } = await db.from("tenant_accounts").select(ACCOUNT_COLS).in("plan", ["pro", "deluxe"]);
  const out: BillingLine[] = [];
  for (const a of (accts ?? []) as Account[]) {
    if (a.comped || a.status === "suspended" || a.status === "closed") continue;
    const due = !a.paid_until || a.paid_until <= today || a.billing_state === "grace";
    if (!due) continue;
    const { data: p } = await db.from("billing_profiles").select("tenant_id, customer_id, card_id, card_brand, card_last4, email, live").eq("tenant_id", a.tenant_id).maybeSingle();
    const { data: t } = await db.from("tenants").select("slug").eq("id", a.tenant_id).maybeSingle();
    out.push({ slug: (t?.slug as string) ?? a.tenant_id, line: await renewOne(db, k, billing, plans, a, p as Profile | null, today) });
  }
  return out;
}
