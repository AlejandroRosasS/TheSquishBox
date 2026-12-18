"use client";

import { useState } from "react";
import { aiFixAction } from "@/app/admin/ai-actions";
import { VERDICT_FIX, type FixAdvice } from "@/lib/ai/config";
import type { Reco } from "@/components/seo/SeoReco";
import { AiBuyDialog } from "../AiBuyDialog";
import { copyText, useAiCall } from "./useAiCall";

/**
 * «✦ Resolver con IA» en cada recomendación de Qué mejorar: el asesor la junta con el diagnóstico, el perfil y la etapa,
 * dice si conviene ahora o esperar, da los pasos, textos listos para copiar y palabras clave para agregar con un clic.
 */
export function AiFix({ reco, onKeyword }: { reco: Reco; onKeyword?: (phrase: string) => Promise<boolean> }) {
  const { busy, err, ref, call } = useAiCall();
  const [advice, setAdvice] = useState<FixAdvice | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const mark = (k: string) => setDone((s) => new Set(s).add(k));

  const run = async () => {
    const r = await call(() => aiFixAction({ tag: reco.tag, level: reco.level, title: reco.title, fact: reco.fact, why: reco.why, action: reco.action, edit: reco.edit?.href }));
    if (r?.ok && r.data) {
      setAdvice(r.data);
      setDone(new Set());
    }
  };
  const v = advice ? VERDICT_FIX[advice.verdict] : null;

  return (
    <>
      <button type="button" className="a-btn sm ai-btn" disabled={busy} onClick={run}>{busy ? "El asesor está revisando…" : advice ? "Preguntar de nuevo" : "✦ Resolver con IA"}</button>
      {err && <p className="a-err" role="status" style={{ flexBasis: "100%" }}>{err}</p>}
      {advice && v && (
        <div className="seo-ai stack g3" role="region" aria-label="Cómo resolverlo, según tu Asesor IA" style={{ flexBasis: "100%" }}>
          <div className="row g2 wrap-row"><span className={`st ${v.st}`}>{v.label}</span><b>{advice.headline}</b></div>
          <p className="a-cap">{advice.reasoning}</p>
          {advice.steps.length > 0 && (
            <ol className="ai-steps">
              {advice.steps.map((s, i) => <li key={i}>{s}</li>)}
            </ol>
          )}
          {advice.drafts.map((d, i) => (
            <div key={`d${i}`} className="seo-ai-opt">
              <span className="stack g1"><span className="a-label">{d.label}</span><span>{d.text}</span></span>
              <button type="button" className="a-btn sm" onClick={async () => { if (await copyText(d.text)) mark(`d${i}`); }}>{done.has(`d${i}`) ? "Copiado ✓" : "Copiar"}</button>
            </div>
          ))}
          {onKeyword && advice.keywords.length > 0 && (
            <div className="stack g2">
              <span className="a-label">Agrégalas a tus palabras clave</span>
              <div className="row g2 wrap-row">
                {advice.keywords.map((k) => (
                  <button key={k} type="button" className="a-btn sm" disabled={done.has(`k:${k}`)} onClick={async () => { if (await onKeyword(k)) mark(`k:${k}`); }}>{done.has(`k:${k}`) ? `✓ ${k}` : `+ ${k}`}</button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
      <AiBuyDialog ref={ref} what="Tu Asesor IA junta cada oportunidad con el diagnóstico de tu tienda y su etapa en Google: te dice si conviene hacerlo ya o esperar, los pasos exactos y los textos listos para copiar." />
    </>
  );
}
