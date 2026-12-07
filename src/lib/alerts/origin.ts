import type { NextRequest } from "next/server";
import { envSiteUrl } from "@/lib/siteUrl";

/** Dominio para los links "Ver en el panel": SITE_URL si es válido, si no el de la petición. */
export function siteOrigin(req: NextRequest): string {
  return (envSiteUrl() ?? req.nextUrl.origin).replace(/\/+$/, "");
}
