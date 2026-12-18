import type { MetadataRoute } from "next";
import type { TenantBundle } from "@/tenants";
import type { Product } from "./types";
import { visibleProducts } from "./catalog";
import { asset } from "./assets";
import { linePath, productPath, publicLines } from "./seo";
import { COMPLAINTS_ROUTE, CONTACT_ROUTE, LEGAL_ROUTES } from "./legal";
import { PARTY_ROUTE, isContactForm } from "./customOrder";
import { enabledCustomPages } from "./customPages";
import { LOCALES_ROUTE, localPath, publicLocales } from "./locales";
import { isPreviewHost, storeLive, validDomain } from "./hosts";
import { BASE_PATH, absoluteFrom } from "@/lib/basePath";

/** Rutas que nunca se indexan: admin, servidor y pasos de compra. */
export const PRIVATE_PATHS = ["/admin", "/api/", "/carrito", "/checkout", "/pedido/", "/resena/", "/cita/"];

export type Exposure =
  /** demo.*, *.vercel.app, localhost o SEO con «indexar» apagado: nada se indexa. */
  | "hidden"
  /** Dominio principal con la tienda aún en construcción: solo la portada (/pronto). */
  | "coming-soon"
  /** Tienda lanzada en el dominio principal. */
  | "live";

export function exposure(host: string, bundle: TenantBundle): Exposure {
  if (isPreviewHost(host) || !bundle.seo.indexing) return "hidden";
  return storeLive() ? "live" : "coming-soon";
}

/** Origen público: el dominio de la marca si está definido; si no, el host que pidió el archivo. */
export function siteOrigin(host: string, bundle: TenantBundle): string {
  return `https://${validDomain(bundle.tenant.domain) ?? host}${BASE_PATH}`;
}

/** La fecha más reciente (ISO) de las que hay; undefined si ninguna es válida. */
export function latest(...dates: (string | undefined | null)[]): string | undefined {
  let best: string | undefined;
  let bestMs = -Infinity;
  for (const d of dates) {
    const ms = d ? Date.parse(d) : NaN;
    if (Number.isFinite(ms) && ms > bestMs) [best, bestMs] = [new Date(ms).toISOString(), ms];
  }
  return best;
}

/**
 * Último cambio importante de la página de un producto: el producto en sí (texto, fotos, precio,
 * disponibilidad, SEO), el inicio de una campaña que le cambia el precio, o su reseña aprobada más nueva.
 * Nunca la hora actual ni la del deploy: sin fecha confiable devuelve undefined y el sitemap no pone `lastmod`.
 */
export function productLastmod(bundle: TenantBundle, p: Product): string | undefined {
  // Solo trae campaña la opción con oferta vigente (ver applyCampaigns): su inicio ya pasó.
  const campaignStarts = p.variants.map((v) => v.campaign?.startsAt);
  const review = bundle.reviews?.find((r) => r.productId === p.id)?.createdAt; // vienen de la más nueva a la más vieja
  return latest(p.updatedAt, ...campaignStarts, review);
}

/**
 * Páginas públicas de la tienda que van en el sitemap (sin carrito ni checkout ni direcciones que redirigen).
 * Sin `changefreq` ni `priority` (Google no los usa). `lastmod` solo donde hay una fecha confiable:
 * productos, sus líneas, el catálogo y la portada. Las páginas fijas (legales, contacto, locales) van sin fecha.
 */
export function sitemapEntries(bundle: TenantBundle, origin: string, mode: Exposure): MetadataRoute.Sitemap {
  if (mode === "hidden") return [];
  const url = (path: string) => `${origin}${path === "/" ? "" : path}`;
  if (mode === "coming-soon") return [{ url: url("/") }];

  const { tenant, catalog } = bundle;
  const products = visibleProducts(catalog);
  const dates = new Map(products.map((p) => [p.id, productLastmod(bundle, p)]));
  const lastmod = (d: string | undefined) => (d ? { lastModified: d } : {});
  const newestOf = (list: Product[]) => latest(...list.map((p) => dates.get(p.id)));

  const entries: MetadataRoute.Sitemap = [
    // Portada: sus textos (Admin › Textos) y los productos que muestra.
    { url: url("/"), ...lastmod(latest(bundle.docDates?.storefront, newestOf(products))) },
    { url: url("/tienda"), ...lastmod(newestOf(products)) },
  ];
  for (const l of publicLines(catalog)) entries.push({ url: url(linePath(l)), ...lastmod(newestOf(products.filter((p) => p.line === l.id))) });
  for (const p of products) {
    const images = p.images.map((src) => {
      const a = asset(tenant.slug, src);
      return a.startsWith("/") && !a.startsWith("//") ? absoluteFrom(origin, a) : a;
    });
    entries.push({ url: url(productPath(p)), ...lastmod(dates.get(p.id)), images: images.length ? images : undefined });
  }
  const locales = publicLocales(tenant);
  if (locales.length) entries.push({ url: url(LOCALES_ROUTE) });
  if (locales.length > 1) for (const l of locales) entries.push({ url: url(localPath(l, locales.length)) });
  for (const page of enabledCustomPages(tenant)) entries.push({ url: url(`/${page.path}`) });
  entries.push({ url: url(CONTACT_ROUTE) });
  if (tenant.customOrder.enabled && !isContactForm(tenant)) entries.push({ url: url(PARTY_ROUTE) });
  for (const path of [...Object.values(LEGAL_ROUTES), COMPLAINTS_ROUTE]) entries.push({ url: url(path) });
  return entries;
}

export function robotsRules(origin: string, mode: Exposure): MetadataRoute.Robots {
  if (mode === "hidden") return { rules: { userAgent: "*", disallow: "/" } };
  return { rules: { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS }, sitemap: `${origin}/sitemap.xml` };
}
