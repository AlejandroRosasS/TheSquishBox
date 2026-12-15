import { serviceClient } from "@/lib/db/service";
import { validDomain } from "@/lib/hosts";
import { todayLima } from "@/lib/news";
import { SCOPES, googleApi } from "@/lib/shopin/google";

/**
 * Inteligencia SEO · sincronización diaria con Google Search Console (solo servidor, solo Shopin:
 * la cuenta de servicio GA_SERVICE_ACCOUNT vive en ese proyecto). Guarda en la base, así el panel no
 * consulta a Google cada vez que alguien entra.
 *
 * - Incremental e idempotente: borra y vuelve a escribir el rango que baja. Siempre rehace los últimos
 *   4 días cubiertos, porque Google corrige los datos recientes.
 * - Carga inicial hacia atrás en tramos de 90 días hasta 16 meses (lo que Google guarda); si no alcanza
 *   el tiempo, sigue al día siguiente.
 * - Cada corrida queda en seo_sync_runs. Sin acceso a la propiedad = estado «no_access», no un error mudo.
 */

const WM = "https://www.googleapis.com/webmasters/v3";
const HISTORY_DAYS = 486; // 16 meses
const CHUNK_DAYS = 90;
const FIRST_RECENT_DAYS = 30;
const RECHECK_DAYS = 3;
const ROW_LIMIT = 25_000;

type Db = ReturnType<typeof serviceClient>;
type Row = { keys?: string[]; clicks?: number; impressions?: number; position?: number };

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const minDay = (a: string, b: string) => (a < b ? a : b);
const maxDay = (a: string, b: string) => (a > b ? a : b);

/** Propiedades de Search Console a las que la cuenta de servicio tiene acceso. */
export async function gscSites(): Promise<{ ok: true; sites: { siteUrl: string; permissionLevel: string }[] } | { ok: false; error: string }> {
  const r = await googleApi<{ siteEntry?: { siteUrl: string; permissionLevel: string }[] }>([SCOPES.webmasters], "GET", `${WM}/sites`);
  if (!r.ok) return { ok: false, error: r.error };
  return { ok: true, sites: (r.data.siteEntry ?? []).filter((s) => s.permissionLevel !== "siteUnverifiedUser") };
}

/** Elige la propiedad de la marca: primero la de dominio (cubre www y sin www), luego la de prefijo. */
export function pickSite(domain: string, sites: string[]): string | null {
  const apex = domain.replace(/^www\./, "");
  const wanted = [`sc-domain:${apex}`, `https://${domain}/`, `https://www.${apex}/`, `https://${apex}/`];
  return wanted.find((w) => sites.includes(w)) ?? null;
}

type BrandRow = { id: string; slug: string; name: string; domain: string | null };

async function brands(db: Db, slug?: string): Promise<BrandRow[]> {
  let q = db.from("tenants").select("id, slug, name, domains").order("created_at");
  if (slug) q = q.eq("slug", slug);
  const [t, docs, acc] = await Promise.all([
    q,
    db.from("site_docs").select("tenant_id, domain:body->>domain").eq("kind", "tenant").eq("stage", "published"),
    db.from("tenant_accounts").select("tenant_id, status"),
  ]);
  if (t.error) throw new Error(t.error.message);
  const docDomain = new Map(((docs.data ?? []) as { tenant_id: string; domain: string | null }[]).map((d) => [d.tenant_id, d.domain ?? ""]));
  const closed = new Set(((acc.data ?? []) as { tenant_id: string; status: string }[]).filter((a) => a.status === "closed").map((a) => a.tenant_id));
  return ((t.data ?? []) as { id: string; slug: string; name: string; domains: string[] | null }[])
    .filter((b) => !closed.has(b.id))
    .map((b) => ({
      id: b.id,
      slug: b.slug,
      name: b.name,
      domain: validDomain(docDomain.get(b.id)) ?? (b.domains ?? []).map((d) => validDomain(d)).find(Boolean) ?? null,
    }));
}

