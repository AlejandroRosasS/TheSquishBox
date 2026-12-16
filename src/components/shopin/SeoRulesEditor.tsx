"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveSeoRules } from "@/app/app/actions";
import { PLAN_IDS, PLAN_LABEL } from "@/lib/plans";
import type { SeoPlanRules, SeoRules } from "@/lib/seo/access";

type LimitKey = "queries" | "pages" | "keywords" | "opportunities" | "checks";
const LIMITS: { key: LimitKey; label: string }[] = [
  { key: "keywords", label: "Palabras clave activas" },
  { key: "opportunities", label: "Oportunidades con detalle" },
  { key: "checks", label: "Mejoras del puntaje con detalle" },
  { key: "queries", label: "Búsquedas visibles" },
  { key: "pages", label: "Páginas visibles" },
];
const PERIODS = [7, 28, 90, 365];
const PERIOD_LABEL: Record<number, string> = { 7: "7 días", 28: "28 días", 90: "90 días", 365: "12 meses" };
type NumKey = "minImpressions" | "page2From" | "page2To" | "lowCtrMaxPos" | "dropPct" | "dropMinImpressions" | "trialImpressions" | "trialDays" | "reportHour";
const NUMS: { key: NumKey; label: string }[] = [
  { key: "trialImpressions", label: "Impresiones en 28 días que activan la prueba de Pro (0 = apagada)" },
  { key: "trialDays", label: "Días de prueba de Pro" },
  { key: "minImpressions", label: "Impresiones mínimas para contar una búsqueda" },
  { key: "page2From", label: "«Página 2» desde la posición" },
  { key: "page2To", label: "«Página 2» hasta la posición" },
  { key: "lowCtrMaxPos", label: "«Pocos clics» hasta la posición" },
  { key: "dropPct", label: "Caída que se avisa (%)" },
  { key: "dropMinImpressions", label: "Caída: impresiones mínimas del período anterior" },
  { key: "reportHour", label: "Hora de los informes por Telegram (Lima, 0 a 23)" },
];

const str = (v: number | null) => (v == null ? "" : String(v));

