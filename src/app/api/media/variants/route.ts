import { NextResponse, type NextRequest } from "next/server";
import { revalidateTag } from "next/cache";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { processPendingVariants } from "@/lib/mediaVariants.server";
import { tenantSlug, tenantTag } from "@/lib/tenant";
import { shopinMode } from "@/lib/shopin/mode";

export const maxDuration = 60;

/** El panel de Shopin (SHOPIN=1) no es una tienda: no tiene fotos propias que procesar. */
const isStore = () => !shopinMode();

/**
 * POST: lo llama el admin apenas sube fotos, y al abrirse. No necesita sesión: solo procesa
 * fotos de la marca que ya están guardadas y aún no tienen copias, así que no se puede abusar
 * para nada más que adelantar lo que el cron igual haría.
 */
export async function POST() {
  if (!serviceConfigured() || !isStore()) return NextResponse.json({ ok: false }, { status: 503 });
  return run(10, 40_000);
}

/** GET: cron de Vercel (`Authorization: Bearer <CRON_SECRET>`). */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!serviceConfigured() || !isStore()) return NextResponse.json({ ok: true, skipped: true });
  return run(40, 50_000);
}

async function run(limit: number, budgetMs: number) {
  const slug = tenantSlug();
  const r = await processPendingVariants(serviceClient(), slug, { limit, budgetMs });
  // La tienda cachea las fotos: que tome las copias nuevas sin esperar.
  if (r.ok && r.processed) revalidateTag(tenantTag(slug), { expire: 0 });
  return NextResponse.json(r);
}
