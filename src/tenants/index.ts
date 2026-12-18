import type { PublicAgenda } from "@/lib/agendas";
import type { Catalog, Seo, Storefront, Tenant } from "@/lib/types";
import type { Review } from "@/lib/reviews";
import squishTenant from "./squish/tenant.json";
import squishCatalog from "./squish/catalog.json";
import squishStorefront from "./squish/storefront.json";
import squishSeo from "./squish/seo.json";
import squishAdminDemo from "./squish/admin-demo.json";
import squishMedia from "./squish/media.json";
import bloomTenant from "./bloom/tenant.json";
import bloomCatalog from "./bloom/catalog.json";
import bloomStorefront from "./bloom/storefront.json";
import bloomSeo from "./bloom/seo.json";
import bloomAdminDemo from "./bloom/admin-demo.json";
import bloomMedia from "./bloom/media.json";
import templateTenant from "./_template/tenant.json";
import templateCatalog from "./_template/catalog.json";
import templateStorefront from "./_template/storefront.json";
import templateSeo from "./_template/seo.json";
import templateAdminDemo from "./_template/admin-demo.json";
import sharedLegal from "./_shared/legal.json";
import { withDefaults } from "@/lib/defaults";
import type { MediaMap } from "@/lib/media";
import type { AdminDemo } from "@/lib/admin/types";
import type { AppearanceDoc } from "@/lib/brand";

export type TenantBundle = {
  tenant: Tenant;
  catalog: Catalog;
  storefront: Storefront;
  seo: Seo;
  /** Paleta, nombre y logo publicados desde Admin › Apariencia (null = los del tenant). */
  appearance?: AppearanceDoc | null;
  /** "db" cuando viene de Supabase; "files" cuando sale de los JSON del repo. */
  source?: "db" | "files";
  /** Encuadres y datos de las fotos de la marca (por src). */
  media?: MediaMap;
  /** Llave pública de Culqi de la marca, si el cobro con tarjeta está activo (solo con Supabase). */
  culqiKey?: string | null;
  /** Reseñas aprobadas, las más nuevas primero (solo con Supabase). */
  reviews?: Review[];
  /** Agendas de citas activas (solo con Supabase y la migración 0033). */
  agendas?: PublicAgenda[];
  /** Fecha de publicación (ISO) de cada documento de la tienda (solo con Supabase): storefront = Textos. */
  docDates?: Partial<Record<string, string>>;
  /** La marca está en demo (aún no pasó a producción): ver src/lib/demo.ts. Lo pone StoreShell. */
  demo?: boolean;
};

/**
 * Registro de marcas. Agregar una marca = agregar su carpeta y una línea aquí.
 * En Fase 3 esto se reemplaza por la base de datos.
 */
/** Datos de ejemplo del admin (Fase 2). En Fase 3 salen de la base de datos. */
export const adminDemos: Record<string, AdminDemo> = {
  squish: squishAdminDemo as unknown as AdminDemo,
  bloom: bloomAdminDemo as unknown as AdminDemo,
};

/** Textos de la marca sobre la base legal común (contacto, términos, políticas, libro de reclamaciones). */
const storefrontOf = (own: unknown) => withDefaults(sharedLegal as unknown as Storefront, own as Storefront);

export const tenants: Record<string, TenantBundle> = {
  squish: {
    tenant: squishTenant as Tenant,
    catalog: squishCatalog as Catalog,
    storefront: storefrontOf(squishStorefront),
    seo: squishSeo as Seo,
    media: squishMedia as MediaMap,
  },
  bloom: {
    tenant: bloomTenant as Tenant,
    catalog: bloomCatalog as unknown as Catalog,
    storefront: storefrontOf(bloomStorefront),
    seo: bloomSeo as Seo,
    media: bloomMedia as MediaMap,
  },
};

/**
 * Plantilla de marca nueva (src/tenants/_template). La usan las marcas que solo existen en la base
 * (sin carpeta en el repo): completa las claves que falten en lo publicado y arma «en construcción»
 * mientras la base no responde. También es la base de los documentos que crea el alta desde Shopin.
 */
export function templateBundle(slug: string): TenantBundle {
  return {
    tenant: { ...(templateTenant as Tenant), slug },
    catalog: templateCatalog as unknown as Catalog,
    storefront: storefrontOf(templateStorefront),
    seo: templateSeo as Seo,
    media: {},
  };
}

export const templateAdminDemoData = templateAdminDemo as unknown as AdminDemo;
