import { headers } from "next/headers";
import { getTenantBundle } from "@/lib/tenant";
import { cleanHost } from "@/lib/hosts";
import { exposure, siteOrigin } from "@/lib/sitemap";
import { googleFeedXml } from "@/lib/googleShopping";

/**
 * /feeds/google.xml: feed de productos de la marca para Google Merchant Center (fuente programada, se descarga sola
 * cada día). Solo lista productos con la tienda lanzada en su dominio y «Aparecer en Google» prendido; en demo,
 * *.vercel.app o «en construcción» sale vacío. Ver Admin › SEO › Avanzado.
 */
export async function GET() {
  const host = cleanHost((await headers()).get("host"));
  const bundle = await getTenantBundle();
  const xml = googleFeedXml(bundle, siteOrigin(host, bundle), exposure(host, bundle) === "live");
  return new Response(xml, { headers: { "Content-Type": "application/xml; charset=utf-8", "Cache-Control": "public, max-age=0, s-maxage=900" } });
}
