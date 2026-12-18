"use client";

import { useRef, useState } from "react";
import { aiSeoTextAction } from "@/app/admin/ai-actions";
import { VERDICT_SEO, type SeoTextAdvice } from "@/lib/ai/config";
import type { SeoTarget } from "@/lib/ai/server";
import { AiBuyDialog } from "./AiBuyDialog";

/**
 * Botón «Pedir consejo al Asesor IA» bajo el título y la descripción de una página (inicio, otra página o producto).
 * El asesor mira los clics de esa página, la etapa de la tienda y los cambios recientes: puede decir que esperes,
 * que vuelvas a lo anterior o proponerte 3 títulos y una descripción. Lo que elijas queda como borrador.
 */
export function AiSeoHelper({ target, title, description, onTitle, onDescription }: {
  target: SeoTarget;
  title: string;
  description: string;
  onTitle: (v: string) => void;
  onDescription: (v: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [advice, setAdvice] = useState<SeoTextAdvice | null>(null);
  const [used, setUsed] = useState<string>("");
  const ref = useRef<HTMLDialogElement>(null);

  const run = async () => {
    setBusy(true);
    setErr("");
    try {
      const r = await aiSeoTextAction(target, { title, description });
      if (r.needsPack) ref.current?.showModal();
      else if (r.ok && r.data) {
        setAdvice(r.data);
        setUsed("");
      } else setErr(r.message);
    } catch {
      setErr("No pudimos consultar al asesor. Inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  };
  const use = (key: string, fn: () => void) => {
    fn();
    setUsed(key);
  };

  const v = advice ? VERDICT_SEO[advice.verdict] : null;
  return (
    <div className="stack g2">
      <div>
        <button type="button" className="a-btn sm ai-btn" disabled={busy} onClick={run}>{busy ? "El asesor está revisando tus datos…" : advice ? "Pedir otro consejo" : "✦ Pedir consejo al Asesor IA"}</button>
      </div>
      {err && <p className="a-err" role="status">{err}</p>}
      {advice && v && (
        <div className="seo-ai stack g3" role="region" aria-label="Consejo del Asesor IA">
          <div className="row g2 wrap-row"><span className={`st ${v.st}`}>{v.label}</span><b>{advice.headline}</b></div>
          <p className="a-cap">{advice.reasoning}</p>
          {advice.revert && (
            <div className="seo-ai-opt">
              <span className="stack g1"><b>Volver a lo anterior</b><span className="a-cap">{advice.revert.title || "(título vacío)"} · {advice.revert.description || "(descripción vacía)"}</span></span>
              <button type="button" className="a-btn sm primary" onClick={() => use("revert", () => { onTitle(advice.revert!.title); onDescription(advice.revert!.description); })}>{used === "revert" ? "Puesto ✓" : "Volver a lo anterior"}</button>
            </div>
          )}
          <span className="a-label">Títulos propuestos</span>
          {advice.titleOptions.map((t, i) => (
            <div key={i} className="seo-ai-opt">
              <span className="stack g1"><span>{t.title} {i === 0 && <span className="st prio-baja" style={{ marginLeft: 4 }}>Recomendado</span>}</span><span className="a-cap">{t.why}</span></span>
              <button type="button" className="a-btn sm" onClick={() => use(`t${i}`, () => onTitle(t.title))}>{used === `t${i}` ? "Puesto ✓" : "Usar este"}</button>
            </div>
          ))}
          <span className="a-label">Descripción propuesta</span>
          <div className="seo-ai-opt">
            <span className="stack g1"><span>{advice.description}</span><span className="a-cap">{advice.descriptionWhy}</span></span>
            <button type="button" className="a-btn sm" onClick={() => use("d", () => onDescription(advice.description))}>{used === "d" ? "Puesta ✓" : "Usar esta"}</button>
          </div>
          {used && <p className="a-cap">Quedó como borrador: toca «Publicar» para guardarlo.</p>}
        </div>
      )}
      <AiBuyDialog ref={ref} what="El Asesor IA mira los clics de esta página, la etapa de tu tienda y tus cambios recientes, y te dice si conviene cambiar el título y la descripción (o esperar), con 3 propuestas listas para usar." />
    </div>
  );
}