/** Baja todas las filas de un tipo de reporte (pagina de a 25,000). */
async function query(site: string, from: string, to: string, dimensions: string[], counter: { n: number }): Promise<Row[]> {
  const out: Row[] = [];
  for (let start = 0; ; start += ROW_LIMIT) {
    counter.n++;
    const r = await googleApi<{ rows?: Row[] }>([SCOPES.webmasters], "POST", `${WM}/sites/${encodeURIComponent(site)}/searchAnalytics/query`, {
      startDate: from,
      endDate: to,
      dimensions,
      type: "web",
      dataState: "all",
      rowLimit: ROW_LIMIT,
      startRow: start,
    });
    if (!r.ok) throw new Error(r.error);
    const rows = r.data.rows ?? [];
    out.push(...rows);
    if (rows.length < ROW_LIMIT) return out;
  }
}

async function replace(db: Db, table: string, tenantId: string, from: string, to: string, rows: Record<string, unknown>[]) {
  const del = await db.from(table).delete().eq("tenant_id", tenantId).gte("day", from).lte("day", to);
  if (del.error) throw new Error(`${table}: ${del.error.message}`);
  for (let i = 0; i < rows.length; i += 1000) {
    const ins = await db.from(table).insert(rows.slice(i, i + 1000));
    if (ins.error) throw new Error(`${table}: ${ins.error.message}`);
  }
}

const num = (v: number | undefined) => Math.round(v ?? 0);
const pos = (v: number | undefined) => (v == null ? null : Math.round(v * 100) / 100);

/** Baja y guarda un rango de días. Devuelve cuántas filas escribió. */
async function syncRange(db: Db, tenantId: string, site: string, from: string, to: string, counter: { n: number }): Promise<number> {
  const [daily, pages, detail] = await Promise.all([
    query(site, from, to, ["date"], counter),
    query(site, from, to, ["date", "page"], counter),
    query(site, from, to, ["date", "query", "page", "device"], counter),
  ]);
  const d = daily.map((r) => ({ tenant_id: tenantId, day: r.keys![0], clicks: num(r.clicks), impressions: num(r.impressions), position: pos(r.position) }));
  const p = pages.map((r) => ({ tenant_id: tenantId, day: r.keys![0], page: r.keys![1], clicks: num(r.clicks), impressions: num(r.impressions), position: pos(r.position) }));
  const q = detail.map((r) => ({ tenant_id: tenantId, day: r.keys![0], query: r.keys![1], page: r.keys![2], device: r.keys![3], clicks: num(r.clicks), impressions: num(r.impressions), position: pos(r.position) }));
  await replace(db, "seo_daily", tenantId, from, to, d);
  await replace(db, "seo_page_daily", tenantId, from, to, p);
  await replace(db, "seo_query_daily", tenantId, from, to, q);
  return d.length + p.length + q.length;
}

export type SeoSyncLine = { slug: string; status: "ok" | "no_access" | "error" | "skipped"; line: string };

type GoogleRow = { site_url: string | null; status: string; data_from: string | null; data_until: string | null };

