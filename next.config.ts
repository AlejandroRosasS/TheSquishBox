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

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  ...(basePath ? { basePath } : {}),
  ...(host ? { experimental: { serverActions: { allowedOrigins: [host] } } } : {}),
};

export default nextConfig;
