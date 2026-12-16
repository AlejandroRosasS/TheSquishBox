"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { crmTrialSet } from "@/app/app/actions";

/** Ficha › Clientes y recompras: días gratis de todas las funciones (p. ej. para que la marca migre sus clientes). */
export function CrmAccessControls({ slug, trialUntil, trialDays, canEdit }: { slug: string; trialUntil: string | null; trialDays: number; canEdit: boolean }) {
  const [days, setDays] = useState(String(trialDays));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const n = Number(days);
  const bad = !Number.isInteger(n) || n < 1 || n > 365;
  const run = (v: number | null, ok: string) =>
    start(async () => {
      setMsg(null);
      const r = await crmTrialSet(slug, v);
      setMsg(r.ok ? { ok: true, text: ok } : { ok: false, text: r.message });
      router.refresh();
    });
  if (!canEdit) return <p className="a-cap">{trialUntil ? `Tiene todas las funciones gratis hasta el ${trialUntil}.` : "Sin días gratis."}</p>;
  return (
    <div className="stack g2">
      <div className="row g2 wrap-row" style={{ alignItems: "flex-end" }}>
        <div className="a-field" style={{ maxWidth: 200 }}>
          <label htmlFor={`crm-days-${slug}`}>Días gratis (todas las funciones)</label>
          <input id={`crm-days-${slug}`} className="a-input" inputMode="numeric" value={days} disabled={pending} onChange={(e) => setDays(e.target.value.replace(/\D/g, ""))} />
        </div>
        <button type="button" className="a-btn sm primary" disabled={pending || bad} onClick={() => run(n, `Listo: Clientes gratis por ${n} días desde hoy.`)}>{trialUntil ? "Cambiar días gratis" : "Dar días gratis"}</button>
        {trialUntil && <button type="button" className="a-btn sm ghost" disabled={pending} onClick={() => run(null, "Días gratis quitados: vuelve a lo que abre su plan.")}>Quitar</button>}
      </div>
      <span className="a-cap">{trialUntil ? `Ahora: gratis hasta el ${trialUntil} (hora de Lima). ` : ""}Los días se cuentan desde hoy. Sirve para que una marca nueva migre sus clientes; no cambia su plan ni cobra.</span>
      {msg && <p className={msg.ok ? "a-cap" : "shp-err"} role="status">{msg.text}</p>}
    </div>
  );
}
