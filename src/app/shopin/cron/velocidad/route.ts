import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { serviceConfigured } from "@/lib/db/service";
import { syncSpeed } from "@/lib/seo/speedSync";
import { syncLinks, type LinksLine } from "@/lib/seo/linksSync";

/**
 * Inteligencia SEO: velocidad en celular (PageSpeed Insights) y enlaces (Bing semanal, DataForSEO mensual en Deluxe)
 * de todas las marcas, una vez por semana
 * (vercel.json, lunes 7:00 de Lima). Solo corre en el despliegue de Shopin; en las tiendas responde 404.
 */
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!serviceConfigured()) return NextResponse.json({ ok: false, error: "Falta SUPABASE_SECRET_KEY" }, { status: 500 });
  const start = Date.now();
  const lines = await syncSpeed();
  console.info(`[seo/speed] ${lines.map((l) => `${l.slug}: ${l.measured}${l.skipped ? ` (${l.skipped})` : ""}${l.error ? ` error: ${l.error}` : ""}`).join(" | ")}`);
  const links: LinksLine[] = await syncLinks({ deadline: start + 285_000 }).catch((e: unknown) => [{ slug: "*", bing: e instanceof Error ? e.message : "error" }]);
  console.info(`[seo/links] ${links.map((l) => `${l.slug}: bing ${l.bing ?? "-"}, dataforseo ${l.dataforseo ?? "-"}`).join(" | ")}`);
  return NextResponse.json({ ok: true, lines, links });
}
