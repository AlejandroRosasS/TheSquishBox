import { getTenantBundle } from "@/lib/tenant";
import { faviconOf } from "@/lib/brand";
import { asset } from "@/lib/assets";
import { shopinMode } from "@/lib/shopin/mode";
import { SHOPIN_LOGOS } from "@/lib/shopin/brand";

/**
 * /favicon.ico: los navegadores y algunos buscadores lo piden directo, sin leer el <link rel="icon">.
 * Redirige al ícono de la marca (favicon propio o logo) que se elige en Admin › Apariencia.
 */
export async function GET(request: Request) {
  // En el despliegue de Shopin: el isotipo oficial (carrito blanco en cuadrado negro).
  if (shopinMode()) return Response.redirect(new URL(SHOPIN_LOGOS.favicon, request.url), 307);
  const { tenant } = await getTenantBundle();
  const src = faviconOf(tenant);
  if (!src) return new Response(null, { status: 404 });
  return Response.redirect(new URL(asset(tenant.slug, src), request.url), 307);
}
