import type { SupabaseClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { normalizeReceipt, type ReceiptData } from "@/lib/invoicing/rules";
import { confirmPaid, type Paid } from "@/lib/invoicing/server";
import { chargeCard, deleteCard, ensureCustomer, platformCulqi, saveCard, type Payer, type PlanCharge } from "./culqi";
import { chargeCurrency, hubCurrencies, MIN_CHARGE, money, type Currency } from "./currency";
import { checkSignature, parseClientKeys } from "./signature";

/**
 * Hub de cobros de Prep4Sales para OTROS productos (Qoti, …). Shopin sigue usando src/lib/billing/server.ts.
 *
 * · Mismo dinero y mismo RUC: la cuenta Culqi de la empresa (platform_secrets 'culqi') y los mismos comprobantes
 *   (billing_charge_paid → billing_invoices). La llave secreta de Culqi nunca sale de aquí.
 * · Cada pedido llega firmado (signature.ts) y solo ve las cuentas de SU producto.
 * · El hub no aplica planes: el producto consulta el estado de sus cobros y decide qué habilita.
 */

export type HubAccount = {
  id: number;
  product: string;
  external_id: string;
  name: string;
  email: string | null;
  live: boolean;
  customer_id: string | null;
  card_id: string | null;
  card_brand: string | null;
  card_last4: string | null;
  receipt_type: "boleta" | "factura";
  receipt_doc_type: string | null;
  receipt_doc: string | null;
  receipt_name: string | null;
  receipt_address: string | null;
};

const ACCOUNT_COLS = "id, product, external_id, name, email, live, customer_id, card_id, card_brand, card_last4, receipt_type, receipt_doc_type, receipt_doc, receipt_name, receipt_address";

export const validExternalId = (v: string) => /^[A-Za-z0-9_.:-]{1,100}$/.test(v);

const fail = (status: number, message: string) => NextResponse.json({ ok: false, message }, { status });

/**
 * Autentica un pedido firmado: firma, hora, producto activo y nonce sin usar.
 * Devuelve el producto y el cuerpo ya leído (la firma cubre el cuerpo exacto).
 */
export async function authenticate(req: NextRequest): Promise<{ ok: true; product: string; db: SupabaseClient; body: unknown } | { ok: false; res: NextResponse }> {
  if (!serviceConfigured()) return { ok: false, res: fail(503, "Hub sin configurar.") };
  const raw = req.method === "GET" || req.method === "HEAD" ? "" : await req.text();
  const path = req.nextUrl.pathname + req.nextUrl.search;
  const check = checkSignature(
    parseClientKeys(process.env.BILLING_CLIENT_KEYS),
    {
      product: req.headers.get("x-billing-product") ?? undefined,
      timestamp: req.headers.get("x-billing-timestamp") ?? undefined,
      nonce: req.headers.get("x-billing-nonce") ?? undefined,
      signature: req.headers.get("x-billing-signature") ?? undefined,
    },
    req.method,
    path,
    raw,
  );
  if (!check.ok) {
    console.warn(`[hub-cobros] rechazado ${req.method} ${req.nextUrl.pathname}: ${check.reason}`);
    return { ok: false, res: fail(401, "No autorizado.") };
  }
  const db = serviceClient();
  const { data: client } = await db.from("billing_clients").select("enabled").eq("id", check.product).maybeSingle();
  if (!client?.enabled) return { ok: false, res: fail(403, "Producto deshabilitado en el hub.") };
  const nonce = req.headers.get("x-billing-nonce") as string;
  const { error } = await db.from("billing_api_nonces").insert({ product: check.product, nonce });
  if (error) return { ok: false, res: fail(401, "Pedido repetido.") };
  // Limpieza barata: los nonces solo importan dentro de la ventana de la firma.
  void db.from("billing_api_nonces").delete().lt("at", new Date(Date.now() - 3600_000).toISOString()).then(() => undefined);
  let body: unknown = null;
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      return { ok: false, res: fail(400, "El cuerpo no es JSON.") };
    }
  }
  return { ok: true, product: check.product, db, body };
}

