import type { NextConfig } from "next";
import { normalizeBasePath } from "./src/lib/basePath";

// Tienda servida en una subcarpeta de otro dominio (p. ej. la demo en www.prep4sales.com/shopin/demo, que la web
// corporativa reenvía a este despliegue). Vacía = raíz del dominio, como toda tienda normal.
const basePath = normalizeBasePath(process.env.NEXT_PUBLIC_BASE_PATH);

/** Host público desde el que llegan los Server Actions cuando la tienda va detrás de otro dominio (SITE_URL). */
function publicHost(): string | null {
  try {
    return process.env.SITE_URL ? new URL(process.env.SITE_URL).host : null;
  } catch {
    return null;
  }
}
const host = basePath ? publicHost() : null;

/**
 * Shopin en producción: su página de pago se ve como www.prep4sales.com/shopin/pagar (la web corporativa la
 * reenvía aquí con la misma ruta). Para que cargue, sus archivos JS/CSS van con URL absoluta a Shopin y los
 * Server Actions aceptan llegar desde www.prep4sales.com. Solo en producción: en una vista previa los
 * archivos tienen que salir de la propia vista previa.
 */
const shopinProd = process.env.SHOPIN === "1" && process.env.VERCEL_ENV === "production";
const SHOPIN_PROD_ORIGIN = "https://shopin.prep4sales.com";
const PAY_HOST = "www.prep4sales.com";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  ...(basePath ? { basePath } : {}),
  ...(shopinProd ? { assetPrefix: SHOPIN_PROD_ORIGIN } : {}),
  ...(host || shopinProd ? { experimental: { serverActions: { allowedOrigins: [host ?? PAY_HOST] } } } : {}),
};

export default nextConfig;
