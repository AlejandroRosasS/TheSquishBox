import type { SupabaseClient } from "@supabase/supabase-js";
import { chargeSucceeded, type CulqiCharge, type CulqiError } from "@/lib/culqi/server";

/**
 * Culqi de la PLATAFORMA (la empresa cobra los planes a las marcas). Distinta de la cuenta de cada marca.
 * Las llaves viven en platform_secrets 'culqi' (solo service_role) y se cargan en Shopin › Planes › Cobro.
 * Flujo: cliente (cus_) → tarjeta guardada (crd_, con el token de Culqi Checkout) → cobros con source_id = crd_.
 */

const API = "https://api.culqi.com/v2";

export type PlatformCulqi = { publicKey: string; secretKey: string; live: boolean };

export async function platformCulqi(db: SupabaseClient): Promise<PlatformCulqi | null> {
  const { data } = await db.from("platform_secrets").select("value").eq("key", "culqi").maybeSingle();
  const v = (data?.value ?? {}) as { publicKey?: string; secretKey?: string };
  if (!v.publicKey || !v.secretKey) return null;
  return { publicKey: v.publicKey, secretKey: v.secretKey, live: v.secretKey.startsWith("sk_live_") };
}

async function call<T>(k: PlatformCulqi, method: "GET" | "POST" | "DELETE", path: string, body?: unknown, timeoutMs = 20_000) {
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Bearer ${k.secretKey}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
    signal: AbortSignal.timeout(timeoutMs),
  });
  const json = (await res.json().catch(() => ({}))) as T & CulqiError;
  const j: CulqiError = json;
  if (!res.ok || j.action_code) {
    // Sin datos de tarjeta ni llaves: solo lo que Culqi respondió, para poder diagnosticar en los logs de Vercel.
    console.warn("[culqi-plataforma]", method, path.split("?")[0], res.status, JSON.stringify({ type: j.type, code: j.code, decline_code: j.decline_code, action_code: j.action_code, merchant_message: j.merchant_message, user_message: j.user_message }));
  }
  return { ok: res.ok, status: res.status, json };
}

/** Para el dueño de la marca: el mensaje al usuario de Culqi y, si viene, el detalle técnico (sin datos de tarjeta). */
const errText = (j: CulqiError, fallback: string) => {
  const base = j.user_message || fallback;
  return j.merchant_message && j.merchant_message !== base ? `${base} (Culqi: ${j.merchant_message})` : base;
};

/** Culqi solo acepta letras y espacios en nombres (2 a 50): «Prep4sales E.I.R.L.» da 400. */
function cleanName(v: string, fallback: string) {
  const t = v.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 50).trim();
  return t.length >= 2 ? t : fallback;
}