export async function findAccount(db: SupabaseClient, product: string, externalId: string): Promise<HubAccount | null> {
  const { data } = await db.from("billing_accounts").select(ACCOUNT_COLS).eq("product", product).eq("external_id", externalId).maybeSingle();
  return (data as HubAccount | null) ?? null;
}

/** Datos públicos de una cuenta: nunca customer_id ni card_id. */
export function publicAccount(a: HubAccount) {
  return {
    externalId: a.external_id,
    name: a.name,
    email: a.email,
    live: a.live,
    card: a.card_id ? { brand: a.card_brand, last4: a.card_last4 } : null,
    receipt: { type: a.receipt_type, docType: a.receipt_doc_type, doc: a.receipt_doc, name: a.receipt_name, address: a.receipt_address },
  };
}

export type AccountInput = { name?: string; email?: string; receipt?: Partial<ReceiptData> };

/** Crea o actualiza la cuenta de cobro de un cliente del producto. */
export async function upsertAccount(db: SupabaseClient, product: string, externalId: string, input: AccountInput): Promise<{ ok: true; account: HubAccount } | { ok: false; message: string }> {
  const name = String(input.name ?? "").replace(/\s+/g, " ").trim().slice(0, 150);
  const email = String(input.email ?? "").trim().toLowerCase().slice(0, 200);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, message: "Correo no válido." };
  const row: Record<string, unknown> = { product, external_id: externalId, updated_at: new Date().toISOString() };
  if (name) row.name = name;
  if (email) row.email = email;
  if (input.receipt) {
    const r = normalizeReceipt(input.receipt);
    if (typeof r === "string") return { ok: false, message: r };
    Object.assign(row, { receipt_type: r.type, receipt_doc_type: r.docType, receipt_doc: r.doc || null, receipt_name: r.name || null, receipt_address: r.address || null });
  }
  const { data, error } = await db.from("billing_accounts").upsert(row, { onConflict: "product,external_id" }).select(ACCOUNT_COLS).single();
  if (error || !data) return { ok: false, message: "No se pudo guardar la cuenta." };
  return { ok: true, account: data as HubAccount };
}

/** Lo que el navegador del producto necesita para abrir Culqi Checkout: solo la llave PÚBLICA. */
export async function checkoutConfig(db: SupabaseClient): Promise<{ ok: true; publicKey: string; live: boolean; currencies: Currency[] } | { ok: false; message: string }> {
  const k = await platformCulqi(db);
  if (!k) return { ok: false, message: "Faltan las llaves de Culqi de la empresa." };
  return { ok: true, publicKey: k.publicKey, live: k.live, currencies: await enabledCurrencies(db) };
}

/** Monedas que el hub cobra de verdad (Shopin › Cobros). Soles siempre; dólares solo si se prendieron. */
export async function enabledCurrencies(db: SupabaseClient): Promise<Currency[]> {
  const { data } = await db.from("platform_settings").select("value").eq("key", "billing_hub").maybeSingle();
  return hubCurrencies(data?.value);
}

/** Guarda la tarjeta (token de Culqi Checkout) en la cuenta. Reemplaza la anterior. */
export async function saveAccountCard(db: SupabaseClient, a: HubAccount, token: string, payer: Payer, auth3DS?: Record<string, unknown>): Promise<{ ok: true; account: HubAccount } | { ok: false; review?: true; message: string }> {
  if (!/^tkn_(test|live)_[A-Za-z0-9]+$/.test(token)) return { ok: false, message: "Token de tarjeta no válido." };
  const k = await platformCulqi(db);
  if (!k) return { ok: false, message: "Faltan las llaves de Culqi de la empresa." };
  if (!token.startsWith(k.live ? "tkn_live_" : "tkn_test_")) return { ok: false, message: "El token no es del mismo modo (prueba o producción) que la cuenta de la empresa." };
  const email = payer.email || a.email || "";
  if (!email) return { ok: false, message: "Falta el correo de quien paga." };
  let customerId = a.live === k.live ? a.customer_id : null;
  if (!customerId) {
    const c = await ensureCustomer(k, { ...payer, email });
    if (!c.ok) return { ok: false, message: c.message };
    customerId = c.id;
  }
  const card = await saveCard(k, customerId, token, auth3DS);
  if (card.kind === "review") return { ok: false, review: true, message: "El banco pide verificar la tarjeta (3DS)." };
  if (card.kind === "declined") return { ok: false, message: card.message };
  const old = a.live === k.live ? a.card_id : null;
  const { data, error } = await db
    .from("billing_accounts")
    .update({ live: k.live, customer_id: customerId, card_id: card.id, card_brand: card.brand, card_last4: card.last4, email, updated_at: new Date().toISOString() })
    .eq("id", a.id)
    .select(ACCOUNT_COLS)
    .single();
  if (error || !data) return { ok: false, message: "La tarjeta se validó pero no se pudo guardar. Intenta de nuevo." };
  if (old && old !== card.id) await deleteCard(k, old);
  return { ok: true, account: data as HubAccount };
}

