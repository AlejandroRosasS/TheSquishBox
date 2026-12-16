"use server";

import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { currentMember } from "@/lib/instagram/auth";


/** Estado de Bing e IndexNow de la tienda (lo hace Shopin): para Admin › SEO › Avanzado. Cualquier miembro del equipo. */
export type BingStatus = { verified: boolean; sitemapAt: string | null; indexNowAt: string | null; indexNowSent: number | null; indexNowError: string | null };

export async function bingStatusAction(): Promise<BingStatus | null> {
  const me = await currentMember();
  if (!me || !serviceConfigured()) return null;
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("slug").eq("id", me.tenantId).maybeSingle();
  if (!t) return null;
  const { data } = await db.from("platform_settings").select("key, value").in("key", [`launch:${t.slug}`, `indexnow:${t.slug}`]);
  const marks = (data?.find((r) => r.key !== `indexnow:${t.slug}`)?.value ?? {}) as Record<string, string>;
  const inow = (data?.find((r) => r.key === `indexnow:${t.slug}`)?.value ?? {}) as { at?: string; sent?: number; lastError?: string };
  return {
    verified: !!marks.bing,
    sitemapAt: marks["bing-sitemap"] ?? null,
    indexNowAt: inow.at ?? null,
    indexNowSent: inow.sent ?? null,
    indexNowError: inow.lastError ?? null,
  };
}
