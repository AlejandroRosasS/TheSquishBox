import { DEMO_MSG, inDemo } from "@/lib/demo";
import { notifyProduct } from "./notify";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { todayLima } from "@/lib/news";
import { overageFrom, overageText, PLAN_IDS, PLAN_LABEL, plansFrom, soles, usageFromRpc, type PlanId, type PlanLimits } from "@/lib/plans";
import { applyPlan } from "@/lib/shopin/planReview";
import { emailOwners } from "@/lib/team/owners";
import { cardLabel } from "@/lib/culqi/server";
import { addDays, addMonth, quoteChange, retryToday, type Quote } from "./math";
import { chargeCard, deleteCard, ensureCustomer, getPlatformCharge, platformCulqi, saveCard, type Payer, type PlanCharge, type PlatformCulqi } from "./culqi";
import { chargeSucceeded, type CulqiCharge } from "@/lib/culqi/server";
import { confirmPaid, type Paid } from "@/lib/invoicing/server";
import { normalizeReceipt, type ReceiptData } from "@/lib/invoicing/rules";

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

export async function settings(db: SupabaseClient) {
  const { data } = await db.from("platform_settings").select("key, value").in("key", ["billing", "plans", "overage"]);
  const get = (k: string) => data?.find((r) => r.key === k)?.value;
  return { billing: billingFrom(get("billing")), plans: plansFrom(get("plans")), overage: overageFrom(get("overage")) };
}

export async function brandOf(db: SupabaseClient, tenantId: string) {
  const [{ data }, { data: doc }] = await Promise.all([
    db.from("tenants").select("slug, name").eq("id", tenantId).maybeSingle(),
    // El dominio de la tienda vive en el doc «tenant» publicado (igual que en Shopin › Marcas).
    db.from("site_docs").select("domain:body->>domain").eq("tenant_id", tenantId).eq("kind", "tenant").eq("stage", "published").maybeSingle(),
  ]);
  const domain = typeof doc?.domain === "string" && /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(doc.domain) ? doc.domain : null;
  return { slug: (data?.slug as string) ?? "", name: (data?.name as string) ?? "", url: domain ? `https://${domain}/admin/ajustes#suscripcion` : "https://shopin.prep4sales.com/app" };
}

async function claim(db: SupabaseClient, tenantId: string, kind: string, period: string): Promise<number | null> {
  const { data, error } = await db.from("plan_notices").insert({ tenant_id: tenantId, kind, period }).select("id").maybeSingle();
  return error || !data ? null : (data.id as number);
}

/** Aviso de cobro a los dueños (una vez por tipo y clave). */
export async function notifyBilling(db: SupabaseClient, tenantId: string, kind: string, key: string, subject: string, lines: string[], button = "Ver mi suscripción") {
  const id = await claim(db, tenantId, kind, key);
  if (!id) return;
  const b = await brandOf(db, tenantId);
  // Lo cobra Prep4Sales: el correo sale a nombre de Shopin y dice de qué tienda es el plan.
  const m = await emailOwners(db, tenantId, b.name, `bill-${tenantId}-${kind}-${key}`, subject, [`Tienda: ${b.name}.`, ...lines], b.url, button, true);
  await db.from("plan_notices").update({ sent_to: m.to, ok: !m.error, error: m.error }).eq("id", id);
}

export const fmtDate = (ymd: string) => ymd.split("-").reverse().join("/");

/**
 * Intento de cobro: se guarda ANTES de llamar a Culqi (status 'processing') y su id va en la metadata
 * del cargo. Así, si Culqi no responde, el intento queda «por confirmar» y no se vuelve a cobrar
 * (índice billing_charges_one_open) hasta revisarlo en Shopin › Cobros o hasta que llegue el webhook.
 */
export type AttemptRow = {
  tenantId: string;
  kind: "start" | "upgrade" | "renewal" | "service";
  /** Plan cobrado; null en los servicios adicionales. */
  plan: PlanId | null;
  start: string;
  end: string;
  amount: number;
  /** Solo servicios: el pedido (service_orders) y el texto del cargo en Culqi. */
  serviceOrderId?: number;
  description?: string;
};

async function openAttempt(db: SupabaseClient, k: PlatformCulqi, row: AttemptRow): Promise<{ id: number } | { open: true } | { error: string }> {
  const { data, error } = await db
    .from("billing_charges")
    .insert({ tenant_id: row.tenantId, kind: row.kind, plan: row.plan, service_order_id: row.serviceOrderId ?? null, period_start: row.start, period_end: row.end, amount: row.amount, status: "processing", live: k.live })
    .select("id")
    .single();
  if (error) return /one_open/.test(error.message) ? { open: true } : { error: error.message };
  return { id: data.id as number };
}

