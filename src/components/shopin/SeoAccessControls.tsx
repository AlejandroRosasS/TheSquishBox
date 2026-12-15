"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { seoAccessSet } from "@/app/app/actions";
import { PLAN_IDS, PLAN_LABEL, type PlanId } from "@/lib/plans";

/**
 * Ficha › Search Console: «Ver como» Free, Pro o Deluxe (para probar lo que ve cada plan, p. ej. en los pilotos)
 * y prueba de Pro de Inteligencia SEO (darla o quitarla a mano).
 */
export function SeoAccessControls({ slug, preview, trialUntil, plan, trialDays }: { slug: string; preview: PlanId | null; trialUntil: string | null; plan: string; trialDays: number }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (change: Parameters<typeof seoAccessSet>[1], ok: string) =>
    start(async () => {
      setMsg(null);
      const r = await seoAccessSet(slug, change);
      setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.message });
      router.refresh();
    });
  return (
    <div className="stack g2">
      <div className="a-field">
        <label htmlFor={`seo-preview-${slug}`}>El admin de la marca ve Inteligencia SEO como</label>
        <select
          id={`seo-preview-${slug}`}
          className="a-select"
          value={preview ?? ""}
          disabled={pending}
          onChange={(e) => {
            const v = (e.target.value || null) as PlanId | null;
            run({ preview: v }, v ? `Ahora el admin de la marca ve Inteligencia SEO como ${PLAN_LABEL[v]}.` : "El admin vuelve a ver según su plan.");
          }}
        >
          <option value="">Su plan ({PLAN_LABEL[(PLAN_IDS as string[]).includes(plan) ? (plan as PlanId) : "free"]})</option>
          {PLAN_IDS.map((id) => <option key={id} value={id}>{PLAN_LABEL[id]}</option>)}
        </select>
        <span className="a-cap">Para probar lo que ve cada plan. Shopin siempre ve todo.</span>
      </div>
      {plan === "free" && (
        <div className="row g2 wrap-row">
          {trialUntil ? (
            <button type="button" className="a-btn sm ghost" disabled={pending} onClick={() => run({ trialDays: null }, "Prueba quitada.")}>Quitar prueba de Pro</button>
          ) : (
            <button type="button" className="a-btn sm" disabled={pending} onClick={() => run({ trialDays }, `Prueba de Pro por ${trialDays} días activada.`)}>Dar prueba de Pro ({trialDays} días)</button>
          )}
        </div>
      )}
      {msg && <p className={msg.ok ? "a-cap" : "shp-err"} role="status">{msg.text}</p>}
    </div>
  );
}
