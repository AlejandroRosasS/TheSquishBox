"use client";

import { useEffect, useState } from "react";
import { aiPhotoAction } from "@/app/admin/ai-actions";
import { LEVEL_LABEL, PRIO_ST, VERDICT_PHOTO } from "@/lib/ai/config";
import type { PhotoReview } from "@/lib/ai/server";
import { AiBuyDialog } from "../AiBuyDialog";
import { copyText, useAiCall } from "./useAiCall";

/** Más de esto pesa para el celular (sin IA, para todas las marcas). */
export const HEAVY_KB = 500;
export const fmtKb = (bytes: number) => (bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`);

/** Peso de cada foto (HEAD, de a pocas). Solo las guardadas en la tienda (http); las locales del demo no. */
export function usePhotoWeights(srcs: string[]): Record<string, number> {
  const [w, setW] = useState<Record<string, number>>({});
  const key = srcs.filter((s) => /^https?:/.test(s)).join("|");
  useEffect(() => {
    let alive = true;
    const list = key ? key.split("|") : [];
    let i = 0;
    const worker = async () => {
      while (alive && i < list.length) {
        const src = list[i++];
        try {
          const r = await fetch(src, { method: "HEAD" });
          const n = Number(r.headers.get("content-length"));
          if (alive && r.ok && n > 0) setW((prev) => (prev[src] === n ? prev : { ...prev, [src]: n }));
        } catch {
          /* sin peso: no se muestra */
        }
      }
    };
    void Promise.all([worker(), worker(), worker(), worker()]);
    return () => { alive = false; };
  }, [key]);
  return w;
}

/**
 * Admin › Fotos: «✦ Revisar con el Asesor IA». Claude mira la foto como Google y como un cliente en el celular:
 * textos o logos encima, fondo, nitidez, producto chico o cortado, y su peso y medidas. Propone el texto alternativo.
 */
export function AiPhotoReview({ src, use, width, height, onClose }: { src: string; use: string; width?: number; height?: number; onClose: () => void }) {
  const { busy, err, ref, call } = useAiCall();
  const [res, setRes] = useState<PhotoReview | null>(null);
  const [copied, setCopied] = useState(false);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const run = async () => {
    const r = await call(() => aiPhotoAction(src, { use, width: width ?? null, height: height ?? null }));
    if (r?.ok && r.data) setRes(r.data);
  };
  const v = res ? VERDICT_PHOTO[res.verdict] : null;
  return (
    <div className="stack g3">
      {!res && (
        <div className="row g2 wrap-row">
          <button type="button" className="a-btn ai-btn" disabled={busy} onClick={run}>{busy ? "El asesor está mirando la foto…" : "✦ Revisar con el Asesor IA"}</button>
          <button type="button" className="a-btn ghost" onClick={onClose}>Cerrar</button>
        </div>
      )}
      {!res && !busy && <p className="a-cap">Revisa si Google la aceptaría (sin textos ni logos encima, producto completo y centrado, fondo limpio), si se ve nítida y si pesa mucho para el celular.</p>}
      {err && <p className="a-err" role="status">{err}</p>}
      {res && v && (
        <div className="seo-ai stack g3" role="region" aria-label="Revisión de la foto">
          <div className="row g2 wrap-row">
            <span className={`st ${v.st}`}>{v.label}</span>
            <span className={`st ${res.googleOk ? "listo" : "prio-alta"}`}>{res.googleOk ? "Sirve para Google Shopping" : "No sirve como foto principal en Google"}</span>
            <span className={`st ${res.bytes / 1024 > HEAVY_KB ? "prio-media" : "listo"}`}>{fmtKb(res.bytes)}{width && height ? ` · ${width} × ${height} px` : ""}</span>
          </div>
          <b>{res.headline}</b>
          {res.issues.length > 0 && (
            <ul className="ai-dx-list">
              {res.issues.map((x, i) => (
                <li key={i} className={PRIO_ST[x.level]}><span className={`st ${PRIO_ST[x.level]}`}>{LEVEL_LABEL[x.level]}</span> <b>{x.title}</b><span className="a-cap">{x.detail}</span></li>
              ))}
            </ul>
          )}
          {res.alt && (
            <div className="seo-ai-opt">
              <span className="stack g1"><span className="a-label">Texto alternativo sugerido</span><span>{res.alt}</span><span className="a-cap">Describe la foto para Google y para personas que usan lector de pantalla.</span></span>
              <button type="button" className="a-btn sm" onClick={async () => setCopied(await copyText(res.alt))}>{copied ? "Copiado ✓" : "Copiar"}</button>
            </div>
          )}
          {res.style && <p className="a-cap"><b>Estilo:</b> {res.style}</p>}
          {res.editPrompt && (
            <div className="seo-ai-opt">
              <span className="stack g1">
                <span className="a-label">Prompt para mejorarla con tu herramienta de IA</span>
                <span className="ai-prompt">{res.editPrompt}</span>
                <span className="a-cap">Cópialo y pégalo en ChatGPT, Gemini, Canva u otra herramienta de imágenes junto con esta foto. Revisa que el producto se vea igual al real antes de subir la nueva.</span>
              </span>
              <button type="button" className="a-btn sm" onClick={async () => setCopiedPrompt(await copyText(res.editPrompt ?? ""))}>{copiedPrompt ? "Copiado ✓" : "Copiar prompt"}</button>
            </div>
          )}
          <div className="row g2 wrap-row">
            <button type="button" className="a-btn sm" disabled={busy} onClick={run}>Revisar de nuevo</button>
            <button type="button" className="a-btn sm ghost" onClick={onClose}>Cerrar</button>
          </div>
        </div>
      )}
      <AiBuyDialog ref={ref} what="Tu Asesor IA mira cada foto como la ve Google y un cliente en el celular: te avisa si tiene textos encima (Google Shopping no los acepta), si el producto se ve chico o cortado, si el fondo distrae, si está borrosa o pesa mucho. Y te da el prompt listo para mejorarla en tu herramienta de IA." />
    </div>
  );
}
