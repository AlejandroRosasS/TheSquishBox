import { createSign } from "node:crypto";

/**
 * Tráfico de Google Analytics 4 para Shopin (solo servidor).
 * Lee con una cuenta de servicio (variable GA_SERVICE_ACCOUNT = el JSON de su clave) que tiene
 * acceso de «Lector» en la propiedad GA4 de cada marca. Usa la Data API por REST: sin librerías extra.
 */

type ServiceAccount = { client_email: string; private_key: string };

export type GaWindow = { sessions: number; users: number; views: number };
export type GaTraffic = { ok: true; d7: GaWindow; d30: GaWindow } | { ok: false; error: string };

function account(): ServiceAccount | null {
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

export const gaConfigured = () => account() !== null;

/** Correo de la cuenta de servicio, para decir a quién darle acceso en GA. */
export const gaServiceEmail = () => account()?.client_email ?? null;

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

let token: { value: string; exp: number } | null = null;

async function accessToken(sa: ServiceAccount): Promise<string> {
  if (token && token.exp > Date.now() + 60_000) return token.value;
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claims = b64url(
    JSON.stringify({
      iss: sa.client_email,
      scope: "https://www.googleapis.com/auth/analytics.readonly",
      aud: "https://oauth2.googleapis.com/token",
      iat: now,
      exp: now + 3600,
    }),
  );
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
  token = { value: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return token.value;
}

type ReportRow = { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] };

/** Google tarda en procesar el día: se cuentan los 7 y 30 días hasta ayer. Caché de 1 hora por propiedad. */
const cache = new Map<string, { at: number; data: GaTraffic }>();
const TTL = 3_600_000;
/** Un error (p. ej. aún sin acceso) se reintenta a los 5 minutos. */
const ERR_TTL = 300_000;

export async function gaTraffic(propertyId: string): Promise<GaTraffic> {
  const sa = account();
  if (!sa) return { ok: false, error: "Falta GA_SERVICE_ACCOUNT en el proyecto de Shopin." };
  const hit = cache.get(propertyId);
  if (hit && Date.now() - hit.at < (hit.data.ok ? TTL : ERR_TTL)) return hit.data;

  let data: GaTraffic;
  try {
    const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:runReport`, {
      method: "POST",
      headers: { authorization: `Bearer ${await accessToken(sa)}`, "content-type": "application/json" },
      body: JSON.stringify({
        dateRanges: [
          { startDate: "7daysAgo", endDate: "yesterday", name: "d7" },
          { startDate: "30daysAgo", endDate: "yesterday", name: "d30" },
        ],
        metrics: [{ name: "sessions" }, { name: "activeUsers" }, { name: "screenPageViews" }],
      }),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const j = (await res.json()) as { rows?: ReportRow[]; error?: { message?: string; status?: string } };
    if (!res.ok) {
      const msg = j.error?.message ?? `Google respondió ${res.status}.`;
      console.error(`[shopin/ga] propiedad ${propertyId}: ${res.status} ${j.error?.status ?? ""} ${msg}`);
      data = { ok: false, error: explain(msg, j.error?.status) };
    } else {
      const zero: GaWindow = { sessions: 0, users: 0, views: 0 };
      const win: Record<string, GaWindow> = { d7: { ...zero }, d30: { ...zero } };
      for (const r of j.rows ?? []) {
        const key = r.dimensionValues?.[0]?.value ?? "";
        const m = (r.metricValues ?? []).map((v) => Number(v.value) || 0);
        if (win[key]) win[key] = { sessions: m[0] ?? 0, users: m[1] ?? 0, views: m[2] ?? 0 };
      }
      data = { ok: true, d7: win.d7, d30: win.d30 };
    }
  } catch (e) {
    data = { ok: false, error: e instanceof Error ? e.message : "No se pudo leer Google Analytics." };
  }
  cache.set(propertyId, { at: Date.now(), data });
  return data;
}

/** Traduce los errores frecuentes de Google y deja el original al final, para poder diagnosticar. */
function explain(msg: string, status?: string): string {
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) return `Falta habilitar «Google Analytics Data API» en el proyecto de Google Cloud de la cuenta de servicio. (Google: ${msg})`;
  if (status === "PERMISSION_DENIED") return `La cuenta de servicio no tiene acceso a esta propiedad, o el ID no es el de la propiedad. (Google: ${msg})`;
  if (status === "NOT_FOUND" || status === "INVALID_ARGUMENT") return `Revisa el ID de propiedad. (Google: ${msg})`;
  return msg;
}

/** Olvida lo guardado de una propiedad (al cargar o cambiar el ID se vuelve a preguntar a Google). */
export const forgetGa = (propertyId: string) => cache.delete(propertyId);

/** Solo números: el ID de propiedad de GA4 (Administrar › Detalles de la propiedad). */
export const GA_PROPERTY_RE = /^[0-9]{6,15}$/;
