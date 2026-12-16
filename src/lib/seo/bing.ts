import { randomBytes } from "node:crypto";
import { serviceClient } from "@/lib/db/service";

/**
 * Bing (solo servidor), igual que lo que Shopin hace con Google:
 * - Bing Webmaster API con la llave de la cuenta de Bing de la plataforma (platform_secrets 'bing' = { apiKey }):
 *   AddSite, etiqueta «msvalidate.01» en la tienda (seo.bingVerification), VerifySite, SubmitFeed (sitemap) y
 *   SubmitUrlBatch (todas las páginas del sitemap, dentro de la cuota diaria).
 * - IndexNow: cada tienda publica la llave en /indexnow.txt (platform_secrets 'indexnow' = { key }, una para todas)
 *   y un cron de Shopin avisa a Bing (y a Yandex, Seznam, Naver) las páginas cuyo lastmod del sitemap cambió.
 *   Google no usa IndexNow.
 */

type Db = ReturnType<typeof serviceClient>;
const API = "https://ssl.bing.com/webmaster/api.svc/json";
const INDEXNOW = "https://api.indexnow.org/indexnow";
export const INDEXNOW_PATH = "/indexnow.txt";

const pick = (o: unknown, k: string): unknown => {
  if (!o || typeof o !== "object") return undefined;
  const hit = Object.keys(o).find((x) => x.toLowerCase() === k.toLowerCase());
  return hit ? (o as Record<string, unknown>)[hit] : undefined;
};

async function bing(apiKey: string, method: string, body?: unknown, params: Record<string, string> = {}): Promise<{ ok: true; d: unknown } | { ok: false; error: string }> {
  const q = new URLSearchParams({ ...params, apikey: apiKey });
  try {
    const res = await fetch(`${API}/${method}?${q}`, {
      method: body === undefined ? "GET" : "POST",
      headers: body === undefined ? undefined : { "content-type": "application/json; charset=utf-8" },
      body: body === undefined ? undefined : JSON.stringify(body),
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    const text = await res.text();
    let j: unknown = {};
    try {
      j = text ? JSON.parse(text) : {};
    } catch {
      j = { Message: text.slice(0, 200) };
    }
    if (!res.ok) return { ok: false, error: String(pick(j, "Message") ?? `Bing respondió ${res.status}`) };
    return { ok: true, d: pick(j, "d") ?? j };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Bing no respondió." };
  }
}

export async function bingKey(db: Db = serviceClient()): Promise<string | null> {
  const { data } = await db.from("platform_secrets").select("value").eq("key", "bing").maybeSingle();
  const k = (data?.value as { apiKey?: string } | undefined)?.apiKey;
  return k?.trim() || null;
}

/** Llave de IndexNow (una para todas las tiendas). Shopin la crea la primera vez. */
export async function indexNowKey(db: Db = serviceClient(), create = false): Promise<string | null> {
  const { data } = await db.from("platform_secrets").select("value").eq("key", "indexnow").maybeSingle();
  const k = (data?.value as { key?: string } | undefined)?.key;
  if (k || !create) return k ?? null;
  const key = randomBytes(16).toString("hex");
  const { error } = await db.from("platform_secrets").upsert({ key: "indexnow", value: { key }, updated_at: new Date().toISOString() });
  return error ? null : key;
}

type SiteInfo = { url: string; verified: boolean; code: string | null };

async function siteInfo(apiKey: string, siteUrl: string): Promise<SiteInfo | null> {
  const r = await bing(apiKey, "GetUserSites");
  if (!r.ok || !Array.isArray(r.d)) return null;
  const norm = (u: string) => u.toLowerCase().replace(/\/+$/, "");
  const s = (r.d as unknown[]).find((x) => norm(String(pick(x, "Url") ?? "")) === norm(siteUrl));
  if (!s) return null;
  return { url: String(pick(s, "Url")), verified: pick(s, "IsVerified") === true, code: (pick(s, "AuthenticationCode") as string | null) ?? null };
}

/** Lee las URLs y lastmod del sitemap publicado de la tienda. */
export async function sitemapUrls(host: string): Promise<{ loc: string; lastmod: string | null }[]> {
  try {
    const res = await fetch(`https://${host}/sitemap.xml`, { cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!res.ok) return [];
    const xml = await res.text();
    return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)].map((m) => ({
      loc: (/<loc>([^<]+)<\/loc>/.exec(m[1])?.[1] ?? "").trim(),
      lastmod: /<lastmod>([^<]+)<\/lastmod>/.exec(m[1])?.[1]?.trim() ?? null,
    })).filter((u) => u.loc.startsWith(`https://${host}/`));
  } catch {
    return [];
  }
}

/** Avisa por IndexNow las URLs dadas (todas del mismo host). */
export async function indexNowPing(host: string, key: string, urls: string[]): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!urls.length) return { ok: true };
  try {
    const res = await fetch(INDEXNOW, {
      method: "POST",
      headers: { "content-type": "application/json; charset=utf-8" },
      body: JSON.stringify({ host, key, keyLocation: `https://${host}${INDEXNOW_PATH}`, urlList: urls.slice(0, 10_000) }),
      cache: "no-store",
      signal: AbortSignal.timeout(20_000),
    });
    // 200 = recibido, 202 = recibido y la llave se valida después.
    if (res.ok) return { ok: true };
    const why: Record<number, string> = { 400: "pedido inválido", 403: "la llave no coincide con /indexnow.txt", 422: "URLs de otro dominio", 429: "demasiados avisos" };
    return { ok: false, error: `IndexNow ${res.status}${why[res.status] ? `: ${why[res.status]}` : ""}` };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "IndexNow no respondió." };
  }
}

