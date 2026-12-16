import { connection } from "next/server";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { shopinMode } from "@/lib/shopin/mode";

/**
 * Llave de IndexNow de la plataforma (platform_secrets 'indexnow'), en texto plano.
 * Bing y los demás buscadores la leen para confirmar que los avisos de páginas nuevas vienen de esta tienda.
 */
export async function GET() {
  await connection();
  if (shopinMode() || !serviceConfigured()) return new Response("Not found", { status: 404 });
  const { data } = await serviceClient().from("platform_secrets").select("value").eq("key", "indexnow").maybeSingle();
  const key = (data?.value as { key?: string } | undefined)?.key;
  if (!key) return new Response("Not found", { status: 404 });
  return new Response(key, { headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "public, max-age=3600" } });
}
