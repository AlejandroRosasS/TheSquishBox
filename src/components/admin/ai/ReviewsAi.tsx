"use client";

import { useState } from "react";
import { aiReviewPlanAction } from "@/app/admin/ai-actions";
import type { ReviewPlan } from "@/lib/ai/config";
import { AiBuyDialog } from "../AiBuyDialog";
import { copyText, useAiCall, useAiVisible } from "./useAiCall";
import { useFreeNumbers } from "./SalesAi";

/**
 * Reseñas: meta gratis («te faltan N reseñas de 5 estrellas para llegar a 4.8», todos los planes)
 * y «✦ Plan para conseguir más reseñas» del Asesor IA.
 */
export function ReviewGoalCard() {
  const { nums } = useFreeNumbers();
  const { busy, err, ref, call } = useAiCall();
  const ai = useAiVisible()?.show ?? false;
  const [plan, setPlan] = useState<ReviewPlan | null>(null);
  const [copied, setCopied] = useState(false);
  if (!nums) return null;
  const g = nums.reviews;
  const avg = g.average == null ? null : g.average.toLocaleString("es-PE", { maximumFractionDigits: 2 });
  const progress = g.average == null ? 0 : Math.min(100, Math.round((g.average / g.target) * 100));

  return (
    <section className="a-card stack g3" aria-labelledby="rv-goal">
      <h2 className="a-h2" id="rv-goal">Tu meta de reseñas</h2>
      {g.count === 0 ? (
        <p>Todavía no tienes reseñas publicadas. Con las primeras 5, tus productos empiezan a mostrar estrellas en la tienda y en Google.</p>
      ) : g.needed === 0 ? (
        <p>Tienes <b>{g.count}</b> {g.count === 1 ? "reseña" : "reseñas"} con promedio <b>{avg}</b>. ¡Estás en tu meta! Sigue pidiéndolas para que se vean recientes.</p>
      ) : (
        <p>Tienes <b>{g.count}</b> {g.count === 1 ? "reseña" : "reseñas"} con promedio <b>{avg}</b>. Te {g.needed === 1 ? "falta" : "faltan"} <b>{g.needed} {g.needed === 1 ? "reseña" : "reseñas"} de 5 estrellas</b> para llegar a <b>{g.target.toLocaleString("es-PE")}</b>.</p>
      )}
      {g.count > 0 && <span className="biz-meter" aria-hidden="true"><span style={{ width: `${progress}%` }} /></span>}
      <p className="a-cap" style={{ margin: 0 }}>
        {g.pending > 0 ? `${g.pending} ${g.pending === 1 ? "pedido entregado" : "pedidos entregados"} en los últimos 60 días todavía no ${g.pending === 1 ? "tiene" : "tienen"} pedido de reseña.` : "Todos tus pedidos entregados recientes ya tienen pedido de reseña."}
        {g.rate != null ? ` Hoy reseñan ${g.rate.toLocaleString("es-PE", { maximumFractionDigits: 1 })}% de tus pedidos entregados.` : ""}
      </p>
      {ai && <div><button type="button" className="a-btn sm ai-btn" disabled={busy} onClick={async () => { const r = await call(aiReviewPlanAction); if (r?.ok && r.data) setPlan(r.data); }}>{busy ? "Armando tu plan…" : "✦ Plan para conseguir más reseñas"}</button></div>}
      {err && <p className="a-err" role="status">{err}</p>}
      {plan && (
        <div className="seo-ai stack g3" role="region" aria-label="Plan de reseñas de tu Asesor IA">
          <b>{plan.headline}</b>
          <ol className="ai-steps">{plan.steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
          <div className="seo-ai-opt">
            <span className="stack g1"><span className="a-label">Mensaje para pedirla</span><span style={{ whiteSpace: "pre-line" }}>{plan.message}</span></span>
            <button type="button" className="a-btn sm" onClick={async () => { if (await copyText(plan.message)) setCopied(true); }}>{copied ? "Copiado ✓" : "Copiar"}</button>
          </div>
          {plan.who.length > 0 && (
            <div className="stack g1">
              <span className="a-label">A quién pedírsela primero</span>
              <ul className="ai-steps">{plan.who.map((w, i) => <li key={i}><b>{w.ref}</b> · {w.why}</li>)}</ul>
              <p className="a-cap">Abre cada pedido en Pedidos y toca «Pedir reseña por WhatsApp»: el link de cada cliente es único.</p>
            </div>
          )}
        </div>
      )}
      <AiBuyDialog ref={ref} what="Tu Asesor IA te dice a quién pedirle la reseña primero, cuándo y con qué mensaje, y qué hacer con las malas para que tu promedio suba." />
    </section>
  );
}