export type BingStep = { done: string[]; warnings: string[]; code: string | null; verified: boolean };

/**
 * Paso 1 (siempre): agrega https://<www>/ en Bing Webmaster y devuelve el código de la etiqueta msvalidate.01.
 * Si ya está verificado (p. ej. importado desde Search Console), no hace falta la etiqueta.
 */
export async function bingAddSite(apiKey: string, www: string): Promise<{ ok: true; site: SiteInfo } | { ok: false; message: string }> {
  const siteUrl = `https://${www}/`;
  let s = await siteInfo(apiKey, siteUrl);
  if (!s) {
    const add = await bing(apiKey, "AddSite", { siteUrl });
    if (!add.ok && !/exist/i.test(add.error)) return { ok: false, message: `Bing no agregó el sitio: ${add.error}` };
    s = await siteInfo(apiKey, siteUrl);
  }
  if (!s) return { ok: false, message: "Bing agregó el sitio pero no lo devuelve todavía. Prueba otra vez en un minuto." };
  return { ok: true, site: s };
}

export async function bingVerify(apiKey: string, www: string): Promise<boolean> {
  const r = await bing(apiKey, "VerifySite", { siteUrl: `https://${www}/` });
  return r.ok && r.d === true;
}

/** Paso 2 (con la tienda en producción y verificada): sitemap + todas las páginas por lote + IndexNow. */
export async function bingSubmitAll(apiKey: string, www: string, db: Db = serviceClient()): Promise<BingStep> {
  const siteUrl = `https://${www}/`;
  const out: BingStep = { done: [], warnings: [], code: null, verified: true };
  const feed = await bing(apiKey, "SubmitFeed", { siteUrl, feedUrl: `${siteUrl}sitemap.xml` });
  if (feed.ok) out.done.push("sitemap enviado");
  else out.warnings.push(`Sitemap: ${feed.error}`);
  const urls = (await sitemapUrls(www)).map((u) => u.loc);
  if (urls.length) {
    const quota = await bing(apiKey, "GetUrlSubmissionQuota", undefined, { siteUrl });
    const daily = quota.ok ? Number(pick(quota.d, "DailyQuota")) || 0 : 10;
    const batch = urls.slice(0, Math.max(0, daily));
    if (batch.length) {
      const sub = await bing(apiKey, "SubmitUrlBatch", { siteUrl, urlList: batch });
      if (sub.ok) out.done.push(`${batch.length} ${batch.length === 1 ? "página enviada" : "páginas enviadas"}`);
      else out.warnings.push(`Páginas: ${sub.error}`);
    }
    if (batch.length < urls.length) out.warnings.push(`Cuota de hoy: ${batch.length} de ${urls.length} páginas (IndexNow avisa el resto)`);
    const key = await indexNowKey(db, true);
    if (key) {
      const p = await indexNowPing(www, key, urls);
      if (p.ok) out.done.push("IndexNow avisado");
      else out.warnings.push(p.error);
    }
  } else out.warnings.push(`No se pudo leer https://${www}/sitemap.xml`);
  return out;
}

