import { createSign } from "node:crypto";

/**
 * Google Analytics 4 para Shopin (solo servidor): tráfico, embudo de compra y fuentes.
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
type Report = { rows?: ReportRow[] };
type Call<T> = { ok: true; data: T } | { ok: false; error: string };

/** Caché por propiedad y tipo de consulta: 1 hora si salió bien; un error (p. ej. aún sin acceso) se reintenta a los 5 minutos. */
const cache = new Map<string, { at: number; ok: boolean; value: unknown }>();
const TTL = 3_600_000;
const ERR_TTL = 300_000;

/** Llama a la Data API de GA4 (runReport o batchRunReports) con caché. */
async function gaCall<T>(kind: string, propertyId: string, method: "runReport" | "batchRunReports", body: unknown): Promise<Call<T>> {
  const sa = account();
  if (!sa) return { ok: false, error: "Falta GA_SERVICE_ACCOUNT en el proyecto de Shopin." };
  const key = `${kind}:${propertyId}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < (hit.ok ? TTL : ERR_TTL)) return hit.value as Call<T>;

  let out: Call<T>;
  try {
    const res = await fetch(`https://analyticsdata.googleapis.com/v1beta/properties/${propertyId}:${method}`, {
      method: "POST",
      headers: { authorization: `Bearer ${await accessToken(sa)}`, "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    const j = (await res.json()) as T & { error?: { message?: string; status?: string } };
    if (!res.ok) {
      const msg = j.error?.message ?? `Google respondió ${res.status}.`;
      console.error(`[shopin/ga] propiedad ${propertyId}: ${res.status} ${j.error?.status ?? ""} ${msg}`);
      out = { ok: false, error: explain(msg, j.error?.status) };
    } else out = { ok: true, data: j };
  } catch (e) {
    out = { ok: false, error: e instanceof Error ? e.message : "No se pudo leer Google Analytics." };
  }
  cache.set(key, { at: Date.now(), ok: out.ok, value: out });
  return out;
}

const nums = (r: ReportRow) => (r.metricValues ?? []).map((v) => Number(v.value) || 0);
const dim = (r: ReportRow, i = 0) => r.dimensionValues?.[i]?.value ?? "";

/** Google tarda en procesar el día: se cuentan los 7 y 30 días hasta ayer. */
export async function gaTraffic(propertyId: string): Promise<GaTraffic> {
  const r = await gaCall<Report>("traffic", propertyId, "runReport", {
    dateRanges: [
      { startDate: "7daysAgo", endDate: "yesterday", name: "d7" },
      { startDate: "30daysAgo", endDate: "yesterday", name: "d30" },
    ],
    metrics: [{ name: "sessions" }, { name: "activeUsers" }, { name: "screenPageViews" }],
  });
  if (!r.ok) return r;
  const zero: GaWindow = { sessions: 0, users: 0, views: 0 };
  const win: Record<string, GaWindow> = { d7: { ...zero }, d30: { ...zero } };
  for (const row of r.data.rows ?? []) {
    const m = nums(row);
    if (win[dim(row)]) win[dim(row)] = { sessions: m[0] ?? 0, users: m[1] ?? 0, views: m[2] ?? 0 };
  }
  return { ok: true, d7: win.d7, d30: win.d30 };
}

/* ── Embudo y fuentes (30 días hasta ayer) ── */

/** Eventos que manda la tienda (src/lib/analytics.ts) y el servidor (purchase, al confirmar el pago). */
export const FUNNEL_EVENTS = ["view_item", "add_to_cart", "begin_checkout", "add_payment_info", "purchase"] as const;
const EXTRA_EVENTS = ["whatsapp_click", "generate_lead", "view_cart"] as const;
export type GaEvent = (typeof FUNNEL_EVENTS)[number] | (typeof EXTRA_EVENTS)[number];

export type ChannelRow = { channel: string; label: string; sessions: number; orders: number; paid: number; whatsapp: number };
export type GaInsights =
  | { ok: true; visitors: number; sessions: number; events: Record<GaEvent, { users: number; count: number }>; channels: ChannelRow[] }
  | { ok: false; error: string };