export async function hasOpenAttempt(db: SupabaseClient, tenantId: string): Promise<boolean> {
  const { data } = await db.from("billing_charges").select("id").eq("tenant_id", tenantId).eq("status", "processing").limit(1);
  return Boolean(data?.length);
}

export const OPEN_MSG = "Tenemos un cobro tuyo por confirmar con Culqi. No lo intentes de nuevo: lo revisamos y te escribimos.";

/** Cobra un intento y deja el resultado. Si se pagó, crea el comprobante pendiente (billing_charge_paid). */
export async function chargeAttempt(db: SupabaseClient, k: PlatformCulqi, row: AttemptRow, card: { cardId: string; email: string }): Promise<{ r: PlanCharge; attempt?: number; paid?: Paid; open?: boolean }> {
  // Red de seguridad: ningún cobro (plan, servicio, IA, WhatsApp) a una marca en demo.
  if (await inDemo(db, row.tenantId)) return { r: { kind: "declined", code: "DEMO", message: DEMO_MSG } };
  const a = await openAttempt(db, k, row);
  if ("open" in a) return { r: { kind: "unknown", message: OPEN_MSG }, open: true };
  if ("error" in a) return { r: { kind: "declined", code: "DB", message: "No pudimos registrar el cobro. Intenta de nuevo en unos minutos." } };
  const r = await chargeCard(k, {
    cardId: card.cardId,
    email: card.email,
    amount: row.amount,
    description: row.description ?? `Shopin · Plan ${PLAN_LABEL[row.plan ?? "pro"]}`,
    metadata: {
      canal: row.kind === "service" ? SERVICE_CANAL : "shopin-plan",
      attempt: String(a.id),
      tenant_id: row.tenantId,
      plan: row.plan ?? "",
      ...(row.serviceOrderId ? { service_order: String(row.serviceOrderId) } : {}),
      kind: row.kind,
      period_start: row.start,
      period_end: row.end,
    },
  });
  if (r.kind === "declined") {
    await db.from("billing_charges").update({ status: "failed", error: `${r.code}: ${r.message}`.slice(0, 300) }).eq("id", a.id).eq("status", "processing");
    return { r, attempt: a.id };
  }
  if (r.kind === "unknown") {
    // Queda «processing»: puede haberse cobrado. Se resuelve con el webhook o en Shopin › Cobros.
    await db.from("billing_charges").update({ error: `Sin confirmar: ${r.message}`.slice(0, 300) }).eq("id", a.id).eq("status", "processing");
    console.error(`[cobros] intento ${a.id} sin confirmar: ${r.message}`);
    return { r, attempt: a.id };
  }
  try {
    return { r, attempt: a.id, paid: await confirmPaid(db, a.id, r.charge.id, row.amount) };
  } catch (e) {
    // El cobro SÍ se hizo: se avisa en los logs y el intento queda para revisar en Shopin › Cobros.
    console.error(`[cobros] cobro ${r.charge.id} hecho pero no registrado (intento ${a.id}):`, e instanceof Error ? e.message : e);
    await db.from("billing_charges").update({ error: `Cobrado ${r.charge.id}, falta registrar` }).eq("id", a.id).eq("status", "processing");
    return { r, attempt: a.id };
  }
}

/**
 * Aplica un cobro confirmado por otra vía (webhook o revisión en Shopin): plan, pagado hasta y recibo.
 * Idempotente: si la cuenta ya cubre ese periodo no cambia nada.
 */
async function applyPaid(db: SupabaseClient, p: Paid, charge?: CulqiCharge) {
  if (p.kind === "service") return applyServicePaid(db, p, charge);
  const tenantId = p.tenant_id;
  const plan = p.plan as PlanId | null;
  if (!tenantId || !plan || !PLAN_IDS.includes(plan)) return; // no es un plan de una marca de Shopin
  const { plans } = await settings(db);
  const { acct } = await loadAccount(db, tenantId);
  if (!acct || (acct.paid_until && acct.paid_until >= p.period_end)) return;
  await applyPlan(tenantId, plan, plans, false);
  await db.from("tenant_accounts").update({ paid_until: p.period_end, billing_state: "active", grace_until: null, ...(p.kind === "renewal" ? { monthly_fee: p.amount } : {}) }).eq("tenant_id", tenantId);
  const label = charge ? cardLabel(charge) : "";
  await notifyBilling(db, tenantId, "pay_ok", charge?.id ?? `attempt-${p.invoice_id}`, `Recibo: plan ${PLAN_LABEL[plan]} · ${soles(Number(p.amount))}`, [
    `Cobramos ${soles(Number(p.amount))} (IGV incluido)${label ? ` a tu tarjeta ${label}` : ""} por el plan ${PLAN_LABEL[plan]}.`,
    `Cubre del ${fmtDate(p.period_start)} al ${fmtDate(p.period_end)}.`,
  ]);
}

