import { inDemo } from "@/lib/demo";
import { serviceClient } from "@/lib/db/service";
import { todayLima } from "@/lib/news";
import { seoRulesFrom } from "./access";
import { linksSettingsFrom, monthUsage, type LinksSettings, type UsageRow } from "./links";
import type { PlanId } from "@/lib/plans";

/**
 * Autoridad (solo servidor): enlaces hacia la tienda.
 * - Bing Webmaster Tools (GetLinkCounts / GetUrlLinks), gratis con la llave de API de la cuenta de Bing donde están
 *   las tiendas (platform_secrets 'bing' = { apiKey }). Semanal, todas las marcas; la ve Pro como referencia.
 * - DataForSEO Backlinks (summary + referring_domains), pago por uso (platform_secrets 'dataforseo' =
 *   { login, password }). Solo marcas con links_enabled y plan con links 'full'. Una automática al mes y las que
 *   pida la marca: las incluidas no cuestan; las extra llevan la tarifa de exceso, que se suma al próximo cobro.
 *   Tope de gasto por marca y mes (capUsd): al llegar, no se mide más.
 */

type Db = ReturnType<typeof serviceClient>;
export type LinksLine = { slug: string; bing?: string; dataforseo?: string };

const BING = "https://ssl.bing.com/webmaster/api.svc/json";
const DFS = "https://api.dataforseo.com/v3/backlinks";
const BING_PAGES = 5;
const BING_DETAIL_PAGES = 5;

async function secret<T>(db: Db, key: string): Promise<T | null> {
  const { data } = await db.from("platform_secrets").select("value").eq("key", key).maybeSingle();
  return (data?.value as T | undefined) ?? null;
}

export async function linksSettings(db: Db = serviceClient()): Promise<LinksSettings> {
  const { data } = await db.from("platform_settings").select("value").eq("key", "links").maybeSingle();
  return linksSettingsFrom(data?.value);
}