function cleanAddress(v: string) {
  const t = v.replace(/[^\p{L}\p{N} .,#°-]+/gu, " ").replace(/\s+/g, " ").trim().slice(0, 100).trim();
  return t.length >= 5 ? t : "Lima, Perú";
}

export type Payer = { email: string; firstName: string; lastName: string; phone: string; address: string };

/** Cliente de Culqi de la marca: lo reutiliza si ya existe uno con ese correo. */
export async function ensureCustomer(k: PlatformCulqi, p: Payer): Promise<{ ok: true; id: string } | { ok: false; message: string }> {
  const found = await call<{ data?: { id: string; email?: string }[] }>(k, "GET", `/customers?email=${encodeURIComponent(p.email)}`);
  const hit = found.ok ? found.json.data?.find((c) => c.email?.toLowerCase() === p.email.toLowerCase()) : undefined;
  if (hit) return { ok: true, id: hit.id };
  const first = cleanName(p.firstName, "Marca");
  const phone = p.phone.replace(/\D/g, "").slice(-9);
  const r = await call<{ id?: string; object?: string }>(k, "POST", "/customers", {
    first_name: first,
    last_name: cleanName(p.lastName, first === "Marca" ? "Shopin" : first),
    email: p.email,
    address: cleanAddress(p.address),
    address_city: "Lima",
    country_code: "PE",
    phone_number: phone.length >= 6 ? phone : "999999999",
  });
  if (r.ok && r.json.id) return { ok: true, id: r.json.id };
  return { ok: false, message: errText(r.json, "No pudimos registrar tus datos de cobro.") };
}

export type CardResult =
  | { kind: "ok"; id: string; brand: string; last4: string }
  | { kind: "review" } // el banco pide 3DS al guardar la tarjeta
  | { kind: "declined"; message: string };

/** Guarda la tarjeta (token de Culqi Checkout) en el cliente. Culqi la valida con un cargo que devuelve. */
export async function saveCard(k: PlatformCulqi, customerId: string, token: string, auth3DS?: Record<string, unknown>): Promise<CardResult> {
  const body: Record<string, unknown> = { customer_id: customerId, token_id: token, validate: true };
  if (auth3DS) body.authentication_3DS = auth3DS;
  const r = await call<{ id?: string; object?: string; source?: { last_four?: string; card_number?: string; iin?: { card_brand?: string } } }>(k, "POST", "/cards", body);
  if (r.json.action_code === "REVIEW") return { kind: "review" };
  if (r.ok && r.json.id?.startsWith("crd_")) {
    const s = r.json.source ?? {};
    return { kind: "ok", id: r.json.id, brand: s.iin?.card_brand ?? "", last4: s.last_four ?? s.card_number?.slice(-4) ?? "" };
  }
  if (r.ok && !auth3DS && r.json.object !== "card") return { kind: "review" };
  return { kind: "declined", message: errText(r.json, "Tu banco no aprobó la tarjeta.") };
}

export async function deleteCard(k: PlatformCulqi, cardId: string) {
  if (cardId.startsWith("crd_")) await call(k, "DELETE", `/cards/${cardId}`).catch(() => null);
}

export type PlanCharge =
  | { kind: "paid"; charge: CulqiCharge }
  | { kind: "declined"; message: string; code: string }
  /** Culqi no respondió o respondió con error del servidor: el cargo PUEDE haberse hecho. No reintentar sin revisar. */
  | { kind: "unknown"; message: string };

/** Cobra a la tarjeta guardada. Sin 3DS posible (cobro automático): si el banco lo pide, cuenta como rechazo. */
export async function chargeCard(k: PlatformCulqi, o: { cardId: string; email: string; amount: number; currency?: "PEN" | "USD"; description: string; metadata: Record<string, string> }): Promise<PlanCharge> {
  let r: Awaited<ReturnType<typeof call<CulqiCharge>>>;
  try {
    r = await call<CulqiCharge>(k, "POST", "/charges", {
      amount: Math.round(o.amount * 100),
      currency_code: o.currency ?? "PEN",
      email: o.email,
      source_id: o.cardId,
      description: o.description.slice(0, 80),
      metadata: o.metadata,
    }, 25_000);
  } catch (e) {
    return { kind: "unknown", message: e instanceof Error ? e.message : "sin respuesta" };
  }
  if (r.ok && r.json.object === "charge" && chargeSucceeded(r.json)) return { kind: "paid", charge: r.json };
  if (r.json.action_code === "REVIEW") return { kind: "declined", code: "3DS", message: "Tu banco pide verificar el pago. Vuelve a guardar tu tarjeta en Ajustes › Suscripción." };
  // Sin un rechazo claro de Culqi (5xx, respuesta vacía o un cargo raro): puede haberse cobrado.
  const declined = (r.json as CulqiError).object === "error" || r.json.type === "card_error" || Boolean(r.json.decline_code) || (r.status >= 400 && r.status < 500);
  if (!declined) return { kind: "unknown", message: `Culqi respondió ${r.status} sin confirmar ni rechazar el cobro` };
  return {
    kind: "declined",
    code: r.json.decline_code || r.json.code || r.json.outcome?.code || String(r.status),
    message: r.json.user_message || r.json.outcome?.user_message || "Tu banco no aprobó el cobro.",
  };
}

/** Lee un cargo de la cuenta de la plataforma (para el webhook y la revisión de cobros inciertos). */
export async function getPlatformCharge(k: PlatformCulqi, id: string): Promise<CulqiCharge | null> {
  if (!/^chr_(test|live)_[A-Za-z0-9]+$/.test(id)) return null;
  const r = await call<CulqiCharge>(k, "GET", `/charges/${id}`).catch(() => null);
  return r?.ok && r.json.object === "charge" ? r.json : null;
}
