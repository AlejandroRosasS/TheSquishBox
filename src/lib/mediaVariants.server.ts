import sharp from "sharp";
import type { SupabaseClient } from "@supabase/supabase-js";
import { VARIANT_WIDTHS, canHaveVariants, variantUrl } from "@/lib/media";

/**
 * Copias livianas WebP de las fotos, hechas en el servidor: no dependen del navegador de quien
 * sube la foto (Safari no escribe WebP) ni de que alguien deje el admin abierto.
 * Convención de nombres y de `media.variants`: ver `src/lib/media.ts`.
 */

const storagePath = (url: string) => url.split("/storage/v1/object/public/media/")[1];

/** Una copia que no ahorra al menos 30 % frente a la original no se guarda. */
const MIN_SAVING = 0.3;

type Row = { id: string; src: string; width: number | null; height: number | null };

/**
 * Hace las copias de una foto y las deja anotadas en su fila. Devuelve los anchos guardados
 * (`[]` = revisada y ninguna copia valía la pena) o `null` si falló y hay que reintentar.
 */
export async function makeServerVariants(db: SupabaseClient, row: Row): Promise<number[] | null> {
  if (!canHaveVariants(row.src)) return null;
  const res = await fetch(row.src, { cache: "no-store" });
  if (!res.ok) return null;
  const original = Buffer.from(await res.arrayBuffer());
  const base = sharp(original, { failOn: "none" }).rotate();
  const meta = await base.metadata();
  const upright = (meta.orientation ?? 1) >= 5;
  const width = (upright ? meta.height : meta.width) ?? 0;
  const height = (upright ? meta.width : meta.height) ?? 0;
  if (!width || !height) return null;

  const done: number[] = [];
  for (const w of VARIANT_WIDTHS) {
    if (w >= width) continue;
    const out = await base.clone().resize({ width: w, withoutEnlargement: true }).flatten({ background: "#ffffff" }).webp({ quality: 78, effort: 4 }).toBuffer();
    if (out.length > original.length * (1 - MIN_SAVING)) continue;
    const path = storagePath(variantUrl(row.src, w));
    if (!path) return null;
    const { error } = await db.storage.from("media").upload(path, out, { contentType: "image/webp", cacheControl: "31536000", upsert: true });
    if (error) return null;
    done.push(w);
  }
  const { error } = await db.from("media").update({ variants: done, width, height }).eq("id", row.id);
  return error ? null : done;
}

/**
 * Procesa las fotos de la marca que todavía no tienen copias (`variants` vacío = null),
 * de a una, hasta `limit` o hasta quedarse sin tiempo. Las de Instagram y las subidas entran igual.
 */
export async function processPendingVariants(db: SupabaseClient, slug: string, { limit = 25, budgetMs = 45_000 } = {}) {
  const started = Date.now();
  const { data: tenant } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!tenant) return { ok: false as const, reason: "no-tenant" };
  const { data: rows, error } = await db
    .from("media")
    .select("id, src, width, height")
    .eq("tenant_id", tenant.id)
    .is("variants", null)
    .like("src", `%/storage/v1/object/public/media/${slug}/%`)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error) return { ok: false as const, reason: error.message };
  let processed = 0;
  let failed = 0;
  for (const row of (rows ?? []) as Row[]) {
    if (Date.now() - started > budgetMs) break;
    if (!canHaveVariants(row.src)) continue;
    try {
      const r = await makeServerVariants(db, row);
      if (r) processed++;
      else failed++;
    } catch {
      failed++;
    }
  }
  return { ok: true as const, processed, failed, pending: Math.max(0, (rows?.length ?? 0) - processed) };
}
