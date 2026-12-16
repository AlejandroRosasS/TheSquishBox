import { connection, NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { serviceConfigured } from "@/lib/db/service";
import { syncIndexNow } from "@/lib/seo/bing";

/**
 * IndexNow cada hora (vercel.json): avisa a Bing (y Yandex, Seznam, Naver) las páginas de cada tienda en producción
 * cuyo lastmod del sitemap cambió desde el último aviso. Solo corre en el despliegue de Shopin.
 */
export const maxDuration = 120;

export async function GET(req: NextRequest) {
  await connection();
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!serviceConfigured()) return NextResponse.json({ ok: false, error: "Falta SUPABASE_SECRET_KEY" }, { status: 500 });
  const lines = await syncIndexNow({ deadline: Date.now() + 100_000 });
  console.info(`[indexnow] ${lines.map((l) => `${l.slug}: ${l.error ?? l.skipped ?? `${l.sent ?? 0} URLs`}`).join(" | ")}`);
  return NextResponse.json({ ok: true, lines });
}
