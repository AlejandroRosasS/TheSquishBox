import { serviceClient } from "@/lib/db/service";
import { speedFrom, type SpeedRow } from "./speed";

/** Velocidad medida de una marca (Shopin, solo servidor). Sin la migración 0040 devuelve []. */
export async function brandSpeed(slug: string): Promise<SpeedRow[]> {
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return [];
  const { data, error } = await db.from("seo_speed").select("*").eq("tenant_id", t.id).eq("strategy", "mobile");
  return error ? [] : speedFrom(data);
}

export const homeScore = (rows: SpeedRow[]) => rows.find((r) => r.path === "/")?.score ?? null;
