import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { serviceConfigured } from "@/lib/db/service";
import { syncSeo } from "@/lib/seo/gscSync";
import { syncDeluxe, type DeluxeLine } from "@/lib/seo/deluxeSync";

/**
 * Inteligencia SEO: sincronización diaria con Google Search Console, URL Inspection y GA4 (vercel.json, 6:00 de Lima).
 * Solo corre en el despliegue de Shopin (ahí vive la cuenta de servicio); en las tiendas responde 404.
 */
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!serviceConfigured()) return NextResponse.json({ ok: false, error: "Falta SUPABASE_SECRET_KEY" }, { status: 500 });
  const start = Date.now();
  const lines = await syncSeo({ budgetMs: 220_000 });
  console.info(`[seo] ${lines.map((l) => `${l.slug}: ${l.status} ${l.line}`).join(" | ")}`);
  // Fases 3 y 4: «¿Google ya vio mi cambio?» y ventas desde Google (GA4), con el tiempo que sobre.
  const deluxe: DeluxeLine[] = await syncDeluxe({ deadline: start + 285_000 }).catch((e: unknown) => [{ slug: "*", inspected: 0, ga: e instanceof Error ? e.message : "error" }]);
  console.info(`[seo/deluxe] ${deluxe.map((l) => `${l.slug}: ${l.inspected} revisadas${l.inspectError ? ` (${l.inspectError})` : ""}, GA ${l.ga}`).join(" | ")}`);
  return NextResponse.json({ ok: true, lines, deluxe });
}
