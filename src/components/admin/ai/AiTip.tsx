"use client";

import { useState } from "react";
import { aiTipAction } from "@/app/admin/ai-actions";
import type { AiTip as Tip } from "@/lib/ai/config";
import type { TipInput, TipKind } from "@/lib/ai/extra";
import { AiBuyDialog } from "../AiBuyDialog";
import { copyText, useAiCall, useAiVisible } from "./useAiCall";

/**
 * Botón IA chico de cualquier menú: pide un consejo (`kind`) y lo muestra con el mismo formato en todas partes
 * (frase principal, puntos y textos listos para copiar). Sin pack abre la ventana de compra.
 * `input` puede ser una función para leer datos del panel recién al tocar el botón.
 */
export function AiTip({ kind, label, what, input, busyLabel = "Pensando…", compact = false, onDraft }: {
  kind: TipKind;
  label: string;
  /** Texto de la ventana de compra: qué hace este botón. */
  what: string;
  input?: TipInput | (() => TipInput | null);
  busyLabel?: string;
  /** true = solo el botón en línea (el resultado se abre debajo). */
  compact?: boolean;
  /** Si está, cada texto listo tiene un botón «Usar» además de «Copiar». */
  onDraft?: (text: string) => void;
}) {
  const { busy, err, ref, call } = useAiCall();
  const vis = useAiVisible();
  const [tip, setTip] = useState<(Tip & { credits?: number }) | null>(null);
  const [done, setDone] = useState<Set<number>>(new Set());
  if (!vis?.show) return null;
  const run = async () => {
    const x = typeof input === "function" ? input() : input ?? {};
    if (x === null) return;
    const r = await call(() => aiTipAction(kind, x));
    if (r?.ok && r.data) {
      setTip(r.data);
      setDone(new Set());
    }
  };
  return (
    <div className="stack g2" style={compact ? { display: "inline-flex" } : undefined}>
      <div><button type="button" className="a-btn sm ai-btn" disabled={busy} onClick={run}>{busy ? busyLabel : tip ? `✦ ${label} (otra vez)` : `✦ ${label}`}</button></div>
      {err && <p className="a-err" role="status">{err}</p>}
      {tip && (
        <div className="seo-ai stack g3" role="region" aria-label={label}>
          <div className="row between g2" style={{ alignItems: "flex-start" }}>
            <strong>{tip.headline}</strong>
            <button type="button" className="a-btn sm ghost" onClick={() => setTip(null)} aria-label="Cerrar consejo">✕</button>
          </div>
          {tip.points.length > 0 && (
            <ol className="stack g2" style={{ margin: 0, paddingLeft: 20 }}>
              {tip.points.map((p, i) => <li key={i}><b>{p.title}.</b> {p.detail}</li>)}
            </ol>
          )}
          {tip.drafts.map((d, i) => (
            <div key={i} className="seo-ai-opt" style={{ alignItems: "flex-start" }}>
              <span className="stack g1"><span className="a-label">{d.label}</span><span style={{ whiteSpace: "pre-line" }}>{d.text}</span></span>
              <span className="row g1">
                {onDraft && <button type="button" className="a-btn sm primary" onClick={() => { onDraft(d.text); setDone((s) => new Set(s).add(i)); }}>Usar</button>}
                <button type="button" className="a-btn sm" onClick={async () => { if (await copyText(d.text)) setDone((s) => new Set(s).add(i)); }}>{done.has(i) ? "Listo ✓" : "Copiar"}</button>
              </span>
            </div>
          ))}
          {tip.credits ? <p className="a-cap" style={{ margin: 0 }}>Usó {tip.credits} {tip.credits === 1 ? "crédito" : "créditos"} de tu Asesor IA.</p> : null}
        </div>
      )}
      <AiBuyDialog ref={ref} what={what} />
    </div>
  );
}
