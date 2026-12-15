import { serviceClient } from "@/lib/db/service";
import { todayLima } from "@/lib/news";
import { SCOPES, googleApi } from "@/lib/shopin/google";
import { addDays } from "./gscSync";

/**
 * Inteligencia SEO · fases 3 y 4 (solo servidor, cron de Shopin, después de Search Console):
 * - «¿Google ya vio mi cambio?»: URL Inspection de las páginas que cambiaron en los últimos 30 días
 *   (seo_changes → seo_url_checks). Cuota de Google: 2,000 por día por sitio; aquí, como mucho 15 por marca.
 * - Ventas desde Google: GA4 por página de entrada para visitas de Google (orgánico y Shopping gratis) → seo_ga_daily.
 * Corre para todas las marcas, sin importar el plan: si una marca sube a Deluxe, ya tiene su historia.
 */

type Db = ReturnType<typeof serviceClient>;
export type DeluxeLine = { slug: string; inspected: number; inspectError?: string; ga: string };

const INSPECT_MAX = 15;
const CHANGE_DAYS = 30;
const GA_HISTORY_DAYS = 425; // ~14 meses (lo que GA4 guarda por defecto)
const GA_RECHECK_DAYS = 3;
const GOOGLE_CHANNELS = ["Organic Search", "Organic Shopping"];

type InspectResult = {
  inspectionResult?: {
    indexStatusResult?: { verdict?: string; coverageState?: string; indexingState?: string; lastCrawlTime?: string; pageFetchState?: string; googleCanonical?: string };
  };
};

/** Origen público de la tienda, tal como lo ve Google (de las páginas de Search Console). */
async function originOf(db: Db, tenantId: string, site: string): Promise<string | null> {
  const { data } = await db.from("seo_page_daily").select("page").eq("tenant_id", tenantId).order("day", { ascending: false }).limit(1);
  const page = (data?.[0] as { page?: string } | undefined)?.page;
  if (page) return new URL(page).origin;
  if (site.startsWith("sc-domain:")) return `https://www.${site.slice(10)}`;
  return site.replace(/\/$/, "");
}

/** Revisa en Google las páginas cambiadas que todavía no tienen una visita de Google posterior al cambio. */
async function inspectChanged(db: Db, tenantId: string, site: string): Promise<{ n: number; error?: string }> {
  const since = new Date(Date.now() - CHANGE_DAYS * 86_400_000).toISOString();
  const [{ data: ch }, { data: checks }] = await Promise.all([
    db.from("seo_changes").select("path, at").eq("tenant_id", tenantId).not("path", "is", null).gte("at", since).order("at", { ascending: false }),
    db.from("seo_url_checks").select("path, checked_at, last_crawl").eq("tenant_id", tenantId),
  ]);
  const last = new Map<string, string>();
  for (const c of (ch ?? []) as { path: string; at: string }[]) if (!last.has(c.path)) last.set(c.path, c.at);
  const prev = new Map(((checks ?? []) as { path: string; checked_at: string; last_crawl: string | null }[]).map((c) => [c.path, c]));
  const dayAgo = Date.now() - 20 * 3_600_000;
  const todo = [...last.entries()]
    .filter(([path, at]) => {
      const c = prev.get(path);
      if (!c) return true;
      if (c.last_crawl && c.last_crawl >= at) return false; // Google ya lo vio
      return new Date(c.checked_at).getTime() < dayAgo; // una vez al día
    })
    .slice(0, INSPECT_MAX);
  if (!todo.length) return { n: 0 };
  const origin = await originOf(db, tenantId, site);
  if (!origin) return { n: 0 };
  let n = 0;
  for (const [path] of todo) {
    const url = origin + (path === "/" ? "/" : path);
    const r = await googleApi<InspectResult>([SCOPES.webmasters], "POST", "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect", {
      inspectionUrl: url,
      siteUrl: site,
      languageCode: "es-419",
    });
    const now = new Date().toISOString();
    if (!r.ok) {
      await db.from("seo_url_checks").upsert({ tenant_id: tenantId, path, url, checked_at: now, error: r.error });
      // Cuota o permisos: no tiene sentido seguir con esta marca hoy.
      if (r.code === 429 || r.code === 403) return { n, error: r.error };
      continue;
    }
    const s = r.data.inspectionResult?.indexStatusResult ?? {};
    await db.from("seo_url_checks").upsert({
      tenant_id: tenantId,
      path,
      url,
      checked_at: now,
      last_crawl: s.lastCrawlTime ?? null,
      verdict: s.verdict ?? null,
      coverage: s.coverageState ?? null,
      indexing: s.indexingState ?? null,
      fetch_state: s.pageFetchState ?? null,
      google_canonical: s.googleCanonical ?? null,
      error: null,
    });
    n++;
  }
  return { n };
}