export type ChargeInput = { kind: "start" | "upgrade" | "renewal"; plan: string; periodStart: string; periodEnd: string; amount: number; currency: Currency; description?: string };

/** Valida el pedido de cobro. `enabled`: monedas que el hub cobra hoy (enabledCurrencies). */
export function checkChargeInput(raw: unknown, enabled: readonly Currency[] = ["PEN"]): ChargeInput | string {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const kind = r.kind;
  if (kind !== "start" && kind !== "upgrade" && kind !== "renewal") return "kind debe ser start, upgrade o renewal.";
  const plan = String(r.plan ?? "");
  if (!/^[a-z0-9-]{1,30}$/.test(plan)) return "plan no válido.";
  const ymd = /^\d{4}-\d{2}-\d{2}$/;
  const periodStart = String(r.periodStart ?? "");
  const periodEnd = String(r.periodEnd ?? "");
  if (!ymd.test(periodStart) || !ymd.test(periodEnd) || periodEnd <= periodStart) return "Periodo no válido.";
  // Sin currency: soles, como antes. Una moneda que el hub no cobra se rechaza (nunca se cobra en soles).
  const currency = chargeCurrency(r.currency, enabled);
  if (currency !== "PEN" && currency !== "USD") return currency;
  const amount = Number(r.amount);
  // Total con IGV en la moneda del cobro, hasta el céntimo, desde el mínimo de Culqi para esa moneda.
  const min = MIN_CHARGE[currency];
  if (!Number.isFinite(amount) || amount < min || amount > 100_000 || Math.round(amount * 100) !== amount * 100) return `Monto no válido (${currency} con dos decimales, mínimo ${money(min, currency)}).`;
  const description = typeof r.description === "string" ? r.description.replace(/\s+/g, " ").trim().slice(0, 80) : undefined;
  return { kind, plan, periodStart, periodEnd, amount, currency, description };
}

export type ChargeOutcome =
  | { status: "paid"; attempt: number; chargeId: string; invoiceId: number | null }
  | { status: "declined"; attempt: number; message: string }
  | { status: "unknown"; attempt: number; message: string }
  | { status: "open"; message: string }
  | { status: "error"; message: string };

/**
 * Cobra a la tarjeta guardada de la cuenta. Igual que en Shopin: el intento se guarda ANTES de llamar a Culqi
 * y viaja en la metadata; si Culqi no responde, queda «por confirmar» y no se vuelve a cobrar hasta resolverlo
 * (webhook o Shopin › Cobros).
 */
