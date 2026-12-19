import type { Product, ProductVideo } from "./types";

/**
 * Videos de productos: módulo pagado que Shopin activa por marca (tenant_accounts.video_enabled).
 * Sin el módulo (o sin la migración 0028) todo sigue como antes: solo fotos.
 */

/** `serving`: false cuando la marca pasó su tope de video servido del mes (migración 0053). */
export type VideoPlan = { enabled: boolean; quotaMb: number; usedMb: number; serving: boolean };
export const NO_VIDEO: VideoPlan = { enabled: false, quotaMb: 0, usedMb: 0, serving: true };

/**
 * Límite por archivo. Cada reproducción baja el video entero y eso es lo que más cuesta servir:
 * un video de 8 MB cuesta la mitad que uno de 16 MB.
 */
export const MAX_VIDEO_MB = 25;
/** Recomendado: 720p, unos 30 segundos. Carga rápido en celular y cuesta poco servirlo. */
export const IDEAL_VIDEO_MB = 8;
export const VIDEO_ACCEPT = "video/mp4";

type PlanRow = { enabled?: boolean; quota_mb?: number; used_mb?: number | string; serving?: boolean } | null;

export function planFromRpc(data: unknown): VideoPlan {
  const r = data as PlanRow;
  if (!r) return NO_VIDEO;
  return { enabled: Boolean(r.enabled), quotaMb: Number(r.quota_mb) || 0, usedMb: Number(r.used_mb) || 0, serving: r.serving !== false };
}

export const quotaLeftMb = (p: VideoPlan) => Math.max(0, p.quotaMb - p.usedMb);

/** Lee videos guardados (en products.extra o ig_posts.videos) y descarta lo que no sirve. */
export function parseVideos(raw: unknown): ProductVideo[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((v) => {
    const o = v as { src?: unknown; poster?: unknown };
    return typeof o?.src === "string" && o.src && typeof o.poster === "string" && o.poster ? [{ src: o.src, poster: o.poster }] : [];
  });
}

/** Solo los videos cuya foto sigue en el producto (si quitan la foto, el video deja de mostrarse). */
export function liveVideos(images: string[], videos: ProductVideo[] | undefined): ProductVideo[] {
  return (videos ?? []).filter((v) => images.includes(v.poster));
}

/** Video pegado a una foto, si hay. */
export const videoFor = (p: Pick<Product, "videos">, image: string) => p.videos?.find((v) => v.poster === image);

/** Ruta dentro del bucket «media» de una URL pública de Supabase (para contar reproducciones). */
export function storagePath(url: string): string | null {
  return url.split("/storage/v1/object/public/media/")[1]?.split("?")[0] ?? null;
}