/** metadata.canal de los cargos de servicios adicionales (los de planes llevan «shopin-plan»). */
export const SERVICE_CANAL = "shopin-servicio";

/**
 * Cobro de un servicio adicional confirmado (al aceptarlo, al renovarlo, por webhook o revisión en Shopin):
 * el pedido queda en curso y cubierto hasta el fin del periodo. Idempotente.
 */
export async function applyServicePaid(db: SupabaseClient, p: Paid, charge?: CulqiCharge) {
  if (!p.service_order_id) return;
  const { data: o } = await db.from("service_orders").select("id, tenant_id, name, billing, status, paid_until").eq("id", p.service_order_id).maybeSingle();
  if (!o) return;
  const recurring = o.billing !== "once";
  // Asesor IA: un cobro de renovación abre un mes nuevo de créditos (idempotente; los cobros sueltos no tienen periodo).
  if (recurring && p.period_end > p.period_start) {
    const { aiRenewed } = await import("@/lib/ai/billing");
    await aiRenewed(db, o.id as number, p.period_start).catch(() => {});
    // Paquete de avisos por WhatsApp: mismo caso, con avisos en vez de créditos.
    const { waRenewed } = await import("@/lib/whatsapp/server");
    await waRenewed(db, o.id as number, p.period_start).catch(() => {});
  }
  if (recurring && o.paid_until && o.paid_until >= p.period_end && o.status === "active") return;
  const now = new Date().toISOString();
  await db
    .from("service_orders")
    .update({
      status: o.status === "requested" || o.status === "paused" ? "active" : o.status,
      pay_method: "card",
      pay_state: "ok",
      ...(recurring ? { paid_until: p.period_end } : {}),
      ...(o.status === "requested" ? { accepted_at: now } : {}),
      updated_at: now,
    })
    .eq("id", o.id);
  // Diagnóstico de tienda del Asesor IA (pago único): habilita la bienvenida y cierra el pedido.
  if (!recurring) {
    const { aiDiagnosisPaid } = await import("@/lib/ai/billing");
    await aiDiagnosisPaid(db, o.id as number).catch(() => {});
  }
  const label = charge ? cardLabel(charge) : "";
  await notifyBilling(db, o.tenant_id, "srv_paid", charge?.id ?? `attempt-${p.invoice_id}`, `Recibo: ${o.name} · ${soles(Number(p.amount))}`, [
    `Cobramos ${soles(Number(p.amount))} (IGV incluido)${label ? ` a tu tarjeta ${label}` : ""} por el servicio «${o.name}».`,
    recurring ? `Cubre del ${fmtDate(p.period_start)} al ${fmtDate(p.period_end)}. Se renueva solo ese día.` : "Ya estamos trabajando en él: verás cada avance en Ajustes › Suscripción › Servicios.",
  ], "Ver mis servicios");
}

/**
 * Un cargo de la cuenta de la plataforma que confirma Culqi (webhook) o que alguien revisó en Shopin.
 * Solo acepta cargos de planes (metadata canal = <producto>-plan: shopin-plan, qoti-plan, …) con su intento, aprobados y en la
 * moneda del intento (soles en Shopin; soles o dólares en los productos del hub).
 */
