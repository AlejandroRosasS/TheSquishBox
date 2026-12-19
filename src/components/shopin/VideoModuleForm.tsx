"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setVideoModule } from "@/app/app/actions";

/**
 * Módulo de videos en la Ficha de una marca: es un adicional pagado, así que solo Shopin lo prende.
 * Muestra lo que ocupa y lo que se reprodujo en 30 días, para cobrarlo.
 */
export function VideoModuleForm({ slug, video, plays30, gb30, canEdit }: {
  slug: string;
  video: { enabled: boolean; quotaMb: number; usedMb: number; serveMb: number | null };
  plays30: number;
  gb30: number;
  canEdit: boolean;
}) {
  const [on, setOn] = useState(video.enabled);
  const [quota, setQuota] = useState(String(video.quotaMb));
  const serveGb0 = video.serveMb == null ? null : String(Math.round((video.serveMb / 1024) * 10) / 10);
  const [serve, setServe] = useState(serveGb0 ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const changed = on !== video.enabled || quota.trim() !== String(video.quotaMb) || (serveGb0 != null && serve.trim() !== serveGb0);
  const pct = video.quotaMb ? Math.min(100, Math.round((video.usedMb / video.quotaMb) * 100)) : 0;

  return (
    <form
      className="stack g3"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const r = await setVideoModule(slug, on, quota, serveGb0 == null ? undefined : serve);
          if (r.ok) {
            setMsg({ ok: true, text: on ? "Guardado. La marca ya puede usar videos." : "Guardado. La tienda deja de mostrar videos." });
            router.refresh();
          } else setMsg({ ok: false, text: r.message });
        });
      }}
    >
      <p className="a-cap">
        Ocupa {Math.round(video.usedMb)} de {video.quotaMb} MB ({pct} %) · últimos 30 días: {plays30} reproducciones, {gb30.toFixed(2)} GB servidos.
      </p>
      <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
        <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} disabled={!canEdit || pending} />
        <span>Videos prendidos para esta marca</span>
      </label>
      <div className="a-field">
        <label htmlFor="video-quota">Cupo de videos (MB)</label>
        <input
          id="video-quota"
          className="a-input"
          inputMode="numeric"
          value={quota}
          onChange={(e) => setQuota(e.target.value)}
          disabled={!canEdit || pending}
          aria-describedby="video-quota-help"
          style={{ maxWidth: 160 }}
        />
        <span id="video-quota-help" className="a-cap">
          Un reel pesa de 5 a 10 MB: 500 MB alcanzan para unos 50 a 100 videos. Si lo apagas, los archivos se guardan y vuelven al prenderlo.
        </span>
      </div>
      {serveGb0 != null && (
        <div className="a-field">
          <label htmlFor="video-serve">Tope de video servido al mes (GB)</label>
          <input
            id="video-serve"
            className="a-input"
            inputMode="decimal"
            value={serve}
            onChange={(e) => setServe(e.target.value)}
            disabled={!canEdit || pending}
            aria-describedby="video-serve-help"
            style={{ maxWidth: 160 }}
          />
          <span id="video-serve-help" className="a-cap">
            Cada reproducción baja el video entero, y ese tráfico es lo que cuesta. Pasado el tope, la tienda muestra solo fotos hasta el mes siguiente. 0 = sin tope.
          </span>
        </div>
      )}
      {canEdit && (
        <button type="submit" className={`a-btn${changed ? " primary" : ""}`} disabled={!changed || pending} style={{ alignSelf: "flex-start" }}>
          {pending ? "Guardando…" : "Guardar"}
        </button>
      )}
      {msg && (
        <p className={msg.ok ? "a-cap" : "shp-err"} role="status">
          {msg.text}
        </p>
      )}
    </form>
  );
}
