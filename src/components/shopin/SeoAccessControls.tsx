"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { seoAccessSet } from "@/app/app/actions";

/**
 * Ficha › Search Console: «Ver como Free» (para probar lo que ve una tienda Free, p. ej. en los pilotos)
 * y prueba de Pro de Inteligencia SEO (darla o quitarla a mano).
 */
export function SeoAccessControls({ slug, previewFree, trialUntil, plan, trialDays }: { slug: string; previewFree: boolean; trialUntil: string | null; plan: string; trialDays: number }) {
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
      <label className="row g2" style={{ minHeight: 44, cursor: "pointer" }}>
        <input type="checkbox" checked={previewFree} disabled={pending} onChange={(e) => run({ previewFree: e.target.checked }, e.target.checked ? "Ahora el admin de la marca ve Inteligencia SEO como Free." : "El admin vuelve a ver según su plan.")} />
        <span>Ver como Free <span className="a-cap">(el admin de la marca ve los candados del plan Free; Shopin siempre ve todo)</span></span>
      </label>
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