export async function settleCharge(db: SupabaseClient, chargeId: string, actor: string | null = null, note: string | null = null): Promise<{ ok: true; paid: Paid } | { ok: false; message: string }> {
  const k = await platformCulqi(db);
  if (!k) return { ok: false, message: "Faltan las llaves de Culqi de la empresa." };
  const charge = await getPlatformCharge(k, chargeId.trim());
  if (!charge) return { ok: false, message: "Culqi no encuentra ese cobro en la cuenta de la empresa." };
  // canal: shopin-servicio (servicios adicionales) o <producto>-plan: shopin-plan (marcas de Shopin) o el de
  // otro producto del hub (qoti-plan, …).
  const rawCanal = charge.metadata?.canal ?? "";
  const canal = rawCanal === SERVICE_CANAL ? [rawCanal, "shopin"] : /^([a-z][a-z0-9-]{1,30})-plan$/.exec(rawCanal);
  if (!canal || !/^\d+$/.test(charge.metadata?.attempt ?? "")) return { ok: false, message: "Ese cobro no es de un plan ni de un servicio de Prep4Sales." };
  const product = canal[1];
  const attempt = Number(charge.metadata?.attempt);
  if (!chargeSucceeded(charge)) return { ok: false, message: "Culqi dice que ese cobro no se aprobó." };
  if ((charge.amount_refunded ?? 0) > 0) return { ok: false, message: "Ese cobro tiene una devolución: revísalo a mano." };
  const { data: row } = await db.from("billing_charges").select("*").eq("id", attempt).maybeSingle();
  if (!row || (row.product ?? "shopin") !== product) return { ok: false, message: "El intento del cobro no corresponde a ese producto." };
  // La moneda de Culqi tiene que ser la del intento (antes de 0056 no hay columna: soles).
  const currency = charge.currency_code ?? charge.currency ?? "PEN";
  const expected = (row.currency as string | undefined) ?? "PEN";
  if (currency !== expected) return { ok: false, message: `El cobro está en ${currency} y el intento en ${expected}.` };
  try {
    const paid = await confirmPaid(db, attempt, charge.id, charge.amount / 100, actor, note, row.currency ? currency : undefined);
    // Solo Shopin aplica el plan aquí; a los otros productos se les avisa (si tienen notify_url) y además pueden consultar.
    if (product === "shopin") await applyPaid(db, paid, charge);
    else if (paid.transitioned) await notifyProduct(db, product, { event: "charge.paid", attempt, chargeId: charge.id, invoiceId: paid.invoice_id });
    return { ok: true, paid };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "No se pudo registrar." };
  }
}

/** Shopin › Cobros: «Culqi no lo cobró» (revisado en CulqiPanel). Libera el intento para volver a cobrar. */
export async function voidAttempt(db: SupabaseClient, attempt: number, actor: string, note: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const { data, error } = await db
    .from("billing_charges")
    .update({ status: "void", resolved_by: actor, resolved_note: note.slice(0, 300) })
    .eq("id", attempt)
    .eq("status", "processing")
    .select("id");
  if (error) return { ok: false, message: error.message };
  if (!data?.length) return { ok: false, message: "Ese intento ya no está por confirmar." };
  const { data: row } = await db.from("billing_charges").select("product").eq("id", attempt).maybeSingle();
  if (row?.product && row.product !== "shopin") await notifyProduct(db, row.product as string, { event: "charge.void", attempt });
  return { ok: true };
}

// ─────────── Autoservicio de la marca ───────────

export type QuoteView = Quote & { plan: PlanId; price: number; hasCard: boolean; card: string; /** Precios de exceso del plan (null en Free). */ overage: string | null };

export type ChangeInput = {
  tenantId: string;
  userId: string;
  plan: PlanId;
  /** Token de Culqi Checkout: guarda una tarjeta nueva (obligatorio si no hay tarjeta y hay que cobrar). */
  token?: string;
  auth3DS?: Record<string, unknown>;
  payer?: Payer;
  /** Datos del comprobante (boleta o factura). Si no viene, se usa lo que ya estaba guardado. */
  receipt?: Partial<ReceiptData>;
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
  const { billing, plans, overage } = await settings(db);
  if (!billing.enabled) return { ok: false, message: "El cambio de plan con tarjeta todavía no está disponible." };
  const k = await platformCulqi(db);
  if (!k) return { ok: false, message: "El cobro con tarjeta todavía no está configurado." };
  const { acct, profile } = await loadAccount(db, tenantId);
  if (acct?.status === "pilot") return { ok: false, message: DEMO_MSG };
  if (acct?.comped) return { ok: false, message: "Tu plan es sin costo: no hace falta cambiarlo." };
  const from = (acct?.plan ?? "free") as PlanId;
  const paidUntil = acct?.billing_state === "active" ? acct.paid_until : null;
  const q = quoteChange({ today: todayLima(), fromPrice: plans[from].price, toPrice: plans[plan].price, paidUntil });
  const card = profile?.card_id ? [profile.card_brand, profile.card_last4 ? `•••• ${profile.card_last4}` : ""].filter(Boolean).join(" ") : "";
  return { ok: true, quote: { ...q, plan, price: plans[plan].price, hasCard: Boolean(profile?.card_id && profile.live === k.live), card, overage: overageText(plan, plans[plan], overage) }, publicKey: k.publicKey };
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
    updated_at: new Date().toISOString(),
    updated_by: i.userId,
  });
  if (error) return { ok: false, message: "Tu tarjeta quedó registrada en Culqi pero no pudimos guardarla. Escríbenos." };
  return { ok: true, cardId: card.id, email: i.payer.email };
}

