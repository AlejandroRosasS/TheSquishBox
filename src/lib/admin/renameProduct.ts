import { slugify } from "./newProduct";

/**
 * Dirección del producto (/p/<dirección>): validar y mover las referencias cuando cambia.
 * La dirección vieja queda en `oldSlugs` y la tienda la redirige a la nueva.
 */

/** Texto escrito → dirección válida (minúsculas, números y guiones). */
export const cleanSlug = (s: string) => slugify(s).slice(0, 80).replace(/-$/, "");

/** Problema con la dirección elegida, o null si sirve. `taken` = direcciones (actuales y viejas) de los OTROS productos. */
export function slugProblem(slug: string, taken: Set<string>): string | null {
  if (!slug) return "Ponle una dirección al producto";
  if (slug === "nuevo") return "«nuevo» está reservado: elige otra dirección";
  if (taken.has(slug)) return "Ya hay otro producto con esa dirección";
  return null;
}

/** Direcciones ocupadas por los demás productos (incluidas sus direcciones anteriores, que siguen redirigiendo). */
export function takenSlugs(products: { id: string; oldSlugs?: string[] }[], except?: string): Set<string> {
  const s = new Set<string>();
  for (const p of products) if (p.id !== except) [p.id, ...(p.oldSlugs ?? [])].forEach((x) => s.add(x));
  return s;
}

/** Historial de direcciones al pasar de `from` a `to` (sin repetir; si vuelve a una vieja, esa deja de redirigir). */
export function nextOldSlugs(old: string[] | undefined, from: string, to: string): string[] {
  return [...(old ?? []).filter((s) => s !== from && s !== to), from];
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const renameKey = (o: unknown, from: string, to: string) =>
  isObj(o) && from in o ? Object.fromEntries(Object.entries(o).map(([k, v]) => [k === from ? to : k, v])) : o;

/** Documento SEO: textos por producto, categoría de Google y foto para Google van por id del producto. */
export function renameInSeo(body: unknown, from: string, to: string): unknown {
  if (!isObj(body)) return body;
  const out: Obj = { ...body, products: renameKey(body.products, from, to), googleImages: renameKey(body.googleImages, from, to) };
  if (isObj(body.googleCategories)) out.googleCategories = { ...body.googleCategories, products: renameKey(body.googleCategories.products, from, to) };
  for (const k of ["products", "googleImages"]) if (out[k] === undefined) delete out[k];
  return out;
}

/** Documento de textos: destacados de Inicio (ids) y links de Novedades (/p/<id>). */
export function renameInTexts(body: unknown, from: string, to: string): unknown {
  if (!isObj(body)) return body;
  const out: Obj = { ...body };
  if (isObj(body.featured) && Array.isArray(body.featured.productIds))
    out.featured = { ...body.featured, productIds: body.featured.productIds.map((x) => (x === from ? to : x)) };
  if (isObj(body.news) && Array.isArray(body.news.items)) {
    const re = new RegExp(`/p/${from.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[?#/])`);
    out.news = { ...body.news, items: body.news.items.map((it) => (isObj(it) && typeof it.href === "string" ? { ...it, href: it.href.replace(re, `/p/${to}`) } : it)) };
  }
  return out;
}