export async function chargeAccount(db: SupabaseClient, product: string, a: HubAccount, input: ChargeInput, productName: string): Promise<ChargeOutcome> {
  const k = await platformCulqi(db);
  if (!k) return { status: "error", message: "Faltan las llaves de Culqi de la empresa." };
  if (!a.card_id || a.live !== k.live) return { status: "error", message: "La cuenta no tiene una tarjeta guardada en este modo." };
  if (!a.email) return { status: "error", message: "La cuenta no tiene correo." };
  const { data: row, error } = await db
    .from("billing_charges")
    .insert({ product, account_id: a.id, tenant_id: null, kind: input.kind, plan: input.plan, period_start: input.periodStart, period_end: input.periodEnd, amount: input.amount, currency: input.currency, status: "processing", live: k.live })
    .select("id")
    .single();
  if (error) {
    if (/one_open/.test(error.message)) return { status: "open", message: "Hay un cobro por confirmar de esta cuenta. No se cobra de nuevo hasta resolverlo." };
    if (/once_account/.test(error.message)) return { status: "error", message: "Esa renovación ya está pagada." };
    return { status: "error", message: "No se pudo registrar el intento." };
  }
  const attempt = row.id as number;
  const r: PlanCharge = await chargeCard(k, {
    cardId: a.card_id,
    email: a.email,
    amount: input.amount,
    currency: input.currency,
    description: input.description || `${productName} · Plan ${input.plan}`,
    metadata: { canal: `${product}-plan`, attempt: String(attempt), currency: input.currency, account: a.external_id, plan: input.plan, kind: input.kind, period_start: input.periodStart, period_end: input.periodEnd },
  });
  if (r.kind === "declined") {
    await db.from("billing_charges").update({ status: "failed", error: `${r.code}: ${r.message}`.slice(0, 300) }).eq("id", attempt).eq("status", "processing");
    return { status: "declined", attempt, message: r.message };
  }
  if (r.kind === "unknown") {
    await db.from("billing_charges").update({ error: `Sin confirmar: ${r.message}`.slice(0, 300) }).eq("id", attempt).eq("status", "processing");
    console.error(`[hub-cobros] intento ${attempt} (${product}) sin confirmar: ${r.message}`);
    return { status: "unknown", attempt, message: "Culqi no confirmó el cobro. Queda por confirmar; no lo intentes de nuevo." };
  }
  try {
    const paid: Paid = await confirmPaid(db, attempt, r.charge.id, input.amount, null, null, input.currency);
    return { status: "paid", attempt, chargeId: r.charge.id, invoiceId: paid.invoice_id };
  } catch (e) {
    console.error(`[hub-cobros] cobro ${r.charge.id} hecho pero no registrado (intento ${attempt}):`, e instanceof Error ? e.message : e);
    await db.from("billing_charges").update({ error: `Cobrado ${r.charge.id}, falta registrar` }).eq("id", attempt).eq("status", "processing");
    return { status: "unknown", attempt, message: "El cobro se hizo pero falta registrarlo. Queda por confirmar." };
  }
}

/** Estado de la cuenta: cobros y su comprobante. Solo de este producto. */
export async function accountStatus(db: SupabaseClient, a: HubAccount) {
  const { data: charges } = await db
    .from("billing_charges")
    .select("id, kind, plan, amount, currency, status, period_start, period_end, live, created_at")
    .eq("account_id", a.id)
    .neq("status", "void")
    .order("created_at", { ascending: false })
    .limit(24);
  const ids = (charges ?? []).map((c) => c.id as number);
  const { data: invoices } = ids.length
    ? await db.from("billing_invoices").select("charge_row_id, status, doc_type, issued_type, series, number, issued_on").in("charge_row_id", ids)
    : { data: [] as Record<string, unknown>[] };
  const byCharge = new Map((invoices ?? []).map((i) => [i.charge_row_id as number, i]));
  return {
    account: publicAccount(a),
    charges: (charges ?? []).map((c) => {
      const i = byCharge.get(c.id as number);
      return {
        attempt: c.id,
        kind: c.kind,
        plan: c.plan,
        amount: Number(c.amount),
        currency: (c.currency as string) ?? "PEN",
        status: c.status,
        periodStart: c.period_start,
        periodEnd: c.period_end,
        live: c.live,
        createdAt: c.created_at,
        invoice: i ? { status: i.status, type: i.issued_type ?? i.doc_type, series: i.series, number: i.number, issuedOn: i.issued_on } : null,
      };
    }),
  };
}

export async function productName(db: SupabaseClient, product: string): Promise<string> {
  const { data } = await db.from("billing_clients").select("name").eq("id", product).maybeSingle();
  return (data?.name as string) || product;
}
