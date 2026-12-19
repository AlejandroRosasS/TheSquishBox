"use client";

/* eslint-disable @next/next/no-img-element */
import { createContext, useContext, useMemo, type CSSProperties, type ReactNode } from "react";
import { asset } from "@/lib/assets";
import { frameOf, frameStyle, frameVars, srcSetOf, type FormatId, type MediaMap, type Slot } from "@/lib/media";

type MediaCtx = {
  /** src guardado → URL que puede mostrar el navegador (o undefined si aún no está lista). */
  resolve: (src: string) => string | undefined;
  media: MediaMap;
  /** "auto" = según el ancho de la pantalla. "m"/"d" fuerzan un formato (vistas previas del admin). */
  mode: "auto" | "m" | "d";
};

const Ctx = createContext<MediaCtx>({ resolve: (s) => s, media: {}, mode: "auto" });

export function MediaProvider({ slug, media, resolve, mode, children }: { slug?: string; media?: MediaMap; resolve?: (src: string) => string | undefined; mode?: MediaCtx["mode"]; children: ReactNode }) {
  const parent = useContext(Ctx);
  const value = useMemo<MediaCtx>(
    () => ({
      resolve: resolve ?? (slug ? (s) => asset(slug, s) : parent.resolve),
      media: media ?? parent.media,
      mode: mode ?? parent.mode,
    }),
    [parent, slug, media, resolve, mode],
  );
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export const useMedia = () => useContext(Ctx);

type Props = {
  src: string;
  alt: string;
  /** Formatos donde se muestra: uno solo, o uno para escritorio y otro para celular. */
  slot: Slot | FormatId;
  /** Foto distinta para celular (si no hay, se usa la misma con su encuadre de celular). */
  srcMobile?: string;
  loading?: "lazy" | "eager";
  fetchPriority?: "high" | "low" | "auto";
  className?: string;
  style?: CSSProperties;
  /**
   * Ancho con que se ve la foto (atributo `sizes`), para que el navegador elija la copia liviana
   * justa. Sin esto asume todo el ancho de la pantalla, que está bien para portadas y franjas.
   * En celular se declara a propósito un ancho menor al real (160 px en la grilla, 320 px a pantalla
   * completa): con pantallas de densidad 3 el navegador elige la copia de 480 / 960 en vez de la
   * original. Se ve nítido (≈2.5x) y baja mucho el tráfico, que es lo que cuesta en los planes.
   */
  sizes?: string;
};

/**
 * Foto de la tienda con encuadre por formato. Va dentro de un contenedor con overflow: hidden
 * (.ph, .hero, .tile…) y se recorta con object-fit: cover.
 */
export function Photo({ src, alt, slot, srcMobile, loading, fetchPriority, className, style, sizes = "100vw" }: Props) {
  const { resolve, media, mode } = useMedia();
  const s = typeof slot === "string" ? { d: slot, m: slot } : slot;
  const mSrc = srcMobile || src;
  const dUrl = resolve(src);
  const mUrl = resolve(mSrc);
  const fD = frameOf(media, src, s.d);
  const fM = frameOf(media, mSrc, s.m);
  const dSet = srcSetOf(media[src], dUrl);
  const mSet = srcSetOf(media[mSrc], mUrl);

  if (mode !== "auto") {
    const url = mode === "m" ? mUrl : dUrl;
    const f = mode === "m" ? fM : fD;
    if (!url) return <span className={className} aria-label={alt} role="img" />;
    const set = mode === "m" ? mSet : dSet;
    return <img src={url} srcSet={set} sizes={set ? sizes : undefined} alt={alt} loading={loading} fetchPriority={fetchPriority} className={className} style={{ ...frameStyle(f), ...style }} />;
  }

  if (!dUrl) return <span className={className} aria-label={alt} role="img" />;
  const img = (
    <img
      src={dUrl}
      srcSet={dSet}
      sizes={dSet ? sizes : undefined}
      alt={alt}
      loading={loading}
      fetchPriority={fetchPriority}
      className={["fr", className].filter(Boolean).join(" ")}
      style={{ ...frameVars(fD, fM), ...style } as CSSProperties}
    />
  );
  if (mSrc === src || !mUrl) return img;
  // Foto distinta en celular: el navegador descarga solo la que corresponde.
  return (
    <picture style={{ display: "contents" }}>
      <source media="(max-width: 760px)" srcSet={mSet ?? mUrl} sizes={mSet ? sizes : undefined} />
      {img}
    </picture>
  );
}
