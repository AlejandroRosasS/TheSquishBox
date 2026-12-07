"use client";

import { useEffect, useRef, useState } from "react";
import type { ProductVideo } from "@/lib/types";
import { useStore } from "@/components/StoreContext";
import { publicClient } from "@/lib/db/public";
import { dbConfigured } from "@/lib/db/env";
import { storagePath } from "@/lib/video";

/**
 * Video sobre una foto de la galería. Hasta que tocan «Ver video» solo se muestra la foto (nada del
 * video se descarga): así la página carga igual de rápido y solo se paga el ancho de banda de quien lo mira.
 * Cada reproducción se cuenta para Shopin (costos por marca).
 */
export function GalleryVideo({ video, label, active = true }: { video: ProductVideo; label: string; active?: boolean }) {
  const { tenant } = useStore();
  const [on, setOn] = useState(false);
  const ref = useRef<HTMLVideoElement>(null);
  const counted = useRef(false);

  // Al pasar a otra foto (carrusel del celular), el video se pausa.
  useEffect(() => {
    if (!active) ref.current?.pause();
  }, [active]);

  const count = () => {
    if (counted.current) return;
    counted.current = true;
    const path = storagePath(video.src);
    if (path && dbConfigured()) void publicClient().rpc("video_play", { tenant_slug: tenant.slug, video_path: path }).then(() => {}, () => {});
  };

  if (!on) {
    return (
      <button type="button" className="gvideo-play" onClick={() => setOn(true)} aria-label={`Ver video: ${label}`}>
        <span className="gvideo-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
        </span>
        <span className="gvideo-txt">Ver video</span>
      </button>
    );
  }
  return (
    <video
      ref={ref}
      className="gvideo"
      src={video.src}
      controls
      autoPlay
      playsInline
      preload="auto"
      aria-label={label}
      onPlay={count}
    />
  );
}

/** Marca de «tiene video» para miniaturas. */
export function VideoMark() {
  return (
    <span className="gvideo-mark" aria-hidden="true">
      <svg viewBox="0 0 24 24"><path d="M8 5v14l11-7z" /></svg>
    </span>
  );
}
