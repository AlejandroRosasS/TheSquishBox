import type { NextRequest } from "next/server";
import { envSiteUrl } from "@/lib/siteUrl";
import { BASE_PATH } from "@/lib/basePath";

/** Dominio para los links "Ver en el panel": SITE_URL si es válido, si no el de la petición. */
export function siteOrigin(req: NextRequest): string {
  // Con la tienda en una subcarpeta (la demo), los enlaces la llevan.
  return `${envSiteUrl() ?? req.nextUrl.origin}${BASE_PATH}`.replace(/\/+$/, "");
}