/** Nombres de los canales de GA (sessionDefaultChannelGroup) en palabras simples. */
const CHANNEL: Record<string, string> = {
  "Organic Social": "Redes sociales (Instagram, Facebook, TikTok)",
  "Paid Social": "Anuncios en redes",
  "Organic Search": "Google y otros buscadores",
  "Paid Search": "Anuncios en Google",
  Direct: "Directo (link guardado o escrito)",
  Referral: "Links desde otras webs",
  "Organic Shopping": "Google Shopping (gratis)",
  "Paid Shopping": "Google Shopping (pagado)",
  Email: "Correo",
  SMS: "SMS",
  "Organic Video": "Video (YouTube, etc.)",
  "Paid Video": "Anuncios en video",
  Display: "Anuncios gráficos",
  "Cross-network": "Campañas de Google (varias redes)",
  Affiliates: "Afiliados",
  "Mobile Push Notifications": "Notificaciones",
  Unassigned: "Sin identificar",
};
export const channelLabel = (c: string) => CHANNEL[c] ?? c;

const range30 = [{ startDate: "30daysAgo", endDate: "yesterday" }];
const inList = (values: readonly string[]) => ({ filter: { fieldName: "eventName", inListFilter: { values: [...values] } } });

export async function gaInsights(propertyId: string): Promise<GaInsights> {
  const r = await gaCall<{ reports?: Report[] }>("insights", propertyId, "batchRunReports", {
    requests: [
      { dateRanges: range30, metrics: [{ name: "activeUsers" }, { name: "sessions" }] },
      {
        dateRanges: range30,
        dimensions: [{ name: "eventName" }],
        metrics: [{ name: "totalUsers" }, { name: "eventCount" }],
        dimensionFilter: inList([...FUNNEL_EVENTS, ...EXTRA_EVENTS]),
      },
      { dateRanges: range30, dimensions: [{ name: "sessionDefaultChannelGroup" }], metrics: [{ name: "sessions" }] },
      {
        dateRanges: range30,
        dimensions: [{ name: "sessionDefaultChannelGroup" }, { name: "eventName" }],
        metrics: [{ name: "eventCount" }],
        dimensionFilter: inList(["add_payment_info", "purchase", "whatsapp_click"]),
      },
    ],
  });
  if (!r.ok) return r;
  const [totals, events, channels, channelEvents] = r.data.reports ?? [];
  const t = nums(totals?.rows?.[0] ?? {});

  const ev = Object.fromEntries([...FUNNEL_EVENTS, ...EXTRA_EVENTS].map((e) => [e, { users: 0, count: 0 }])) as Record<GaEvent, { users: number; count: number }>;
  for (const row of events?.rows ?? []) {
    const name = dim(row) as GaEvent;
    if (ev[name]) ev[name] = { users: nums(row)[0] ?? 0, count: nums(row)[1] ?? 0 };
  }

  const ch = new Map<string, ChannelRow>();
  const get = (c: string) => {
    if (!ch.has(c)) ch.set(c, { channel: c, label: channelLabel(c), sessions: 0, orders: 0, paid: 0, whatsapp: 0 });
    return ch.get(c)!;
  };
  for (const row of channels?.rows ?? []) get(dim(row)).sessions = nums(row)[0] ?? 0;
  for (const row of channelEvents?.rows ?? []) {
    const c = get(dim(row));
    const n = nums(row)[0] ?? 0;
    const e = dim(row, 1);
    if (e === "add_payment_info") c.orders = n;
    else if (e === "purchase") c.paid = n;
    else if (e === "whatsapp_click") c.whatsapp = n;
  }

  return {
    ok: true,
    visitors: t[0] ?? 0,
    sessions: t[1] ?? 0,
    events: ev,
    channels: [...ch.values()].sort((a, b) => b.sessions - a.sessions || b.orders - a.orders),
  };
}

/** Traduce los errores frecuentes de Google y deja el original al final, para poder diagnosticar. */
function explain(msg: string, status?: string): string {
  if (/has not been used|is disabled|SERVICE_DISABLED/i.test(msg)) return `Falta habilitar «Google Analytics Data API» en el proyecto de Google Cloud de la cuenta de servicio. (Google: ${msg})`;
  if (status === "PERMISSION_DENIED") return `La cuenta de servicio no tiene acceso a esta propiedad, o el ID no es el de la propiedad. (Google: ${msg})`;
  if (status === "NOT_FOUND" || status === "INVALID_ARGUMENT") return `Revisa el ID de propiedad. (Google: ${msg})`;
  return msg;
}

/** Olvida lo guardado de una propiedad (al cargar o cambiar el ID se vuelve a preguntar a Google). */
export function forgetGa(propertyId: string) {
  for (const k of [...cache.keys()]) if (k.endsWith(`:${propertyId}`)) cache.delete(k);
}

/** Solo números: el ID de propiedad de GA4 (Administrar › Detalles de la propiedad). */
export const GA_PROPERTY_RE = /^[0-9]{6,15}$/;