/** Guarda los datos del comprobante en el perfil de cobro (se copian a cada comprobante al pagar). */
export async function saveReceipt(db: SupabaseClient, tenantId: string, userId: string, raw: Partial<ReceiptData> | undefined): Promise<string | null> {
  if (!raw) return null;
  const r = normalizeReceipt(raw);
  if (typeof r === "string") return r;
  const { error } = await db.from("billing_profiles").upsert({
    tenant_id: tenantId,
    receipt_type: r.type,
    receipt_doc_type: r.docType,
    receipt_doc: r.doc || null,
    receipt_name: r.name || null,
    receipt_address: r.address || null,
    // Columnas de antes (0032): el RUC y la razón social, solo si es factura.
    ruc: r.type === "factura" ? r.doc : null,
    business_name: r.type === "factura" ? r.name : null,
    updated_at: new Date().toISOString(),
    updated_by: userId,
  });
  return error ? (/receipt_/.test(error.message) ? "Falta correr la migración 0035 en Supabase." : "No pudimos guardar los datos del comprobante.") : null;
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
  if (acct.status === "pilot") return { ok: false, message: DEMO_MSG };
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

  // Subir o empezar a pagar: primero los datos del comprobante, luego tarjeta nueva (si mandó token) o la guardada.
  const receiptErr = await saveReceipt(db, i.tenantId, i.userId, i.receipt);
  if (receiptErr) return { ok: false, message: receiptErr };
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
    const { r, open } = await chargeAttempt(db, k, { tenantId: i.tenantId, kind: q.kind as AttemptRow["kind"], plan: i.plan, start: q.periodStart, end: q.periodEnd, amount: q.amount }, { cardId, email });
    if (open) return { ok: false, message: OPEN_MSG };
    if (r.kind === "unknown") return { ok: false, message: "Culqi no nos confirmó el cobro. No lo intentes de nuevo: lo revisamos y te escribimos. Si se cobró, tu plan se activa solo." };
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
  const receiptErr = await saveReceipt(db, i.tenantId, i.userId, i.receipt);
  if (receiptErr) return { ok: false, message: receiptErr };
  const saved = await storeCard(db, k, { ...i, plan: "free" }, profile);
  if (!("cardId" in saved)) return saved;
  if (acct && acct.status !== "pilot" && (acct.billing_state === "grace" || (acct.plan && acct.plan !== "free" && !acct.comped && (!acct.paid_until || acct.paid_until <= todayLima())))) {
    const line = await renewOne(db, k, billing, plans, acct, { ...(profile ?? ({} as Profile)), card_id: saved.cardId, email: saved.email, live: k.live }, todayLima(), true);
    return { ok: true, message: `Tarjeta guardada. ${line}` };
  }
  return { ok: true, message: "Tarjeta guardada. Los próximos cobros irán a esta tarjeta." };
}

export { DEMO_MSG, inDemo };

// ─────────── Cobro diario (cron de Shopin) ───────────

/** Renueva (o reintenta) el periodo de una marca. Devuelve una línea para el registro. */
/**
 * Lo que se suma a la renovación: mediciones extra de enlaces (DataForSEO, migración 0041) y exceso de los
 * meses cerrados del plan (visitas, correos, video; migración 0055). Sin las migraciones no hay ninguno.
 */
type Extras = { links: number[]; overages: number[]; linksTotal: number; overageTotal: number; overageMonths: string[]; total: number };
async function pendingExtras(db: SupabaseClient, tenantId: string): Promise<Extras> {
  const [l, o] = await Promise.all([
    db.from("seo_links_usage").select("id, fee_pen").eq("tenant_id", tenantId).is("billed_at", null).gt("fee_pen", 0),
    db.from("plan_overages").select("id, period, fee_pen").eq("tenant_id", tenantId).is("billed_at", null).gt("fee_pen", 0).order("period"),
  ]);
  const links = l.error ? [] : (l.data ?? []);
  const overs = o.error ? [] : (o.data ?? []);
  const sum = (rows: { fee_pen: unknown }[]) => Math.round(rows.reduce((s, d) => s + Number(d.fee_pen || 0), 0) * 100) / 100;
  const linksTotal = sum(links);
  const overageTotal = sum(overs);
  return {
    links: links.map((d) => d.id as number),
    overages: overs.map((d) => d.id as number),
    linksTotal,
    overageTotal,
    overageMonths: overs.map((d) => d.period as string),
    total: Math.round((linksTotal + overageTotal) * 100) / 100,
  };
}

