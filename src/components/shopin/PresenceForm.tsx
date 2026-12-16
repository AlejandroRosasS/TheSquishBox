"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setPresence } from "@/app/app/actions";
import { COVERAGE_LABEL, PRESENCE_MODES, type CoverageKind, type PresenceMode } from "@/lib/presence";

type Form = { mode: PresenceMode; country: string; city: string; coverage: CoverageKind; areas: string };

/** Formulario de Presencia comercial (Shopin › Ficha). */
export function PresenceForm({ slug, initial }: { slug: string; initial: Form }) {
  const [f, setF] = useState<Form>(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const set = <K extends keyof Form>(k: K, v: Form[K]) => setF((x) => ({ ...x, [k]: v }));
  const save = () =>
    start(async () => {
      setMsg(null);
      const r = await setPresence(slug, f);
      setMsg(r.ok ? { ok: true, text: r.text } : { ok: false, text: r.message });
      if (r.ok) router.refresh();
    });
  return (
    <div className="stack g3">
      <fieldset className="stack g1" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-h3" style={{ marginBottom: 6 }}>Cómo opera la marca</legend>
        {PRESENCE_MODES.map((m) => (
          <label key={m.id} className="row g2" style={{ alignItems: "flex-start", minHeight: 44, cursor: "pointer" }}>
            <input type="radio" name={`presence-${slug}`} value={m.id} checked={f.mode === m.id} onChange={() => set("mode", m.id)} style={{ marginTop: 4 }} />
            <span className="stack">
              <b>{m.label}</b>
              <span className="a-cap">{m.help}</span>
            </span>
          </label>
        ))}
      </fieldset>
      <div className="row g2 wrap-row">
        <div className="a-field" style={{ width: 110 }}>
          <label htmlFor={`pr-country-${slug}`}>País</label>
          <input id={`pr-country-${slug}`} className="a-input" maxLength={2} value={f.country} onChange={(e) => set("country", e.target.value.toUpperCase())} />
        </div>
        <div className="a-field" style={{ flex: "1 1 180px" }}>
          <label htmlFor={`pr-city-${slug}`}>Ciudad objetivo</label>
          <input id={`pr-city-${slug}`} className="a-input" placeholder="Lima" value={f.city} onChange={(e) => set("city", e.target.value)} />
        </div>
        <div className="a-field" style={{ flex: "1 1 220px" }}>
          <label htmlFor={`pr-cov-${slug}`}>Cobertura</label>
          <select id={`pr-cov-${slug}`} className="a-select" value={f.coverage} onChange={(e) => set("coverage", e.target.value as CoverageKind)}>
            {(Object.keys(COVERAGE_LABEL) as CoverageKind[]).map((k) => <option key={k} value={k}>{COVERAGE_LABEL[k]}</option>)}
          </select>
        </div>
      </div>
      <div className="a-field">
        <label htmlFor={`pr-areas-${slug}`}>Otras zonas que atiende (opcional)</label>
        <input id={`pr-areas-${slug}`} className="a-input" placeholder="Callao, Lima Metropolitana" value={f.areas} onChange={(e) => set("areas", e.target.value)} />
        <span className="a-cap">Separadas por coma. Se suman a los distritos de delivery.</span>
      </div>
      <div className="row g2 wrap-row">
        <button type="button" className="a-btn primary" disabled={pending} onClick={save}>{pending ? "Guardando…" : "Guardar presencia comercial"}</button>
        {msg && <span className={msg.ok ? "a-cap" : "shp-err"} role="status">{msg.text}</span>}
      </div>
    </div>
  );
}