async function syncBrand(db: Db, b: BrandRow, sites: string[], deadline: number, mode: "recent" | "backfill"): Promise<SeoSyncLine> {
  const now = new Date().toISOString();
  const prev = (await db.from("seo_google").select("site_url, status, data_from, data_until").eq("tenant_id", b.id).maybeSingle()).data as GoogleRow | null;
  const site = b.domain ? pickSite(b.domain, sites) : null;
  if (!site) {
    const msg = b.domain
      ? `La cuenta de servicio no tiene acceso a ${b.domain} en Search Console.`
      : "La marca todavía no tiene dominio.";
    await db.from("seo_google").upsert({ tenant_id: b.id, site_url: null, status: "no_access", last_error: msg, last_sync_at: now, updated_at: now });
    return { slug: b.slug, status: "no_access", line: msg };
  }
  // Si cambió la propiedad (p. ej. de prefijo a dominio), se vuelve a cargar todo.
  const same = prev?.site_url === site;
  const today = todayLima();
  const end = addDays(today, -1);
  const oldest = addDays(today, -HISTORY_DAYS);
  let dataFrom = same ? prev?.data_from ?? null : null;
  let dataUntil = same ? prev?.data_until ?? null : null;

  const run = await db.from("seo_sync_runs").insert({ tenant_id: b.id }).select("id").single();
  const runId = (run.data as { id: number } | null)?.id;
  const counter = { n: 0 };
  let rows = 0;
  let first: string | null = null;
  try {
    // 1. Lo reciente: desde 3 días antes de lo último cubierto (o los últimos 30 días la primera vez).
    const recentFrom = dataUntil ? maxDay(oldest, addDays(dataUntil, -RECHECK_DAYS)) : addDays(end, -(FIRST_RECENT_DAYS - 1));
    // Si hubo un hueco grande, se recupera en tramos.
    for (let from = recentFrom; mode === "recent" && from <= end && Date.now() < deadline; ) {
      const to = minDay(end, addDays(from, CHUNK_DAYS - 1));
      rows += await syncRange(db, b.id, site, from, to, counter);
      first ??= from;
      dataUntil = to;
      dataFrom = dataFrom ? minDay(dataFrom, from) : from;
      from = addDays(to, 1);
    }
    // 2. Carga inicial hacia atrás, hasta 16 meses, mientras alcance el tiempo.
    while (mode === "backfill" && dataFrom && dataFrom > oldest && Date.now() < deadline) {
      const to = addDays(dataFrom, -1);
      const from = maxDay(oldest, addDays(to, -(CHUNK_DAYS - 1)));
      rows += await syncRange(db, b.id, site, from, to, counter);
      dataFrom = from;
    }
    // 3. Más de 16 meses: se borra el detalle por consulta y por página; quedan los totales diarios de la tienda
    //    (seo_daily, una fila por día) para los gráficos largos.
    await db.from("seo_query_daily").delete().eq("tenant_id", b.id).lt("day", oldest);
    await db.from("seo_page_daily").delete().eq("tenant_id", b.id).lt("day", oldest);

    await db.from("seo_google").upsert({ tenant_id: b.id, site_url: site, status: "ok", last_error: null, last_sync_at: now, data_from: dataFrom, data_until: dataUntil, updated_at: now });
    if (runId) await db.from("seo_sync_runs").update({ finished_at: new Date().toISOString(), ok: true, day_from: dataFrom, day_to: dataUntil, rows, requests: counter.n }).eq("id", runId);
    const pending = dataFrom && dataFrom > oldest ? ` · carga inicial hasta ${dataFrom}, sigue mañana` : "";
    return { slug: b.slug, status: "ok", line: `${site}: ${rows} filas, ${counter.n} consultas${pending}` };
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Error desconocido";
    // Lo que sí se guardó antes del error queda (el rango se reescribe completo la próxima vez).
    await db.from("seo_google").upsert({ tenant_id: b.id, site_url: site, status: "error", last_error: msg, last_sync_at: now, data_from: dataFrom, data_until: dataUntil, updated_at: now });
    if (runId) await db.from("seo_sync_runs").update({ finished_at: new Date().toISOString(), ok: false, day_from: first, day_to: dataUntil, rows, requests: counter.n, message: msg }).eq("id", runId);
    return { slug: b.slug, status: "error", line: msg };
  }
}

/** Sincroniza todas las marcas (cron) o una sola (botón en Shopin › Ficha). */
export async function syncSeo(opts: { slug?: string; budgetMs?: number } = {}): Promise<SeoSyncLine[]> {
  const db = serviceClient();
  const deadline = Date.now() + (opts.budgetMs ?? 240_000);
  const list = await brands(db, opts.slug);
  const sites = await gscSites();
  if (!sites.ok) {
    const now = new Date().toISOString();
    for (const b of list) await db.from("seo_google").upsert({ tenant_id: b.id, status: "error", last_error: sites.error, last_sync_at: now, updated_at: now });
    return list.map((b) => ({ slug: b.slug, status: "error" as const, line: sites.error }));
  }
  const urls = sites.sites.map((s) => s.siteUrl);
  // Primero lo reciente de todas las marcas; con el tiempo que sobre, la carga inicial hacia atrás.
  const out: SeoSyncLine[] = [];
  for (const b of list) {
    if (Date.now() > deadline) {
      out.push({ slug: b.slug, status: "skipped", line: "Sin tiempo en esta corrida; sigue mañana." });
      continue;
    }
    out.push(await syncBrand(db, b, urls, deadline, "recent"));
  }
  for (const line of out) {
    if (line.status !== "ok" || Date.now() > deadline) continue;
    const b = list.find((x) => x.slug === line.slug)!;
    const back = await syncBrand(db, b, urls, deadline, "backfill");
    line.line += ` · atrás: ${back.line}`;
    if (back.status === "error") line.status = "error";
  }
  return out;
}
