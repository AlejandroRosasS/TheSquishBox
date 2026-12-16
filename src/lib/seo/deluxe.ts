/**
 * Inteligencia SEO · fases 3 y 4 (Deluxe): tipos de seo_changes_report y seo_sales (migración 0039).
 * Sin dependencias de servidor: lo usan el admin de la marca y Shopin.
 */

export type Metrics = { clicks: number; impressions: number; position: number | null };
export type Impact = { scope: "page" | "site"; days: number; before: Metrics; after: Metrics };
export type UrlCheck = { checked_at: string; last_crawl: string | null; verdict: string | null; coverage: string | null; url: string; error: string | null; seen: boolean };

export type ChangeRow = {
  id: number;
  at: string;
  day: string;
  kind: "product" | "line" | "seo" | "note";
  path: string | null;
  field: string;
  label: string;
  before: string | null;
  after: string | null;
  by_me: boolean;
  impact: Impact | null;
  check: UrlCheck | null;
};

export type ChangesReport = { until: string | null; site_url: string | null; changes: ChangeRow[] };

export function changesFrom(raw: unknown): ChangesReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<ChangesReport>;
  return { until: r.until ?? null, site_url: r.site_url ?? null, changes: Array.isArray(r.changes) ? r.changes : [] };
}

/** Días mínimos después del cambio para comparar (con menos, Google todavía no refleja nada). */
export const MIN_IMPACT_DAYS = 7;

export const KIND_LABEL: Record<ChangeRow["kind"], string> = { product: "Producto", line: "Línea", seo: "Textos SEO", note: "Nota" };

/** Enlace a la inspección de URL en Search Console (para pedir a Google que la vuelva a revisar). */
export const inspectLink = (site: string | null, url: string | null) =>
  site && url ? `https://search.google.com/search-console/inspect?resource_id=${encodeURIComponent(site)}&id=${encodeURIComponent(url)}` : null;

export type SalesTotals = { sessions: number; carts: number; checkouts: number; orders: number; whatsapp: number; purchases: number; revenue: number };
export type SalesPage = { path: string; sessions: number; carts: number; orders: number; whatsapp: number; purchases: number; revenue: number; clicks: number; impressions: number };
export type SalesReport = {
  from: string;
  to: string;
  prev_from: string;
  prev_to: string;
  connected: boolean;
  ga: { status: string | null; error: string | null; from: string | null; until: string | null; synced_at: string | null } | null;
  totals: SalesTotals;
  prev: Pick<SalesTotals, "sessions" | "orders" | "whatsapp" | "purchases" | "revenue">;
  channels: { channel: string; sessions: number; orders: number; purchases: number; revenue: number }[];
  series: { day: string; sessions: number; orders: number; revenue: number }[];
  pages: SalesPage[];
};

export function salesFrom(raw: unknown): SalesReport | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Partial<SalesReport>;
  if (!r.from || !r.totals) return null;
  const n = (v: unknown) => Number(v) || 0;
  const t = r.totals as unknown as Record<string, unknown>;
  const p = (r.prev ?? {}) as unknown as Record<string, unknown>;
  return {
    from: r.from,
    to: r.to ?? r.from,
    prev_from: r.prev_from ?? r.from,
    prev_to: r.prev_to ?? r.from,
    connected: Boolean(r.connected),
    ga: r.ga ?? null,
    totals: { sessions: n(t.sessions), carts: n(t.carts), checkouts: n(t.checkouts), orders: n(t.orders), whatsapp: n(t.whatsapp), purchases: n(t.purchases), revenue: n(t.revenue) },
    prev: { sessions: n(p.sessions), orders: n(p.orders), whatsapp: n(p.whatsapp), purchases: n(p.purchases), revenue: n(p.revenue) },
    channels: (r.channels ?? []).map((c) => ({ ...c, sessions: n(c.sessions), orders: n(c.orders), purchases: n(c.purchases), revenue: n(c.revenue) })),
    series: r.series ?? [],
    pages: (r.pages ?? []).map((x) => ({ ...x, sessions: n(x.sessions), carts: n(x.carts), orders: n(x.orders), whatsapp: n(x.whatsapp), purchases: n(x.purchases), revenue: n(x.revenue), clicks: n(x.clicks), impressions: n(x.impressions) })),
  };
}

export const CHANNEL_LABEL: Record<string, string> = { "Organic Search": "Búsqueda de Google", "Organic Shopping": "Google Shopping (gratis)" };

export const fmtSoles = (n: number) => `S/ ${n.toLocaleString("es-PE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
