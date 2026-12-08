import { timingSafeEqual } from "node:crypto";
import { NextResponse, type NextRequest } from "next/server";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { siteOrigin } from "@/lib/alerts/origin";
import { tenantSlug } from "@/lib/tenant";
import { calendarFeed, feedReady, feedSig } from "@/lib/calendarFeed";

/** Calendario de citas (.ics) para Google Calendar. Ver src/lib/calendarFeed.ts. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ tenant: string; sig: string }> }) {
  const { tenant, sig } = await params;
  const given = sig.replace(/\.ics$/, "");
  if (!feedReady() || !serviceConfigured() || !/^[0-9a-f-]{36}$/.test(tenant)) return new NextResponse("No encontrado", { status: 404 });
  const want = feedSig(tenant);
  if (given.length !== want.length || !timingSafeEqual(Buffer.from(given), Buffer.from(want))) return new NextResponse("No encontrado", { status: 404 });
  const db = serviceClient();
  // Solo la marca de este despliegue.
  const { data: t } = await db.from("tenants").select("id").eq("slug", tenantSlug()).maybeSingle();
  if (!t || t.id !== tenant) return new NextResponse("No encontrado", { status: 404 });
  const ics = await calendarFeed(db, tenant, siteOrigin(req));
  return new NextResponse(ics, {
    headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=300", "x-robots-tag": "noindex" },
  });
}
