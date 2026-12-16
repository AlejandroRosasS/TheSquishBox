import { serviceClient } from "@/lib/db/service";

/**
 * Inteligencia SEO · velocidad en celular (solo servidor, cron semanal de Shopin y botón «Medir velocidad»).
 * PageSpeed Insights v5 (gratis): puntaje de rendimiento y Core Web Vitals de laboratorio, más los datos reales de
 * Chrome (CrUX) cuando la página tiene suficientes visitas. Mide el inicio y las 3 páginas con más clics de Google.
 * Con PAGESPEED_API_KEY (llave de API del proyecto de Google Cloud de Shopin) la cuota es de 25,000 al día;
 * sin llave Google la limita mucho.
 */

type Db = ReturnType<typeof serviceClient>;
export type SpeedLine = { slug: string; measured: number; skipped?: string; error?: string };

const PSI = "https://www.googleapis.com/pagespeedonline/v5/runPagespeed";
const EXTRA_PAGES = 3;
const EVERY_MS = 6 * 86_400_000; // una vez por semana (con un día de margen)

type Psi = {
  lighthouseResult?: {
    categories?: { performance?: { score?: number | null } };
    audits?: Record<string, { numericValue?: number }>;
  };
  loadingExperience?: {
    overall_category?: string;
    metrics?: Record<string, { percentile?: number }>;
  };
  error?: { message?: string };
};

const n = (v: number | undefined) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);

/** Mide una URL en celular. */
export async function measure(url: string): Promise<{ ok: true; row: Record<string, unknown> } | { ok: false; error: string }> {
  const q = new URLSearchParams({ url, strategy: "mobile", category: "performance", locale: "es" });
  const key = process.env.PAGESPEED_API_KEY;
  if (key) q.set("key", key);
  try {
    const res = await fetch(`${PSI}?${q}`, { cache: "no-store", signal: AbortSignal.timeout(90_000) });
    const j = (await res.json().catch(() => ({}))) as Psi;
    if (!res.ok) return { ok: false, error: j.error?.message ?? `PageSpeed respondió ${res.status}` };
    const a = j.lighthouseResult?.audits ?? {};
    const score = j.lighthouseResult?.categories?.performance?.score;
    const m = j.loadingExperience?.metrics ?? {};
    const fieldCls = m.CUMULATIVE_LAYOUT_SHIFT_SCORE?.percentile;
    return {
      ok: true,
      row: {
        score: typeof score === "number" ? Math.round(score * 100) : null,
        lcp_ms: n(a["largest-contentful-paint"]?.numericValue),
        cls: typeof a["cumulative-layout-shift"]?.numericValue === "number" ? Math.round(a["cumulative-layout-shift"].numericValue * 1000) / 1000 : null,
        tbt_ms: n(a["total-blocking-time"]?.numericValue),
        fcp_ms: n(a["first-contentful-paint"]?.numericValue),
        field_lcp_ms: n(m.LARGEST_CONTENTFUL_PAINT_MS?.percentile),
        field_inp_ms: n(m.INTERACTION_TO_NEXT_PAINT?.percentile),
        field_cls: typeof fieldCls === "number" ? fieldCls / 100 : null,
        field_category: j.loadingExperience?.overall_category ?? null,
        error: null,
      },
    };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "PageSpeed no respondió." };
  }
}

/** Origen público de la tienda: el de sus páginas en Search Console o el dominio publicado. */
async function originOf(db: Db, tenantId: string): Promise<string | null> {
  const { data } = await db.from("seo_page_daily").select("page").eq("tenant_id", tenantId).order("day", { ascending: false }).limit(1);
  const page = (data?.[0] as { page?: string } | undefined)?.page;
  if (page) return new URL(page).origin;
  const { data: doc } = await db.from("site_docs").select("domain:body->>domain").eq("tenant_id", tenantId).eq("kind", "tenant").eq("stage", "published").maybeSingle();
  const d = ((doc as { domain?: string | null } | null)?.domain ?? "").trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  return d ? `https://${d}` : null;
}