type GaRow = { dimensionValues?: { value: string }[]; metricValues?: { value: string }[] };
type GaBatch = { reports?: { rows?: GaRow[] }[] };

const ymd = (d: string) => `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}`;
const int = (v?: string) => Math.round(Number(v) || 0);

/** Baja de GA4 las visitas que llegaron desde Google, por día y página de entrada, y reescribe ese rango. */
async function syncGa(db: Db, tenantId: string, property: string, prevUntil: string | null): Promise<{ ok: true; from: string; to: string; rows: number } | { ok: false; error: string }> {
  const today = todayLima();
  const to = addDays(today, -1);
  const oldest = addDays(today, -GA_HISTORY_DAYS);
  const from = prevUntil ? (addDays(prevUntil, -GA_RECHECK_DAYS) > oldest ? addDays(prevUntil, -GA_RECHECK_DAYS) : oldest) : oldest;
  const channel = { filter: { fieldName: "sessionDefaultChannelGroup", inListFilter: { values: GOOGLE_CHANNELS } } };
  const dateRanges = [{ startDate: from, endDate: to }];
  const r = await googleApi<GaBatch>([SCOPES.analyticsRead], "POST", `https://analyticsdata.googleapis.com/v1beta/properties/${property}:batchRunReports`, {
    requests: [
      {
        dateRanges,
        dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }, { name: "landingPage" }],
        metrics: [{ name: "sessions" }, { name: "addToCarts" }, { name: "checkouts" }, { name: "ecommercePurchases" }, { name: "purchaseRevenue" }],
        dimensionFilter: channel,
        limit: 100000,
      },
      {
        dateRanges,
        dimensions: [{ name: "date" }, { name: "sessionDefaultChannelGroup" }, { name: "landingPage" }, { name: "eventName" }],
        metrics: [{ name: "eventCount" }],
        dimensionFilter: { andGroup: { expressions: [channel, { filter: { fieldName: "eventName", inListFilter: { values: ["add_payment_info", "whatsapp_click"] } } }] } },
        limit: 100000,
      },
    ],
  });
  if (!r.ok) return { ok: false, error: r.error };
  const [main, events] = r.data.reports ?? [];
  type Out = { tenant_id: string; day: string; landing: string; channel: string; sessions: number; carts: number; checkouts: number; orders: number; whatsapp: number; purchases: number; revenue: number };
  const rows = new Map<string, Out>();
  const get = (d: string, ch: string, landing: string) => {
    const lp = (landing || "(not set)").slice(0, 500);
    const k = `${d}|${ch}|${lp}`;
    if (!rows.has(k)) rows.set(k, { tenant_id: tenantId, day: ymd(d), landing: lp, channel: ch, sessions: 0, carts: 0, checkouts: 0, orders: 0, whatsapp: 0, purchases: 0, revenue: 0 });
    return rows.get(k)!;
  };
  for (const row of main?.rows ?? []) {
    const [d, ch, lp] = (row.dimensionValues ?? []).map((v) => v.value);
    const m = (row.metricValues ?? []).map((v) => v.value);
    const o = get(d, ch, lp);
    o.sessions += int(m[0]);
    o.carts += int(m[1]);
    o.checkouts += int(m[2]);
    o.purchases += int(m[3]);
    o.revenue = Math.round((o.revenue + (Number(m[4]) || 0)) * 100) / 100;
  }
  for (const row of events?.rows ?? []) {
    const [d, ch, lp, ev] = (row.dimensionValues ?? []).map((v) => v.value);
    const o = get(d, ch, lp);
    const n = int(row.metricValues?.[0]?.value);
    if (ev === "add_payment_info") o.orders += n;
    else if (ev === "whatsapp_click") o.whatsapp += n;
  }
  const del = await db.from("seo_ga_daily").delete().eq("tenant_id", tenantId).gte("day", from).lte("day", to);
  if (del.error) return { ok: false, error: del.error.message };
  const list = [...rows.values()];
  for (let i = 0; i < list.length; i += 1000) {
    const ins = await db.from("seo_ga_daily").insert(list.slice(i, i + 1000));
    if (ins.error) return { ok: false, error: ins.error.message };
  }
  return { ok: true, from, to, rows: list.length };
}

