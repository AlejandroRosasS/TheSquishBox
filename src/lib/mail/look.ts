import { SHOPIN_ORIGIN } from "@/lib/shopin/brand";
import type { SupabaseClient } from "@supabase/supabase-js";
import { templateBundle, tenants } from "@/tenants";
import { getTenantBundle } from "@/lib/tenant";
import { withDefaults } from "@/lib/defaults";
import { withBrand, type AppearanceDoc } from "@/lib/brand";
import { siteUrl } from "@/lib/seo";
import type { Storefront, Tenant } from "@/lib/types";
import { lookFrom, plainLook, type MailLook } from "./layout";

/** Diseño de correo de la marca de este despliegue (correos a clientes y al equipo desde la tienda). */
export async function storeMailLook(origin: string): Promise<MailLook> {
  const b = await getTenantBundle();
  return lookFrom(b.tenant, b.storefront, b.appearance?.tokens, siteUrl(b.tenant.domain)?.origin ?? origin);
}

/**
 * Diseño de correo de cualquier marca, leído de lo publicado en la base (correos de plan y cobro,
 * que salen también desde Shopin). Si algo falla, un diseño neutro con el nombre.
 */
export async function tenantMailLook(db: SupabaseClient, tenantId: string, name: string): Promise<MailLook> {
  try {
    const { data: t } = await db.from("tenants").select("slug").eq("id", tenantId).maybeSingle();
    const slug = t?.slug as string | undefined;
    if (!slug) return plainLook(name);
    const { data: docs } = await db.from("site_docs").select("kind, body").eq("tenant_id", tenantId).eq("stage", "published").in("kind", ["tenant", "storefront", "appearance"]);
    const doc = Object.fromEntries((docs ?? []).map((d) => [d.kind, d.body])) as Record<string, unknown>;
    const files = tenants[slug] ?? templateBundle(slug);
    const appearance = (doc.appearance as AppearanceDoc | undefined) ?? null;
    const tenant = withBrand(withDefaults(files.tenant, (doc.tenant as Tenant | undefined) ?? files.tenant), appearance?.brand);
    const sf = withDefaults(files.storefront, (doc.storefront as Storefront | undefined) ?? files.storefront);
    return lookFrom(tenant, sf, appearance?.tokens, siteUrl(tenant.domain)?.origin ?? SHOPIN_ORIGIN);
  } catch {
    return plainLook(name);
  }
}
