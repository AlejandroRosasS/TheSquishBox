"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { runPlanReview, savePlans } from "@/app/shopin/actions";
import { PLAN_IDS, PLAN_LABEL, type PlanId, type PlanLimits, type PlanRules } from "@/lib/plans";

type Field = { key: keyof PlanLimits; label: string; unit: string; optional: boolean };
const FIELDS: Field[] = [
  { key: "price", label: "Precio al mes", unit: "S/ con IGV", optional: false },
  { key: "storageMb", label: "Espacio de fotos", unit: "MB", optional: true },
  { key: "visits", label: "Visitas al mes", unit: "", optional: true },
  { key: "orders", label: "Pedidos web al mes", unit: "", optional: true },
  { key: "emails", label: "Avisos por correo al mes", unit: "", optional: true },
  { key: "telegram", label: "Avisos por Telegram al mes", unit: "", optional: true },
  { key: "videoMb", label: "Espacio de videos", unit: "MB (0 = sin videos)", optional: false },
  { key: "locales", label: "Tiendas físicas", unit: "", optional: true },
  { key: "agendas", label: "Agendas de citas", unit: "", optional: true },
  { key: "appointments", label: "Citas al mes", unit: "", optional: true },
];

const str = (v: number | null) => (v == null ? "" : String(v));

/** Shopin › Planes: precios y topes por plan + reglas del paso de plan. Vacío = sin límite. */
export function PlansEditor({ plans, rules, canEdit }: { plans: Record<PlanId, PlanLimits>; rules: PlanRules; canEdit: boolean }) {
  const initial = Object.fromEntries(PLAN_IDS.map((id) => [id, Object.fromEntries(FIELDS.map((f) => [f.key, str(plans[id][f.key])]))])) as Record<string, Record<string, string>>;
  const initialRules = { overMonths: String(rules.overMonths), noticeDays: String(rules.noticeDays), nearPct: String(rules.nearPct), copyEmail: rules.copyEmail };
  const [p, setP] = useState(initial);
  const [r, setR] = useState(initialRules);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const changed = JSON.stringify(p) !== JSON.stringify(initial) || JSON.stringify(r) !== JSON.stringify(initialRules);

  return (
    <form
      className="stack g3"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const res = await savePlans(p, r);
          if (res.ok) {
            setMsg({ ok: true, text: "Guardado. Vale para todas las marcas desde ahora." });
            router.refresh();
          } else setMsg({ ok: false, text: res.message });
        });
      }}
    >
      <section className="a-card">
        <h2 className="a-label">Precios y topes</h2>
        <div className="plan-edit">
          {PLAN_IDS.map((id) => (
            <fieldset key={id} className="plan-card">
              <legend><b>{PLAN_LABEL[id]}</b></legend>
              {FIELDS.map((f) => {
                const fid = `pl-${id}-${f.key}`;
                return (
                  <div className="a-field" key={f.key}>
                    <label htmlFor={fid}>{f.label}{f.unit ? ` (${f.unit})` : ""}</label>
                    <input
                      id={fid}
                      className="a-input"
                      inputMode="decimal"
                      value={p[id][f.key]}
                      placeholder={f.optional ? "Sin límite" : "0"}
                      disabled={!canEdit || pending}
                      onChange={(e) => setP({ ...p, [id]: { ...p[id], [f.key]: e.target.value } })}
                    />
                  </div>
                );
              })}
            </fieldset>
          ))}
        </div>
        <p className="a-cap">Deja vacío un tope para «sin límite». El espacio de fotos no hace pasar de plan; las visitas, los pedidos web y los avisos sí. Las tiendas físicas son un tope de cuántas puede tener cada marca (no hacen pasar de plan). Al llegar al tope de correos o de Telegram, ese canal se corta hasta fin de mes (se avisa por el otro canal); los pedidos siguen entrando al admin.</p>
      </section>

      <section className="a-card">
        <h2 className="a-label">Reglas</h2>
        <div className="plan-edit">
          <div className="a-field">
            <label htmlFor="pr-months">Meses seguidos sobre el tope para pasar de plan</label>
            <input id="pr-months" className="a-input" inputMode="numeric" value={r.overMonths} disabled={!canEdit || pending} onChange={(e) => setR({ ...r, overMonths: e.target.value })} />
          </div>
          <div className="a-field">
            <label htmlFor="pr-days">Días de aviso antes del cambio</label>
            <input id="pr-days" className="a-input" inputMode="numeric" value={r.noticeDays} disabled={!canEdit || pending} onChange={(e) => setR({ ...r, noticeDays: e.target.value })} />
          </div>
          <div className="a-field">
            <label htmlFor="pr-near">Aviso «estás cerca» desde (%)</label>
            <input id="pr-near" className="a-input" inputMode="numeric" value={r.nearPct} disabled={!canEdit || pending} onChange={(e) => setR({ ...r, nearPct: e.target.value })} />
          </div>
          <div className="a-field">
            <label htmlFor="pr-copy">Copia de cada aviso a</label>
            <input id="pr-copy" className="a-input" type="email" value={r.copyEmail} disabled={!canEdit || pending} onChange={(e) => setR({ ...r, copyEmail: e.target.value })} />
          </div>
        </div>
        <p className="a-cap">La revisión corre sola todos los días a las 9:00 (hora de Lima). Las marcas con plan gratis no reciben avisos ni cambios.</p>
      </section>

      {canEdit && (
        <div className="row g2">
          <button type="submit" className="a-btn primary" disabled={pending || !changed}>{pending ? "Guardando…" : "Guardar planes"}</button>
        </div>
      )}
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </form>
  );
}

/** Corre la revisión diaria ahora (mismo proceso que el cron) y muestra qué hizo. */
export function RunReviewButton() {
  const [pending, start] = useTransition();
  const [out, setOut] = useState<string | null>(null);
  const router = useRouter();
  return (
    <div className="stack g1" style={{ alignItems: "flex-end" }}>
      <button
        type="button"
        className="a-btn"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await runPlanReview();
            setOut(r.ok ? r.lines.map((l) => `${l.slug}: ${l.actions.join(", ") || "sin cambios"}`).join(" · ") || "Sin marcas." : r.message);
            router.refresh();
          })
        }
      >
        {pending ? "Revisando…" : "Revisar ahora"}
      </button>
      {out && <span className="a-cap" role="status">{out}</span>}
    </div>
  );
}
