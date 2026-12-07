import type { Product, ProductVideo } from "./types";

/**
 * Videos de productos: módulo pagado que Shopin activa por marca (tenant_accounts.video_enabled).
 * Sin el módulo (o sin la migración 0028) todo sigue como antes: solo fotos.
 */

export type VideoPlan = { enabled: boolean; quotaMb: number; usedMb: number };
export const NO_VIDEO: VideoPlan = { enabled: false, quotaMb: 0, usedMb: 0 };

/** Límite por archivo (el plan gratis de Supabase no acepta más de 50 MB por archivo). */
export const MAX_VIDEO_MB = 50;
/** Recomendado para que cargue rápido en celular. */
export const IDEAL_VIDEO_MB = 20;
export const VIDEO_ACCEPT = "video/mp4";

type PlanRow = { enabled?: boolean; quota_mb?: number; used_mb?: number | string } | null;

export function planFromRpc(data: unknown): VideoPlan {
  const r = data as PlanRow;
  if (!r) return NO_VIDEO;
  return { enabled: Boolean(r.enabled), quotaMb: Number(r.quota_mb) || 0, usedMb: Number(r.used_mb) || 0 };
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
