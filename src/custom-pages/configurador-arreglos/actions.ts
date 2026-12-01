"use server";

import { serverClient } from "@/lib/db/server";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { tenantSlug } from "@/lib/tenant";
import { signedPhotoUrls } from "./server";

/**
 * Links temporales (10 min) de las fotos de referencia de un arreglo, para verlas en el pedido.
 * Solo para el equipo de la marca; el bucket es privado.
 */
export async function arrangementPhotoUrls(orderId: string): Promise<string[]> {
  if (!serviceConfigured()) return [];
  const db = await serverClient();
  const { data: user } = await db.auth.getUser();
  if (!user.user) return [];
  const { data: t } = await db.from("tenants").select("id").eq("slug", tenantSlug()).maybeSingle();
  if (!t) return [];
  const { data: member } = await db.rpc("is_member", { t: t.id });
  if (!member) return [];
  const svc = serviceClient();
  const { data: o } = await svc.from("orders").select("party").eq("id", orderId).eq("tenant_id", t.id).maybeSingle();
  const photos = Array.isArray((o?.party as { photos?: unknown } | null)?.photos) ? ((o!.party as { photos: string[] }).photos) : [];
  return signedPhotoUrls(svc, photos, 600).catch(() => []);
}
