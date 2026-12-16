"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveCrmRules } from "@/app/app/actions";
import { PLAN_IDS, PLAN_LABEL, type PlanId } from "@/lib/plans";
import { CRM_FEATURES, type CrmRules } from "@/lib/crm";

/** Shopin › Planes › Clientes y recompras: desde qué plan se abre cada función (la casilla del checkout va en todos). */
export function CrmRulesEditor({ rules, canEdit }: { rules: CrmRules; canEdit: boolean }) {
  const [r, setR] = useState(rules);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const dis = !canEdit || pending;
  return (
    <form
      className="a-card stack g3"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        if (r.reminderDays < 7 || r.reminderDays > 365) return setMsg({ ok: false, text: "Recordatorio: entre 7 y 365 días." });
        if (r.trialDays < 1 || r.trialDays > 365) return setMsg({ ok: false, text: "Días gratis: entre 1 y 365." });
        start(async () => {
          const res = await saveCrmRules(r);
          if (res.ok) {
            setMsg({ ok: true, text: "Guardado. Vale para todas las marcas desde ahora." });
            router.refresh();
          } else setMsg({ ok: false, text: res.message });
        });
      }}
    >
      <h2 className="a-label">Clientes y recompras</h2>
      <div className="plan-edit">
        {CRM_FEATURES.map((f) => (
          <div className="a-field" key={f.key}>
            <label htmlFor={`crm-${f.key}`}>{f.label}: desde el plan</label>
            <select id={`crm-${f.key}`} className="a-select" value={r[f.key]} disabled={dis} onChange={(e) => setR({ ...r, [f.key]: e.target.value as PlanId })}>
              {PLAN_IDS.map((id) => <option key={id} value={id}>{PLAN_LABEL[id]}</option>)}
            </select>
            <span className="a-cap">{f.help}</span>
          </div>
        ))}
        <div className="a-field">
          <label htmlFor="crm-reminderDays">Recordatorio: días desde la última compra (cada marca lo puede cambiar)</label>
          <input id="crm-reminderDays" className="a-input" inputMode="numeric" value={String(r.reminderDays)} disabled={dis} onChange={(e) => setR({ ...r, reminderDays: Number(e.target.value.replace(/\D/g, "")) || 0 })} />
        </div>
        <div className="a-field">
          <label htmlFor="crm-trialDays">Días gratis que se dan de un clic en la Ficha</label>
          <input id="crm-trialDays" className="a-input" inputMode="numeric" value={String(r.trialDays)} disabled={dis} onChange={(e) => setR({ ...r, trialDays: Number(e.target.value.replace(/\D/g, "")) || 0 })} />
        </div>
      </div>
      <p className="a-cap">La casilla «quiero recibir promociones» del checkout va en todos los planes, así la lista crece desde el primer pedido. Sin la lista, las demás funciones no se ven. Las marcas con «Pro gratis» usan lo de Pro; los días gratis de la Ficha abren todo.</p>
      {canEdit && (
        <div className="row g2">
          <button type="submit" className="a-btn primary" disabled={pending}>{pending ? "Guardando…" : "Guardar Clientes y recompras"}</button>
        </div>
      )}
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </form>
  );
}