/** Shopin › Planes › Inteligencia SEO: qué ve cada plan y umbrales de las reglas. Vacío = sin límite. */
export function SeoRulesEditor({ rules, canEdit }: { rules: SeoRules; canEdit: boolean }) {
  const [r, setR] = useState(rules);
  const [text, setText] = useState(() => Object.fromEntries(PLAN_IDS.flatMap((id) => LIMITS.map((l) => [`${id}.${l.key}`, str(rules[id][l.key])]))) as Record<string, string>);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const setPlan = (id: (typeof PLAN_IDS)[number], patch: Partial<SeoPlanRules>) => setR({ ...r, [id]: { ...r[id], ...patch } });
  const dis = !canEdit || pending;

  return (
    <form
      className="a-card stack g3"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        const out: Record<string, unknown> = { ...r };
        for (const id of PLAN_IDS) {
          const p: Record<string, unknown> = { ...r[id] };
          for (const l of LIMITS) {
            const t = (text[`${id}.${l.key}`] ?? "").trim();
            if (t && !/^\d+$/.test(t)) return setMsg({ ok: false, text: `${PLAN_LABEL[id]} · ${l.label}: «${t}» no es un número entero.` });
            p[l.key] = t ? Number(t) : null;
          }
          out[id] = p;
        }
        start(async () => {
          const res = await saveSeoRules(out);
          if (res.ok) {
            setMsg({ ok: true, text: "Guardado. Vale para todas las marcas desde ahora." });
            router.refresh();
          } else setMsg({ ok: false, text: res.message });
        });
      }}
    >
      <h2 className="a-label">Inteligencia SEO</h2>
      <div className="plan-edit">
        {PLAN_IDS.map((id) => (
          <fieldset key={id} className="plan-card">
            <legend><b>{PLAN_LABEL[id]}</b></legend>
            {LIMITS.map((l) => {
              const fid = `seo-${id}-${l.key}`;
              return (
                <div className="a-field" key={l.key}>
                  <label htmlFor={fid}>{l.label}</label>
                  <input id={fid} className="a-input" inputMode="numeric" value={text[`${id}.${l.key}`]} placeholder="Sin límite" disabled={dis} onChange={(e) => setText({ ...text, [`${id}.${l.key}`]: e.target.value })} />
                </div>
              );
            })}
            <fieldset className="stack g1" style={{ border: 0, padding: 0, margin: 0 }}>
              <legend className="a-cap">Períodos</legend>
              <div className="row g2 wrap-row">
                {PERIODS.map((d) => (
                  <label key={d} className="row g1" style={{ minHeight: 44 }}>
                    <input type="checkbox" checked={r[id].periods.includes(d)} disabled={dis} onChange={(e) => setPlan(id, { periods: e.target.checked ? [...r[id].periods, d].sort((a, b) => a - b) : r[id].periods.filter((x) => x !== d) })} />
                    {PERIOD_LABEL[d]}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="row g2" style={{ minHeight: 44 }}>
              <input type="checkbox" checked={r[id].chart} disabled={dis} onChange={(e) => setPlan(id, { chart: e.target.checked })} />
              Gráfico, CTR y posición
            </label>
            <label className="row g2" style={{ minHeight: 44 }}>
              <input type="checkbox" checked={r[id].alerts} disabled={dis} onChange={(e) => setPlan(id, { alerts: e.target.checked })} />
              Alertas por Telegram (top 10, caídas)
            </label>
            <label className="row g2" style={{ minHeight: 44 }}>
              <input type="checkbox" checked={r[id].history} disabled={dis} onChange={(e) => setPlan(id, { history: e.target.checked })} />
              Historial de cambios, antes y después y «¿Google ya lo vio?»
            </label>
            <label className="row g2" style={{ minHeight: 44 }}>
              <input type="checkbox" checked={r[id].sales} disabled={dis} onChange={(e) => setPlan(id, { sales: e.target.checked })} />
              Ventas desde Google en soles (GA4)
            </label>
            <label className="row g2" style={{ minHeight: 44 }}>
              <input type="checkbox" checked={r[id].speed} disabled={dis} onChange={(e) => setPlan(id, { speed: e.target.checked })} />
              Velocidad en celular de todas las páginas (sin esto, solo el inicio)
            </label>
            <div className="a-field">
              <label htmlFor={`seo-${id}-links`}>Enlaces hacia la tienda</label>
              <select id={`seo-${id}-links`} className="a-select" value={r[id].links} disabled={dis} onChange={(e) => setPlan(id, { links: e.target.value as SeoPlanRules["links"] })}>
                <option value="none">Solo el checklist «Fuera de tu web»</option>
                <option value="bing">Referencia de Bing (gratis, no exacta)</option>
                <option value="full">DataForSEO completo (si Shopin lo activa en la marca)</option>
              </select>
            </div>
            <div className="a-field">
              <label htmlFor={`seo-${id}-report`}>Informe por Telegram</label>
              <select id={`seo-${id}-report`} className="a-select" value={r[id].report} disabled={dis} onChange={(e) => setPlan(id, { report: e.target.value as SeoPlanRules["report"] })}>
                <option value="weekly">Semanal (lunes)</option>
                <option value="monthly">Mensual (día 1)</option>
                <option value="none">Ninguno</option>
              </select>
            </div>
          </fieldset>
        ))}
      </div>
      <div className="plan-edit">
        {NUMS.map((n) => (
          <div className="a-field" key={n.key}>
            <label htmlFor={`seo-n-${n.key}`}>{n.label}</label>
            <input id={`seo-n-${n.key}`} className="a-input" inputMode="numeric" value={String(r[n.key])} disabled={dis} onChange={(e) => setR({ ...r, [n.key]: Number(e.target.value.replace(",", ".")) || 0 })} />
          </div>
        ))}
      </div>
      <p className="a-cap">Vacío = sin límite. Lo que pasa el límite se ve con candado y un botón para subir de plan; el «momento feliz» (Google empieza a mostrar una palabra clave) llega a todos los planes. La prueba de Pro solo abre Inteligencia SEO: no cambia los topes ni cobra. Las marcas con «Pro gratis» ven lo de Pro; para probar otro plan usa «Ver como» en su Ficha.</p>
      {canEdit && (
        <div className="row g2">
          <button type="submit" className="a-btn primary" disabled={pending}>{pending ? "Guardando…" : "Guardar Inteligencia SEO"}</button>
        </div>
      )}
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </form>
  );
}
