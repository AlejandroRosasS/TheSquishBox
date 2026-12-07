"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { cancelPlanChange, setBrandPlan } from "@/app/shopin/actions";
import { PLAN_IDS, PLAN_LABEL, soles, type PlanId, type PlanLimits } from "@/lib/plans";

/**
 * Ficha › plan de la marca. Para excepciones: la marca cambia de plan sola desde su admin (fase 3).
 * «Gratis» = no se le cobra ni recibe avisos de cobro (pilotos y marcas clave).
 */
export function BrandPlanForm({ slug, plan, comped, planNext, planNextAt, plans, canEdit }: {
  slug: string;
  plan: PlanId;
  comped: boolean;
  planNext: PlanId | null;
  planNextAt: string | null;
  plans: Record<PlanId, PlanLimits>;
  canEdit: boolean;
}) {
  const [p, setP] = useState<PlanId>(plan);
  const [free, setFree] = useState(comped);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const changed = p !== plan || free !== comped;

  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, ok: string) => {
    setMsg(null);
    start(async () => {
      const r = await fn();
      if (r.ok) {
        setMsg({ ok: true, text: ok });
        router.refresh();
      } else setMsg({ ok: false, text: r.message });
    });
  };

  return (
    <div className="stack g3">
      {planNext && (
        <div className="plan-next row between g2 wrap-row">
          <span>Pasa a <b>{PLAN_LABEL[planNext]}</b> el {planNextAt} (ya se le avisó por correo).</span>
          {canEdit && <button type="button" className="a-btn sm" disabled={pending} onClick={() => run(() => cancelPlanChange(slug), "Cambio cancelado. Sigue en su plan actual.")}>Cancelar el cambio</button>}
        </div>
      )}
      <form className="row g3 wrap-row" style={{ alignItems: "flex-end" }} onSubmit={(e) => { e.preventDefault(); run(() => setBrandPlan(slug, p, free), "Plan guardado."); }}>
        <div className="a-field">
          <label htmlFor="bp-plan">Plan</label>
          <select id="bp-plan" className="a-select" value={p} disabled={!canEdit || pending} onChange={(e) => setP(e.target.value as PlanId)}>
            {PLAN_IDS.map((id) => <option key={id} value={id}>{PLAN_LABEL[id]} · {plans[id].price > 0 ? soles(plans[id].price) : "S/ 0"}</option>)}
          </select>
        </div>
        <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
          <input type="checkbox" checked={free} disabled={!canEdit || pending} onChange={(e) => setFree(e.target.checked)} />
          <span>Gratis (piloto o marca clave: sin cobro ni avisos)</span>
        </label>
        {canEdit && <button type="submit" className="a-btn primary" disabled={pending || !changed}>Guardar plan</button>}
      </form>
      <p className="a-cap">Al guardar se cancela cualquier cambio programado, y los videos se prenden o apagan según el plan (Deluxe los incluye).</p>
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </div>
  );
}