/* ─────────── Cron: IndexNow con lo que cambió ─────────── */

export type IndexNowLine = { slug: string; sent?: number; error?: string; skipped?: string };

/** Marcas en producción y su host www (como la lista de lanzamiento). */
async function liveBrands(db: Db, slug?: string): Promise<{ id: string; slug: string; www: string }[]> {
  let q = db.from("tenants").select("id, slug, domains");
  if (slug) q = q.eq("slug", slug);
  const { data: tenants } = await q;
  const out: { id: string; slug: string; www: string }[] = [];
  for (const t of (tenants ?? []) as { id: string; slug: string; domains: string[] | null }[]) {
    const [{ data: acct }, { data: doc }] = await Promise.all([
      db.from("tenant_accounts").select("status, base_domain").eq("tenant_id", t.id).maybeSingle(),
      db.from("site_docs").select("domain:body->>domain").eq("tenant_id", t.id).eq("kind", "tenant").eq("stage", "published").maybeSingle(),
    ]);
    if (acct?.status !== "active") continue;
    const base =
      (acct.base_domain as string | null) ??
      [(doc as { domain?: string | null } | null)?.domain, ...(t.domains ?? [])]
        .map((d) => (d ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^(www|demo)\./, ""))
        .find((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d));
    if (base) out.push({ id: t.id, slug: t.slug, www: `www.${base}` });
  }
  return out;
}

/**
 * Cada hora: para cada marca en producción lee su sitemap y avisa por IndexNow las URLs con lastmod posterior
 * al último aviso (platform_settings 'indexnow:<slug>'). La primera vez avisa todas.
 */
export async function syncIndexNow(opts: { slug?: string; deadline?: number } = {}): Promise<IndexNowLine[]> {
  const db = serviceClient();
  const key = await indexNowKey(db, true);
  if (!key) return [{ slug: "*", error: "no se pudo crear la llave de IndexNow" }];
  const out: IndexNowLine[] = [];
  for (const b of await liveBrands(db, opts.slug)) {
    if (opts.deadline && Date.now() > opts.deadline) break;
    const k = `indexnow:${b.slug}`;
    const { data: row } = await db.from("platform_settings").select("value").eq("key", k).maybeSingle();
    const prev = row?.value as { at?: string; host?: string; lastError?: string } | undefined;
    // La llave debe verse en la tienda (despliegue con /indexnow.txt); si no, no se avisa.
    const check = await fetch(`https://${b.www}${INDEXNOW_PATH}`, { cache: "no-store", signal: AbortSignal.timeout(10_000) }).then((r) => (r.ok ? r.text() : "")).catch(() => "");
    if (check.trim() !== key) {
      out.push({ slug: b.slug, skipped: `${INDEXNOW_PATH} todavía no muestra la llave` });
      continue;
    }
    const since = prev?.host === b.www && prev.at ? Date.parse(prev.at) : 0;
    const urls = (await sitemapUrls(b.www)).filter((u) => !since || (u.lastmod ? Date.parse(u.lastmod) > since : false)).map((u) => u.loc);
    const now = new Date().toISOString();
    if (!urls.length) {
      out.push({ slug: b.slug, sent: 0 });
      continue;
    }
    const p = await indexNowPing(b.www, key, urls);
    await db.from("platform_settings").upsert({
      key: k,
      value: p.ok ? { at: now, host: b.www, sent: urls.length } : { ...(prev ?? {}), lastError: p.error, errorAt: now },
      updated_at: now,
    });
    out.push(p.ok ? { slug: b.slug, sent: urls.length } : { slug: b.slug, error: p.error });
  }
  return out;
}
