import { loadBundleFromDb } from "@/lib/db/bundle";
import type { TenantBundle } from "@/tenants";
import { seoAudit, type Audit } from "./audit";

/** Puntaje SEO de cualquier marca, con lo publicado en la base (para Shopin). null = la marca no está en la base. */
export async function brandAudit(slug: string, connected: boolean | null, homeSpeed: number | null = null): Promise<Audit | null> {
  const b = await loadBundleFromDb(slug);
  if (!b) return null;
  const bundle: TenantBundle = { ...b, seo: { ...b.seo, pages: b.seo?.pages ?? {}, products: b.seo?.products ?? {} } };
  return seoAudit(bundle, connected, homeSpeed);
}
