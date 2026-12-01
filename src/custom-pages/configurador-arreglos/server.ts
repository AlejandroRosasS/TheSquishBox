import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Fotos de referencia del configurador: van a un bucket PRIVADO solo mientras se avisan.
 * Se borran apenas los avisos por Telegram y por correo salieron, o a los 3 días como máximo (lo que pase primero).
 * El bucket se crea solo la primera vez (no necesita migración).
 */
export const PHOTO_BUCKET = "pedidos-fotos";
export const PHOTO_TTL_MS = 3 * 24 * 3600_000;
export const MAX_PHOTOS = 3;
export const MAX_PHOTO_BYTES = 1_500_000;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function photoError(files: File[]): string | null {
  if (files.length > MAX_PHOTOS) return `Puedes subir hasta ${MAX_PHOTOS} fotos.`;
  for (const f of files) {
    if (!PHOTO_TYPES.includes(f.type)) return "Las fotos deben ser JPG, PNG o WebP.";
    if (f.size > MAX_PHOTO_BYTES) return "Una de las fotos pesa demasiado.";
  }
  return null;
}

async function ensureBucket(db: SupabaseClient) {
  const { data } = await db.storage.getBucket(PHOTO_BUCKET);
  if (data) return;
  const { error } = await db.storage.createBucket(PHOTO_BUCKET, { public: false, fileSizeLimit: MAX_PHOTO_BYTES, allowedMimeTypes: PHOTO_TYPES });
  if (error && !/exists/i.test(error.message)) throw new Error(error.message);
}

/** Sube las fotos y devuelve sus rutas dentro del bucket. Si algo falla, borra lo que alcanzó a subir. */
export async function uploadPhotos(db: SupabaseClient, slug: string, files: File[]): Promise<string[]> {
  if (!files.length) return [];
  await ensureBucket(db);
  const paths: string[] = [];
  try {
    for (const f of files) {
      const ext = f.type === "image/png" ? "png" : f.type === "image/webp" ? "webp" : "jpg";
      const path = `${slug}/${crypto.randomUUID()}.${ext}`;
      const { error } = await db.storage.from(PHOTO_BUCKET).upload(path, f, { contentType: f.type });
      if (error) throw new Error(error.message);
      paths.push(path);
    }
    return paths;
  } catch (e) {
    if (paths.length) await db.storage.from(PHOTO_BUCKET).remove(paths);
    throw e;
  }
}

/** Links temporales (1 h) para mandar las fotos o verlas en el panel. */
export async function signedPhotoUrls(db: SupabaseClient, paths: string[], seconds = 3600): Promise<string[]> {
  if (!paths.length) return [];
  const { data, error } = await db.storage.from(PHOTO_BUCKET).createSignedUrls(paths, seconds);
  if (error) throw new Error(error.message);
  return (data ?? []).map((d) => d.signedUrl).filter((u): u is string => !!u);
}

type PhotoOrder = { id: string; tenant_id: string; created_at: string; party: Record<string, unknown> };

/**
 * Borra las fotos de los arreglos cuyo aviso nuevo ya salió por Telegram y por correo (todos los destinatarios
 * de esos canales en «enviado»), o que cumplieron 3 días. Deja una nota en la actividad del pedido.
 */
export async function purgeArrangementPhotos(db: SupabaseClient, now = Date.now()): Promise<number> {
  const { data, error } = await db
    .from("orders")
    .select("id, tenant_id, created_at, party")
    .eq("kind", "party")
    .eq("party->>kind", "arrangement")
    .eq("party->>photosPurged", "false")
    .limit(50);
  if (error || !data?.length) return 0;
  let purged = 0;
  for (const o of data as PhotoOrder[]) {
    const photos = Array.isArray(o.party.photos) ? (o.party.photos as string[]) : [];
    const expired = now - Date.parse(o.created_at) >= PHOTO_TTL_MS;
    let delivered = false;
    if (!expired) {
      const { data: rows } = await db.from("alert_outbox").select("channel, status").eq("order_id", o.id).eq("event", "party_new").in("channel", ["telegram", "email"]);
      const list = (rows ?? []) as { channel: string; status: string }[];
      // Tienen que haber salido los dos canales (si la marca los tiene configurados) y todos sus envíos.
      delivered = ["telegram", "email"].every((ch) => list.some((r) => r.channel === ch)) && list.every((r) => r.status === "sent");
    }
    if (!expired && !delivered) continue;
    if (photos.length) await db.storage.from(PHOTO_BUCKET).remove(photos);
    await db.from("orders").update({ party: { ...o.party, photos: [], photosPurged: true, photosCount: photos.length } }).eq("id", o.id);
    if (photos.length) {
      await db.from("order_events").insert({
        tenant_id: o.tenant_id,
        order_id: o.id,
        kind: "alert",
        text: delivered ? "Fotos de referencia borradas: ya salieron por Telegram y correo" : "Fotos de referencia borradas (pasaron 3 días)",
      });
    }
    purged++;
  }
  return purged;
}
