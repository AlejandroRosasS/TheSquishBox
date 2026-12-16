import { createSign } from "node:crypto";

/**
 * Cuenta de servicio de Google de Shopin (variable GA_SERVICE_ACCOUNT = el JSON de su clave).
 * La usan la lectura de tráfico (ga.ts) y el alta automática de Analytics y Search Console (googleSetup.ts).
 * Solo servidor. Sin librerías extra: JWT firmado a mano y REST.
 */

export type ServiceAccount = { client_email: string; private_key: string };

export function serviceAccount(): ServiceAccount | null {
  const raw = process.env.GA_SERVICE_ACCOUNT;
  if (!raw) return null;
  try {
    const j = JSON.parse(raw) as Partial<ServiceAccount>;
    if (!j.client_email || !j.private_key) return null;
    return { client_email: j.client_email, private_key: j.private_key.replace(/\\n/g, "\n") };
  } catch {
    return null;
  }
}

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

/** Un token por combinación de permisos (scopes), reutilizado hasta un minuto antes de vencer. */
const tokens = new Map<string, { value: string; exp: number }>();

export const SCOPES = {
  analyticsRead: "https://www.googleapis.com/auth/analytics.readonly",
  analyticsEdit: "https://www.googleapis.com/auth/analytics.edit",
  siteVerification: "https://www.googleapis.com/auth/siteverification",
  webmasters: "https://www.googleapis.com/auth/webmasters",
  /** Merchant API (Merchant Center). */
  content: "https://www.googleapis.com/auth/content",
} as const;

export async function googleToken(sa: ServiceAccount, scopes: string[]): Promise<string> {
  const scope = scopes.join(" ");
  const hit = tokens.get(scope);
  if (hit && hit.exp > Date.now() + 60_000) return hit.value;
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(JSON.stringify({ iss: sa.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = createSign("RSA-SHA256").update(`${head}.${claims}`).sign(sa.private_key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claims}.${b64url(sig)}` }),
    signal: AbortSignal.timeout(8000),
    cache: "no-store",
  });
  const j = (await res.json()) as { access_token?: string; expires_in?: number; error_description?: string };
  if (!res.ok || !j.access_token) throw new Error(j.error_description ?? "Google no aceptó la cuenta de servicio.");
  tokens.set(scope, { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 });
  return j.access_token;
}

export type GCall<T> = { ok: true; data: T } | { ok: false; error: string; status?: string; code?: number };

/** Llamada REST a una API de Google con la cuenta de servicio. Sin caché. */
export async function googleApi<T>(scopes: string[], method: string, url: string, body?: unknown): Promise<GCall<T>> {
  const sa = serviceAccount();
  if (!sa) return { ok: false, error: "Falta GA_SERVICE_ACCOUNT en el proyecto de Shopin." };
  try {
    const res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${await googleToken(sa, scopes)}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const text = await res.text();
    const j = (text ? JSON.parse(text) : {}) as T & { error?: { message?: string; status?: string; code?: number } };
    if (!res.ok) {
      const msg = j.error?.message ?? `Google respondió ${res.status}.`;
      console.error(`[shopin/google] ${method} ${url}: ${res.status} ${j.error?.status ?? ""} ${msg}`);
      return { ok: false, error: explainGoogle(msg, j.error?.status), status: j.error?.status, code: res.status };
    }
    return { ok: true, data: j };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Google no respondió." };
  }
}

/** Traduce los errores frecuentes y deja el original al final, para poder diagnosticar. */
export function explainGoogle(msg: string, status?: string): string {
  const api = /analyticsadmin/i.test(msg)
    ? "Google Analytics Admin API"
    : /siteverification/i.test(msg)
      ? "Site Verification API"
      : /searchconsole|webmasters/i.test(msg)
        ? "Google Search Console API"
        : /analyticsdata/i.test(msg)
          ? "Google Analytics Data API"
          : /merchantapi/i.test(msg)
            ? "Merchant API"
            : null;
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) return `Falta activar «${api ?? "la API"}» en Google Cloud (proyecto de la cuenta de servicio). (Google: ${msg})`;
  if (status === "PERMISSION_DENIED") return `La cuenta de servicio no tiene permiso suficiente (en Analytics debe ser Editor de la cuenta). (Google: ${msg})`;
  if (status === "NOT_FOUND" || status === "INVALID_ARGUMENT") return `Revisa el ID o el dato enviado. (Google: ${msg})`;
  return msg;
}