const monthLabel = (ym: string) => new Intl.DateTimeFormat("es-PE", { month: "long", timeZone: "UTC" }).format(new Date(`${ym}-15T12:00:00Z`));

/** «por el plan Pro (S/ 19.90), el exceso de noviembre (S/ 4.50) y 2 mediciones extra de enlaces (S/ 6.00)». */
function chargeParts(planLabel: string, price: number, x: Extras): string {
  if (!x.total) return `por el plan ${planLabel}`;
  const parts = [`el plan ${planLabel} (${soles(price)})`];
  if (x.overages.length) parts.push(`el exceso de ${x.overageMonths.map(monthLabel).join(" y ")} (${soles(x.overageTotal)})`);
  if (x.links.length) parts.push(`${x.links.length} ${x.links.length === 1 ? "medición extra" : "mediciones extra"} de enlaces (${soles(x.linksTotal)})`);
  return `por ${parts.slice(0, -1).join(", ")} y ${parts[parts.length - 1]}`;
}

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
  // Un cobro anterior sin confirmar: no se vuelve a cobrar ni se cuenta como rechazo hasta revisarlo.
  if (await hasOpenAttempt(db, a.tenant_id)) return "cobro por confirmar: revisar en Shopin › Cobros";
  // Mediciones extra de enlaces (DataForSEO) pendientes: se suman a esta renovación.
  const extras = await pendingExtras(db, a.tenant_id);
  const amount = Math.round((price + extras.total) * 100) / 100;
  if (card && price > 0) {
    const { r, paid, open } = await chargeAttempt(db, k, { tenantId: a.tenant_id, kind: "renewal", plan, start, end, amount }, { cardId: card, email: p?.email ?? "" });
    if (r.kind === "unknown") return `${open ? "" : "sin confirmar: "}${r.message} · revisar en Shopin › Cobros`;
    if (r.kind === "paid") {
      // El cobro se hizo: el plan se extiende igual. Si no se pudo registrar, el intento queda en Shopin › Cobros.
      await db.from("tenant_accounts").update({ paid_until: end, billing_state: "active", grace_until: null, monthly_fee: price }).eq("tenant_id", a.tenant_id);
      const billedAt = new Date().toISOString();
      if (extras.links.length) await db.from("seo_links_usage").update({ billed_at: billedAt }).in("id", extras.links);
      if (extras.overages.length) await db.from("plan_overages").update({ billed_at: billedAt }).in("id", extras.overages);
      await notifyBilling(db, a.tenant_id, "pay_ok", r.charge.id, `Recibo: plan ${PLAN_LABEL[plan]} · ${soles(amount)}`, [
        `Cobramos ${soles(amount)} (IGV incluido)${cardLabel(r.charge) ? ` a tu tarjeta ${cardLabel(r.charge)}` : ""} ${chargeParts(PLAN_LABEL[plan], price, extras)}.`,
        `Cubre del ${fmtDate(start)} al ${fmtDate(end)}.`,
      ]);
      return paid ? `cobrado ${soles(amount)} hasta ${end}` : `cobrado ${r.charge.id} pero sin registrar: revisar en Shopin › Cobros`;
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
    // En demo (piloto) no se cobra: el plan corre sin cobro hasta pasar a producción.
    if (a.comped || a.status === "pilot" || a.status === "suspended" || a.status === "closed") continue;
    const due = !a.paid_until || a.paid_until <= today || a.billing_state === "grace";
    if (!due) continue;
    const { data: p } = await db.from("billing_profiles").select("tenant_id, customer_id, card_id, card_brand, card_last4, email, live").eq("tenant_id", a.tenant_id).maybeSingle();
    const { data: t } = await db.from("tenants").select("slug").eq("id", a.tenant_id).maybeSingle();
    out.push({ slug: (t?.slug as string) ?? a.tenant_id, line: await renewOne(db, k, billing, plans, a, p as Profile | null, today) });
  }
  return out;
}