/** Inicio + las páginas con más clics de Google en 28 días (sin repetir ni parámetros). */
async function pagesOf(db: Db, tenantId: string, origin: string): Promise<string[]> {
  const since = new Date(Date.now() - 28 * 86_400_000).toISOString().slice(0, 10);
  const { data } = await db.from("seo_page_daily").select("page, clicks, impressions").eq("tenant_id", tenantId).gte("day", since).limit(5000);
  const sum = new Map<string, number>();
  for (const r of (data ?? []) as { page: string; clicks: number; impressions: number }[]) {
    let path: string;
    try {
      const u = new URL(r.page);
      if (u.origin !== origin) continue;
      path = u.pathname.replace(/\/$/, "") || "/";
    } catch {
      continue;
    }
    sum.set(path, (sum.get(path) ?? 0) + r.clicks * 100 + r.impressions);
  }
  const top = [...sum.entries()].filter(([p]) => p !== "/").sort((a, b) => b[1] - a[1]).slice(0, EXTRA_PAGES).map(([p]) => p);
  return ["/", ...(top.length ? top : ["/tienda"])];
}

/** Mide una marca (todas sus páginas en paralelo). */
async function speedBrand(db: Db, b: { id: string; slug: string }, force: boolean): Promise<SpeedLine> {
  if (!force) {
    const { data } = await db.from("seo_speed").select("checked_at").eq("tenant_id", b.id).order("checked_at", { ascending: false }).limit(1);
    const last = (data?.[0] as { checked_at?: string } | undefined)?.checked_at;
    if (last && Date.now() - new Date(last).getTime() < EVERY_MS) return { slug: b.slug, measured: 0, skipped: "medida esta semana" };
  }
  const origin = await originOf(db, b.id);
  if (!origin) return { slug: b.slug, measured: 0, skipped: "sin dominio" };
  const paths = await pagesOf(db, b.id, origin);
  const results = await Promise.all(paths.map(async (path) => ({ path, url: origin + (path === "/" ? "/" : path), r: await measure(origin + (path === "/" ? "/" : path)) })));
  const now = new Date().toISOString();
  let measured = 0;
  let error: string | undefined;
  for (const { path, url, r } of results) {
    if (r.ok) measured++;
    else error = r.error;
    const row = r.ok ? r.row : { error: r.error };
    // Si falla, se guarda el error pero se conservan los números de la medición anterior.
    const { error: e } = await db.from("seo_speed").upsert({ tenant_id: b.id, path, url, strategy: "mobile", checked_at: now, ...row }, { onConflict: "tenant_id,path,strategy" });
    if (e) error = e.message;
  }
  return { slug: b.slug, measured, ...(error ? { error } : {}) };
}

/** Todas las marcas con dominio (o una sola, con `slug`). `force` mide aunque ya se haya medido esta semana. */
export async function syncSpeed(opts: { slug?: string; force?: boolean } = {}): Promise<SpeedLine[]> {
  const db = serviceClient();
  let q = db.from("tenants").select("id, slug");
  if (opts.slug) q = q.eq("slug", opts.slug);
  const { data } = await q;
  const brands = (data ?? []) as { id: string; slug: string }[];
  // De a 3 marcas a la vez: cada medición tarda 10 a 30 segundos.
  const out: SpeedLine[] = [];
  // Lo que no alcanza en 2 minutos y medio queda para el lunes siguiente (o el botón de la Ficha).
  const deadline = Date.now() + 150_000;
  for (let i = 0; i < brands.length; i += 3) {
    if (Date.now() > deadline) {
      out.push(...brands.slice(i).map((b): SpeedLine => ({ slug: b.slug, measured: 0, skipped: "sin tiempo" })));
      break;
    }
    const batch = brands.slice(i, i + 3).map((b) =>
      speedBrand(db, b, Boolean(opts.force)).catch((e: unknown): SpeedLine => ({ slug: b.slug, measured: 0, error: e instanceof Error ? e.message : "error" })),
    );
    out.push(...(await Promise.all(batch)));
  }
  return out;
}
