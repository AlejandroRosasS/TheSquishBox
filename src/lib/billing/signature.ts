import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Firma de los pedidos que otros productos de Prep4Sales (Qoti, …) le hacen al hub de cobros.
 * Sin dependencias de Next ni de la base: Qoti puede copiar este archivo tal cual para firmar.
 *
 * Cabeceras:
 *   X-Billing-Product    id del producto (p. ej. «qoti»)
 *   X-Billing-Timestamp  segundos Unix del momento de firmar
 *   X-Billing-Nonce      texto al azar de 16 a 100 caracteres, distinto en cada pedido
 *   X-Billing-Signature  HMAC-SHA256 en hex de: timestamp \n nonce \n MÉTODO \n ruta con query \n cuerpo
 *
 * La llave de cada producto vive en BILLING_CLIENT_KEYS del proyecto de Shopin ({"qoti":"…"}) y en
 * una variable del servidor del producto. Nunca en una base ni en el navegador.
 */

export const SIGNATURE_WINDOW_S = 300;
export const MIN_KEY_LENGTH = 32;

export type SignedHeaders = {
  product: string;
  timestamp: string;
  nonce: string;
  signature: string;
};

export function signingPayload(timestamp: string, nonce: string, method: string, pathWithQuery: string, body: string): string {
  return [timestamp, nonce, method.toUpperCase(), pathWithQuery, body].join("\n");
}

export function sign(key: string, timestamp: string, nonce: string, method: string, pathWithQuery: string, body: string): string {
  return createHmac("sha256", key).update(signingPayload(timestamp, nonce, method, pathWithQuery, body)).digest("hex");
}

/** Cabeceras de un pedido firmado a `url` (el producto al hub, o el aviso del hub al producto). */
export function signedHeaders(key: string, product: string, method: string, url: string, body: string, nowS = Math.floor(Date.now() / 1000), nonce = randomBytes(16).toString("hex")): Record<string, string> {
  const u = new URL(url);
  const timestamp = String(nowS);
  return {
    "x-billing-product": product,
    "x-billing-timestamp": timestamp,
    "x-billing-nonce": nonce,
    "x-billing-signature": sign(key, timestamp, nonce, method, u.pathname + u.search, body),
  };
}

/** Llaves por producto desde BILLING_CLIENT_KEYS. Ignora las cortas: una llave débil es peor que ninguna. */
export function parseClientKeys(raw: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  if (!raw?.trim()) return out;
  let obj: unknown;
  try {
    obj = JSON.parse(raw);
  } catch {
    return out;
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return out;
  for (const [k, v] of Object.entries(obj as Record<string, unknown>)) {
    if (/^[a-z][a-z0-9-]{1,30}$/.test(k) && k !== "shopin" && typeof v === "string" && v.length >= MIN_KEY_LENGTH) out.set(k, v);
  }
  return out;
}

export type CheckResult = { ok: true; product: string } | { ok: false; status: 401; reason: string };

/**
 * Revisa la firma y la hora. No revisa la repetición del nonce: eso lo hace la base (billing_api_nonces).
 */
export function checkSignature(keys: Map<string, string>, h: Partial<SignedHeaders>, method: string, pathWithQuery: string, body: string, nowS = Math.floor(Date.now() / 1000)): CheckResult {
  const product = h.product ?? "";
  const key = keys.get(product);
  if (!key) return { ok: false, status: 401, reason: "producto desconocido" };
  if (!h.timestamp || !/^\d{9,11}$/.test(h.timestamp)) return { ok: false, status: 401, reason: "falta la hora" };
  if (Math.abs(nowS - Number(h.timestamp)) > SIGNATURE_WINDOW_S) return { ok: false, status: 401, reason: "la firma venció" };
  if (!h.nonce || h.nonce.length < 16 || h.nonce.length > 100) return { ok: false, status: 401, reason: "falta el nonce" };
  if (!h.signature || !/^[0-9a-f]{64}$/.test(h.signature)) return { ok: false, status: 401, reason: "falta la firma" };
  const expected = Buffer.from(sign(key, h.timestamp, h.nonce, method, pathWithQuery, body), "hex");
  const given = Buffer.from(h.signature, "hex");
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, status: 401, reason: "firma inválida" };
  return { ok: true, product };
}
