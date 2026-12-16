import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { serviceConfigured } from "@/lib/db/service";
import { syncSpeed } from "@/lib/seo/speedSync";

/**
 * Inteligencia SEO: velocidad en celular (PageSpeed Insights) de todas las marcas, una vez por semana
 * (vercel.json, lunes 7:00 de Lima). Solo corre en el despliegue de Shopin; en las tiendas responde 404.
 */
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!serviceConfigured()) return NextResponse.json({ ok: false, error: "Falta SUPABASE_SECRET_KEY" }, { status: 500 });
  const lines = await syncSpeed();
  console.info(`[seo/speed] ${lines.map((l) => `${l.slug}: ${l.measured}${l.skipped ? ` (${l.skipped})` : ""}${l.error ? ` error: ${l.error}` : ""}`).join(" | ")}`);
  return NextResponse.json({ ok: true, lines });
}