/** Fases 3 y 4 para todas las marcas (o una). Sin la migración 0039 no hace nada. */
export async function syncDeluxe(opts: { slug?: string; deadline?: number } = {}): Promise<DeluxeLine[]> {
  const db = serviceClient();
  const deadline = opts.deadline ?? Date.now() + 60_000;
  let q = db.from("tenants").select("id, slug");
  if (opts.slug) q = q.eq("slug", opts.slug);
  const [{ data: tenants }, { data: acc }, google] = await Promise.all([
    q,
    db.from("tenant_accounts").select("tenant_id, status, ga_property_id"),
    db.from("seo_google").select("tenant_id, site_url, status, ga_until"),
  ]);
  if (google.error) return []; // sin migración 0037
  const accOf = new Map(((acc ?? []) as { tenant_id: string; status: string; ga_property_id: string | null }[]).map((a) => [a.tenant_id, a]));
  const gOf = new Map(((google.data ?? []) as { tenant_id: string; site_url: string | null; status: string; ga_until?: string | null }[]).map((g) => [g.tenant_id, g]));
  const out: DeluxeLine[] = [];
  for (const t of (tenants ?? []) as { id: string; slug: string }[]) {
    const a = accOf.get(t.id);
    if (a?.status === "closed" || Date.now() > deadline) continue;
    const g = gOf.get(t.id);
    const line: DeluxeLine = { slug: t.slug, inspected: 0, ga: "sin GA4" };
    if (g?.status === "ok" && g.site_url) {
      const r = await inspectChanged(db, t.id, g.site_url).catch((e: unknown) => ({ n: 0, error: e instanceof Error ? e.message : "error" }));
      line.inspected = r.n;
      if (r.error) line.inspectError = r.error;
    }
    if (a?.ga_property_id && Date.now() < deadline) {
      const r = await syncGa(db, t.id, a.ga_property_id, g?.ga_until ?? null).catch((e: unknown) => ({ ok: false as const, error: e instanceof Error ? e.message : "error" }));
      const now = new Date().toISOString();
      if (r.ok) {
        await db.from("seo_google").upsert({ tenant_id: t.id, ga_status: "ok", ga_error: null, ga_until: r.to, ga_synced_at: now, ...(g?.ga_until ? {} : { ga_from: r.from }), updated_at: now });
        line.ga = `${r.rows} filas ${r.from}→${r.to}`;
      } else {
        await db.from("seo_google").upsert({ tenant_id: t.id, ga_status: "error", ga_error: r.error, ga_synced_at: now, updated_at: now });
        line.ga = `error: ${r.error}`;
      }
    }
    out.push(line);
  }
  return out;
}
