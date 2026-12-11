import { NextResponse, type NextRequest } from "next/server";
import { revalidateTag } from "next/cache";
import { tenantSlug, tenantTag } from "@/lib/tenant";

/**
 * Shopin pide refrescar la tienda después de cambiar sus documentos desde afuera (p. ej. la etiqueta de
 * Search Console o el ID de Analytics). Pide `Authorization: Bearer <CRON_SECRET>` de esta marca.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  revalidateTag(tenantTag(tenantSlug()), { expire: 0 });
  return NextResponse.json({ ok: true });
}