/** Origen público (como en Search Console) y dominio base de la marca. */
async function hostsOf(db: Db, tenantId: string): Promise<{ origin: string; domain: string } | null> {
  const { data } = await db.from("seo_page_daily").select("page").eq("tenant_id", tenantId).order("day", { ascending: false }).limit(1);
  let origin = (data?.[0] as { page?: string } | undefined)?.page ? new URL((data![0] as { page: string }).page).origin : null;
  if (!origin) {
    const { data: doc } = await db.from("site_docs").select("domain:body->>domain").eq("tenant_id", tenantId).eq("kind", "tenant").eq("stage", "published").maybeSingle();
    const d = ((doc as { domain?: string | null } | null)?.domain ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
    if (d && !d.startsWith("demo.")) origin = `https://${d}`;
  }
  if (!origin) return null;
  return { origin, domain: new URL(origin).hostname.replace(/^www\./, "") };
}

// ─────────── Bing ───────────

/** La API de Bing responde { d: … } con nombres en PascalCase; se lee sin depender de mayúsculas. */
const pick = (o: unknown, k: string): unknown => {
  if (!o || typeof o !== "object") return undefined;
  const hit = Object.keys(o).find((x) => x.toLowerCase() === k.toLowerCase());
  return hit ? (o as Record<string, unknown>)[hit] : undefined;
};

async function bingGet(apiKey: string, method: string, params: Record<string, string>): Promise<{ ok: true; d: unknown } | { ok: false; error: string }> {
  const q = new URLSearchParams({ ...params, apikey: apiKey });
  try {
    const res = await fetch(`${BING}/${method}?${q}`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    const text = await res.text();
    const j = text ? (JSON.parse(text) as unknown) : {};
    if (!res.ok) return { ok: false, error: String(pick(j, "Message") ?? `Bing respondió ${res.status}`) };
    return { ok: true, d: pick(j, "d") ?? j };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Bing no respondió." };
  }
}

async function bingCheck(db: Db, tenantId: string, apiKey: string): Promise<string> {
  const h = await hostsOf(db, tenantId);
  if (!h) return "sin dominio";
  const siteUrl = `${h.origin}/`;
  const pages: { url: string; count: number }[] = [];
  for (let page = 0; page < BING_PAGES; page++) {
    const r = await bingGet(apiKey, "GetLinkCounts", { siteUrl, page: String(page) });
    if (!r.ok) {
      await db.from("seo_links").insert({ tenant_id: tenantId, source: "bing", error: r.error });
      return `error: ${r.error}`;
    }
    const list = (pick(r.d, "Links") as unknown[] | undefined) ?? [];
    for (const l of list) pages.push({ url: String(pick(l, "Url") ?? ""), count: Number(pick(l, "Count")) || 0 });
    const total = Number(pick(r.d, "TotalPages")) || 0;
    if (page + 1 >= total || !list.length) break;
  }
  pages.sort((a, b) => b.count - a.count);
  // Webs distintas que enlazan (al menos): las de las páginas con más enlaces.
  const domains = new Set<string>();
  for (const p of pages.slice(0, BING_DETAIL_PAGES)) {
    const r = await bingGet(apiKey, "GetUrlLinks", { siteUrl, link: p.url, page: "0" });
    if (!r.ok) break;
    for (const x of (pick(r.d, "Details") as unknown[] | undefined) ?? []) {
      try {
        domains.add(new URL(String(pick(x, "Url") ?? "")).hostname.replace(/^www\./, ""));
      } catch {
        /* enlace sin URL válida */
      }
    }
  }
  const backlinks = pages.reduce((s, p) => s + p.count, 0);
  const { error } = await db.from("seo_links").insert({
    tenant_id: tenantId,
    source: "bing",
    backlinks,
    referring_domains: domains.size,
    top: pages.slice(0, 15).map((p) => ({ url: p.url, count: p.count })),
  });
  return error ? `error: ${error.message}` : `${backlinks} enlaces`;
}

// ─────────── DataForSEO ───────────

type DfsResp = { status_code?: number; status_message?: string; cost?: number; tasks?: { status_code?: number; status_message?: string; cost?: number; result?: Record<string, unknown>[] | null }[] };

async function dfsPost(cred: { login: string; password: string }, path: string, body: unknown): Promise<{ ok: true; cost: number; result: Record<string, unknown> } | { ok: false; error: string; cost: number }> {
  try {
    const res = await fetch(`${DFS}/${path}`, {
      method: "POST",
      headers: { authorization: `Basic ${Buffer.from(`${cred.login}:${cred.password}`).toString("base64")}`, "content-type": "application/json" },
      body: JSON.stringify([body]),
      cache: "no-store",
      signal: AbortSignal.timeout(60_000),
    });
    const j = (await res.json().catch(() => ({}))) as DfsResp;
    const t = j.tasks?.[0];
    const cost = Number(j.cost ?? t?.cost ?? 0) || 0;
    if (!res.ok || j.status_code !== 20000 || !t || t.status_code !== 20000) return { ok: false, error: t?.status_message ?? j.status_message ?? `DataForSEO respondió ${res.status}`, cost };
    return { ok: true, cost, result: t.result?.[0] ?? {} };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "DataForSEO no respondió.", cost: 0 };
  }
}

const int = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

/** Mide con DataForSEO y guarda la medición. Devuelve el costo real (US$). */
async function dataforseoCheck(db: Db, tenantId: string, cred: { login: string; password: string }): Promise<{ ok: true; cost: number } | { ok: false; error: string; cost: number }> {
  const h = await hostsOf(db, tenantId);
  if (!h) return { ok: false, error: "La marca no tiene dominio.", cost: 0 };
  const target = { target: h.domain, include_subdomains: true, internal_list_limit: 0, backlinks_status_type: "live" };
  const [sum, refs] = await Promise.all([
    dfsPost(cred, "summary/live", target),
    dfsPost(cred, "referring_domains/live", { target: h.domain, include_subdomains: true, backlinks_status_type: "live", limit: 100, order_by: ["rank,desc"] }),
  ]);
  const cost = sum.cost + refs.cost;
  if (!sum.ok) {
    await db.from("seo_links").insert({ tenant_id: tenantId, source: "dataforseo", error: sum.error });
    return { ok: false, error: sum.error, cost };
  }
  const { data: prevRows } = await db.from("seo_links").select("checked_at, referring_domains, top").eq("tenant_id", tenantId).eq("source", "dataforseo").is("error", null).order("checked_at", { ascending: false }).limit(1);
  const prev = prevRows?.[0] as { checked_at: string; referring_domains: number | null; top: { domain?: string }[] } | undefined;
  const items = refs.ok ? ((refs.result.items as Record<string, unknown>[] | null) ?? []) : [];
  const top = items.slice(0, 50).map((i) => ({ domain: String(i.domain ?? ""), backlinks: int(i.backlinks) ?? 0, rank: int(i.rank) ?? 0, first_seen: typeof i.first_seen === "string" ? i.first_seen.slice(0, 10) : null }));
  const prevSet = new Set((prev?.top ?? []).map((t) => t.domain).filter(Boolean));
  const nowSet = new Set(top.map((t) => t.domain));
  const { error } = await db.from("seo_links").insert({
    tenant_id: tenantId,
    source: "dataforseo",
    backlinks: int(sum.result.backlinks),
    referring_domains: int(sum.result.referring_domains),
    rank: int(sum.result.rank),
    spam_score: int(sum.result.backlinks_spam_score),
    new_domains: prev ? top.filter((t) => !prevSet.has(t.domain)).length : null,
    lost_domains: prev ? [...prevSet].filter((d) => !nowSet.has(d as string)).length : null,
    top,
    error: refs.ok ? null : `Lista de webs: ${refs.error}`,
  });
  if (error) return { ok: false, error: error.message, cost };
  return { ok: true, cost };
}

async function effectivePlan(db: Db, tenantId: string): Promise<{ plan: PlanId; comped: boolean; enabled: boolean }> {
  const [{ data: eff }, { data: acct }] = await Promise.all([
    db.rpc("seo_effective_plan", { tid: tenantId }),
    db.from("tenant_accounts").select("comped, links_enabled").eq("tenant_id", tenantId).maybeSingle(),
  ]);
  const plan = (eff === "pro" || eff === "deluxe" ? eff : "free") as PlanId;
  return { plan, comped: Boolean(acct?.comped), enabled: Boolean(acct?.links_enabled) };
}

async function usageOf(db: Db, tenantId: string): Promise<UsageRow[]> {
  const since = `${todayLima().slice(0, 7)}-01`;
  const { data } = await db.from("seo_links_usage").select("at, kind, cost_usd, fee_pen, billed_at").eq("tenant_id", tenantId).gte("at", since);
  return (data ?? []) as UsageRow[];
}

export type RefreshQuote = { included: boolean; feePen: number; left: number; blocked?: string };

/** Qué pasaría si la marca pide una medición ahora (sin medir). */
export async function quoteRefresh(tenantId: string): Promise<RefreshQuote> {
  const db = serviceClient();
  const [s, p, u, rulesRow, cred] = await Promise.all([
    linksSettings(db),
    effectivePlan(db, tenantId),
    usageOf(db, tenantId),
    db.from("platform_settings").select("value").eq("key", "seo_rules").maybeSingle(),
    secret<{ login: string; password: string }>(db, "dataforseo"),
  ]);
  const m = monthUsage(u, todayLima().slice(0, 7));
  const left = Math.max(0, s.includedPerMonth - m.count);
  const rules = seoRulesFrom(rulesRow.data?.value);
  // Marca en demo: DataForSEO cuesta por medición (Shopin igual puede medir para mostrarle el valor).
  if (await inDemo(db, tenantId)) return { included: false, feePen: 0, left, blocked: "Tu tienda todavía está en demo: los enlaces se miden cuando pase a producción." };
  if (rules[p.plan].links !== "full") return { included: false, feePen: 0, left, blocked: "Disponible en Deluxe." };
  if (!p.enabled) return { included: false, feePen: 0, left, blocked: "Pide a Shopin activar «Enlaces con DataForSEO» para tu tienda." };
  if (!cred) return { included: false, feePen: 0, left, blocked: "Falta configurar DataForSEO en Shopin." };
  if (m.costUsd + s.usdPerCheck > s.capUsd) return { included: false, feePen: 0, left, blocked: "Llegaste al tope de mediciones de este mes. Vuelve a intentar el próximo mes." };
  return left > 0 ? { included: true, feePen: 0, left } : { included: false, feePen: p.comped ? 0 : s.overagePen, left };
}

/** Medición pedida por la marca (o por Shopin). `acceptFee` = la marca aceptó la tarifa de exceso que vio. */
export async function refreshLinks(tenantId: string, by: string | null, acceptFee: number | null, opts: { shopin?: boolean } = {}): Promise<{ ok: true; text: string } | { ok: false; message: string; quote?: RefreshQuote }> {
  let q = await quoteRefresh(tenantId);
  // Shopin puede medir cualquier marca (para mostrarle el valor a una que no lo tiene): sin tarifa, con el mismo tope.
  if (opts.shopin && q.blocked && !/tope|Falta configurar/.test(q.blocked)) q = { included: true, feePen: 0, left: q.left };
  if (opts.shopin) q = { ...q, included: true, feePen: 0 };
  if (q.blocked) return { ok: false, message: q.blocked, quote: q };
  if (!q.included && q.feePen > 0 && acceptFee !== q.feePen) return { ok: false, message: "Confirma la tarifa de esta medición extra.", quote: q };
  const db = serviceClient();
  const cred = await secret<{ login: string; password: string }>(db, "dataforseo");
  // Sin llaves no se mide ni se registra nada (antes Shopin saltaba esta revisión y fallaba).
  if (!cred?.login || !cred?.password) return { ok: false, message: "Falta configurar DataForSEO en Shopin › Planes › Enlaces." };
  const r = await dataforseoCheck(db, tenantId, cred);
  // Solo se registra (y se cobra el exceso) si la medición salió; el costo se guarda igual, para el tope.
  await db.from("seo_links_usage").insert({ tenant_id: tenantId, kind: q.included ? "included" : "extra", cost_usd: r.cost, fee_pen: r.ok && !q.included ? q.feePen : 0, by });
  if (!r.ok) return { ok: false, message: `No se pudo medir: ${r.error}` };
  return { ok: true, text: q.included ? "Listo: enlaces actualizados." : q.feePen > 0 ? `Listo: enlaces actualizados. Se suman S/ ${q.feePen.toFixed(2)} a tu próximo cobro.` : "Listo: enlaces actualizados." };
}

/** Cron semanal: Bing para todas las marcas; DataForSEO una vez al mes para las activadas con plan que lo incluye. */
export async function syncLinks(opts: { slug?: string; deadline?: number; bingOnly?: boolean } = {}): Promise<LinksLine[]> {
  const db = serviceClient();
  const [bing, cred, s] = await Promise.all([secret<{ apiKey: string }>(db, "bing"), secret<{ login: string; password: string }>(db, "dataforseo"), linksSettings(db)]);
  let q = db.from("tenants").select("id, slug");
  if (opts.slug) q = q.eq("slug", opts.slug);
  const { data } = await q;
  const out: LinksLine[] = [];
  const month = todayLima().slice(0, 7);
  for (const b of (data ?? []) as { id: string; slug: string }[]) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    const line: LinksLine = { slug: b.slug };
    if (!bing?.apiKey && opts.bingOnly) line.bing = "falta la llave de Bing en Shopin › Planes";
    if (bing?.apiKey) line.bing = await bingCheck(db, b.id, bing.apiKey).catch((e: unknown) => `error: ${e instanceof Error ? e.message : "?"}`);
    if (cred?.login && cred?.password && !opts.bingOnly) {
      const p = await effectivePlan(db, b.id);
      const { data: rulesRow } = await db.from("platform_settings").select("value").eq("key", "seo_rules").maybeSingle();
      if (await inDemo(db, b.id)) line.dataforseo = "marca en demo: sin medición";
      else if (p.enabled && seoRulesFrom(rulesRow?.value)[p.plan].links === "full") {
        const u = await usageOf(db, b.id);
        const m = monthUsage(u, month);
        if (u.some((x) => x.kind === "auto" && x.at.slice(0, 7) === month)) line.dataforseo = "ya medida este mes";
        else if (m.costUsd + s.usdPerCheck > s.capUsd) line.dataforseo = "tope del mes";
        else {
          const r = await dataforseoCheck(db, b.id, cred);
          await db.from("seo_links_usage").insert({ tenant_id: b.id, kind: "auto", cost_usd: r.cost });
          line.dataforseo = r.ok ? `medida (US$ ${r.cost.toFixed(3)})` : `error: ${r.error}`;
        }
      }
    }
    out.push(line);
  }
  return out;
}
