import type { SupabaseClient } from "@supabase/supabase-js";
import type { Seo } from "@/lib/types";

type SeoLike = Partial<Pick<Seo, "products" | "pages" | "googleImages" | "googleCategories">> | null | undefined;

const changedKeys = (a: Record<string, unknown> | undefined, b: Record<string, unknown> | undefined) => {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...keys].filter((k) => JSON.stringify(a?.[k] ?? null) !== JSON.stringify(b?.[k] ?? null));
};

/**
 * Qué productos y líneas cambian para Google al publicar SEO: título/descripción del producto,
 * foto para Google, categoría de Shopping (del producto o de su línea) y título/descripción de la línea.
 */
export function seoChanges(prev: SeoLike, next: SeoLike): { products: string[]; lines: string[] } {
  const products = new Set([
    ...changedKeys(prev?.products, next?.products),
    ...changedKeys(prev?.googleImages, next?.googleImages),
    ...changedKeys(prev?.googleCategories?.products, next?.googleCategories?.products),
  ]);
  const lines = new Set(changedKeys(prev?.googleCategories?.lines, next?.googleCategories?.lines));
  const prefix = "linea:"; // = lineSeoKey("") de src/lib/seo.ts (sin importarlo: esto corre en el navegador)
  for (const k of changedKeys(prev?.pages, next?.pages)) if (k.startsWith(prefix)) lines.add(k.slice(prefix.length));
  return { products: [...products], lines: [...lines] };
}

/**
 * Marca como modificados (updated_at) los productos cuya página cambió por SEO, para que el sitemap
 * le avise a Google con `lastmod`. No es crítico: si falla, la publicación de SEO igual queda hecha.
 */
export async function touchProductsForSeo(client: SupabaseClient, tenantId: string, prev: SeoLike, next: SeoLike, at: string) {
  const { products, lines } = seoChanges(prev, next);
  const q = () => client.from("products").update({ updated_at: at }).eq("tenant_id", tenantId);
  if (products.length) await q().in("slug", products);
  if (lines.length) await q().in("line", lines);
}
