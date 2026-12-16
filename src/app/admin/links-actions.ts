"use server";

import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { currentMember } from "@/lib/instagram/auth";
import { isManager, type Role } from "@/lib/team/roles";
import { quoteRefresh, refreshLinks, type RefreshQuote } from "@/lib/seo/linksSync";

/** Admin › SEO › Enlaces: medir enlaces con DataForSEO (Deluxe). Solo gerencia; precios y topes salen del servidor. */
async function manager(): Promise<{ userId: string; tenantId: string } | string> {
  const me = await currentMember();
  if (!me) return "Inicia sesión con una cuenta del equipo.";
  if (!serviceConfigured()) return "Falta configurar la base en el servidor.";
  const { data } = await serviceClient().from("tenant_members").select("role").eq("tenant_id", me.tenantId).eq("user_id", me.userId).maybeSingle();
  if (!data || !isManager(data.role as Role)) return "Solo la gerencia de la tienda puede pedir una medición.";
  return { userId: me.userId, tenantId: me.tenantId };
}

export async function quoteLinksAction(): Promise<{ ok: true; quote: RefreshQuote } | { ok: false; message: string }> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  return { ok: true, quote: await quoteRefresh(m.tenantId) };
}

export async function refreshLinksAction(acceptFee: number | null): Promise<{ ok: true; text: string } | { ok: false; message: string; quote?: RefreshQuote }> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  return refreshLinks(m.tenantId, m.userId, acceptFee);
}
