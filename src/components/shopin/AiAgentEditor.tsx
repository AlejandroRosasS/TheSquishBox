"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveAiConfig, saveAnthropicKey, setIncludedAi } from "@/app/app/ai-actions";
import { AI_ACTIONS, AI_MODELS, AI_MODE_LABEL, worstMargin, type AiConfig, type AiModelId, type AiPackId } from "@/lib/ai/config";
import { STAGES, STAGE_IDS } from "@/lib/ai/maturity";
import type { AiUsageRow } from "@/lib/ai/server";
import { money } from "./format";

type Msg = { ok: boolean; text: string } | null;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const numOr = (s: string, d: number) => {
  const n = Number(String(s).replace(",", "."));
  return Number.isFinite(n) ? n : d;
};

/** Shopin › Asesor IA: interruptor, packs, exceso, anual, modelos por acción y estimados. Solo dueños editan. */
export function AiConfigEditor({ initial, canEdit }: { initial: AiConfig; canEdit: boolean }) {
  const [v, setV] = useState<AiConfig>(initial);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const off = !canEdit || pending;
  const setPack = (i: number, k: "name" | "credits" | "monthly" | "annual", val: string) =>
    setV((c) => ({ ...c, packs: c.packs.map((p, j) => (j === i ? { ...p, [k]: k === "name" ? val : numOr(val, p[k] as number) } : p)) }));

  return (
    <form
      className="a-card stack g3"
      aria-labelledby="ai-cfg"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const r = await saveAiConfig(v);
          setMsg({ ok: r.ok, text: r.message });
          if (r.ok) router.refresh();
        });
      }}
    >
      <h2 className="a-h2" id="ai-cfg">Packs y precios</h2>
      <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
        <input type="checkbox" checked={v.enabled} disabled={off} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />
        <span><b>Activo</b> · las marcas lo ven en Admin › SEO › Asesor IA y pueden contratarlo (las que ya lo tienen siguen igual si lo apagas)</span>
      </label>
      <p className="a-cap">
        1 crédito = US$ 0.01 de costo real en Claude. Precios con IGV. El margen es el peor caso: la marca usa todos sus créditos, menos IGV, comisión de Culqi (4.2%) y S/ 1 de base de datos y correos.
      </p>
      <div className="a-table" role="table" aria-label="Packs del Asesor IA">
        <div className="a-tr head ai-packs" role="row">
          <span role="columnheader">Pack</span>
          <span role="columnheader">Créditos al mes</span>
          <span role="columnheader">Mes a mes (S/)</span>
          <span role="columnheader">Anual, por mes (S/)</span>
          <span role="columnheader">Margen peor caso</span>
        </div>
        {v.packs.map((p, i) => (
          <div className="a-tr ai-packs" role="row" key={p.id}>
            <span role="cell"><input className="a-input" aria-label={`Nombre del pack ${i + 1}`} value={p.name} maxLength={30} disabled={off} onChange={(e) => setPack(i, "name", e.target.value)} /></span>
            <span role="cell"><input className="a-input" inputMode="numeric" aria-label={`Créditos del pack ${p.name}`} value={p.credits} disabled={off} onChange={(e) => setPack(i, "credits", e.target.value)} /></span>
            <span role="cell"><input className="a-input" inputMode="decimal" aria-label={`Precio mes a mes del pack ${p.name}`} value={p.monthly} disabled={off} onChange={(e) => setPack(i, "monthly", e.target.value)} /></span>
            <span role="cell"><input className="a-input" inputMode="decimal" aria-label={`Precio anual por mes del pack ${p.name}`} value={p.annual} disabled={off} onChange={(e) => setPack(i, "annual", e.target.value)} /></span>
            <span role="cell" className="a-cap">
              {pct(worstMargin(p.monthly, p.credits, v.fx))} mes a mes · {pct(worstMargin(p.annual, p.credits, v.fx))} anual
            </span>
          </div>
        ))}
      </div>

      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor="ai-ob">Exceso: créditos por bloque</label>
          <input id="ai-ob" className="a-input" inputMode="numeric" value={v.overageBlock} disabled={off} onChange={(e) => setV({ ...v, overageBlock: numOr(e.target.value, v.overageBlock) })} />
        </div>
        <div className="a-field">
          <label htmlFor="ai-op">Exceso: precio del bloque (S/)</label>
          <input id="ai-op" className="a-input" inputMode="decimal" value={v.overagePrice} disabled={off} onChange={(e) => setV({ ...v, overagePrice: numOr(e.target.value, v.overagePrice) })} />
        </div>
        <div className="a-field">
          <label htmlFor="ai-oc">Tope de exceso propuesto (S/ al mes)</label>
          <input id="ai-oc" className="a-input" inputMode="decimal" value={v.defaultOverageCap} disabled={off} onChange={(e) => setV({ ...v, defaultOverageCap: numOr(e.target.value, v.defaultOverageCap) })} />
        </div>
      </div>
      <p className="a-cap">Margen del exceso: {pct(worstMargin(v.overagePrice, v.overageBlock, v.fx))}. Se suma al próximo cobro y nunca pasa del tope que pone la marca.</p>

      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor="ai-cm">Anual: meses de compromiso</label>
          <input id="ai-cm" className="a-input" inputMode="numeric" value={v.commitmentMonths} disabled={off} onChange={(e) => setV({ ...v, commitmentMonths: numOr(e.target.value, v.commitmentMonths) })} />
        </div>
        <div className="a-field">
          <label htmlFor="ai-ex">Anual: salida anticipada (cuotas)</label>
          <input id="ai-ex" className="a-input" inputMode="numeric" value={v.exitMonths} disabled={off} onChange={(e) => setV({ ...v, exitMonths: numOr(e.target.value, v.exitMonths) })} />
        </div>
        <div className="a-field">
          <label htmlFor="ai-fx">Tipo de cambio para calcular (S/ por US$)</label>
          <input id="ai-fx" className="a-input" inputMode="decimal" value={v.fx} disabled={off} onChange={(e) => setV({ ...v, fx: numOr(e.target.value, v.fx) })} />
        </div>
      </div>
      <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
        <input type="checkbox" checked={v.freeOnboarding} disabled={off} onChange={(e) => setV({ ...v, freeOnboarding: e.target.checked })} />
        <span>Bienvenida por cuenta de Shopin: la primera evaluación y el perfil de la marca no descuentan créditos</span>
      </label>

      <h3 className="a-h3">Diagnóstico de tienda (pago único)</h3>
      <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
        <input type="checkbox" checked={v.diagnosis.enabled} disabled={off} onChange={(e) => setV({ ...v, diagnosis: { ...v.diagnosis, enabled: e.target.checked } })} />
        <span>Se vende en cualquier plan: evaluación, preguntas, perfil de la marca y plan de 30 días, sin contratar un pack</span>
      </label>
      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor="ai-dp">Precio (S/ con IGV)</label>
          <input id="ai-dp" className="a-input" inputMode="decimal" value={v.diagnosis.price} disabled={off} onChange={(e) => setV({ ...v, diagnosis: { ...v.diagnosis, price: numOr(e.target.value, v.diagnosis.price) } })} />
        </div>
        <div className="a-field">
          <label htmlFor="ai-dd">Días para descontarlo de un pack (0 = sin descuento)</label>
          <input id="ai-dd" className="a-input" inputMode="numeric" value={v.diagnosis.creditDays} disabled={off} onChange={(e) => setV({ ...v, diagnosis: { ...v.diagnosis, creditDays: numOr(e.target.value, v.diagnosis.creditDays) } })} />
        </div>
      </div>
      <p className="a-cap">Si la marca contrata un pack dentro de esos días, el precio del diagnóstico se descuenta una vez del primer mes. Quien contrata un pack directo tiene la bienvenida incluida.</p>

      <h3 className="a-h3">Etapas de la tienda en Google</h3>
      <p className="a-cap">La edad se cuenta desde la primera impresión en Google. El asesor y la marca comparan sus números contra lo esperado para su etapa (crecimiento semanal de impresiones y % de búsquedas con la marca).</p>
      <div className="plan-edit">
        {(["Arrancando termina en (meses)", "Asentándose termina en (meses)", "Creciendo termina en (meses)"] as const).map((label, i) => (
          <div className="a-field" key={label}>
            <label htmlFor={`ai-mc${i}`}>{label}</label>
            <input id={`ai-mc${i}`} className="a-input" inputMode="numeric" value={v.maturity.cuts[i]} disabled={off} onChange={(e) => {
              const cuts = [...v.maturity.cuts] as [number, number, number];
              cuts[i] = numOr(e.target.value, cuts[i]);
              setV({ ...v, maturity: { ...v.maturity, cuts } });
            }} />
          </div>
        ))}
      </div>
      <div className="a-table" role="table" aria-label="Rangos esperados por etapa">
        <div className="a-tr head ai-mat" role="row">
          <span role="columnheader">Etapa</span>
          <span role="columnheader">Crecimiento semanal %</span>
          <span role="columnheader">Búsquedas con marca %</span>
        </div>
        {STAGE_IDS.map((id) => (
          <div className="a-tr ai-mat" role="row" key={id}>
            <span role="cell"><strong>{STAGES[id].name}</strong></span>
            {(["growth", "brand"] as const).map((k) => (
              <span role="cell" className="row g1" key={k}>
                <input className="a-input" inputMode="decimal" aria-label={`${STAGES[id].name}: mínimo de ${k === "growth" ? "crecimiento" : "búsquedas con marca"}`} value={v.maturity[k][id].low} disabled={off} onChange={(e) => setV({ ...v, maturity: { ...v.maturity, [k]: { ...v.maturity[k], [id]: { ...v.maturity[k][id], low: numOr(e.target.value, v.maturity[k][id].low) } } } })} />
                <span aria-hidden="true">a</span>
                <input className="a-input" inputMode="decimal" aria-label={`${STAGES[id].name}: máximo de ${k === "growth" ? "crecimiento" : "búsquedas con marca"}`} value={v.maturity[k][id].high} disabled={off} onChange={(e) => setV({ ...v, maturity: { ...v.maturity, [k]: { ...v.maturity[k], [id]: { ...v.maturity[k][id], high: numOr(e.target.value, v.maturity[k][id].high) } } } })} />
              </span>
            ))}
          </div>
        ))}
      </div>
      <p className="a-cap">Referencias generales para empezar: ajústalas cuando tengamos datos de más marcas.</p>

      <h3 className="a-h3">Modelo y estimado por acción</h3>
      <p className="a-cap">El estimado es lo que ve la marca antes de usar la acción; siempre se descuenta lo real.</p>
      <div className="a-table" role="table" aria-label="Modelo por acción">
        <div className="a-tr head ai-acts" role="row">
          <span role="columnheader">Acción</span>
          <span role="columnheader">Modelo</span>
          <span role="columnheader">Créditos estimados</span>
        </div>
        {AI_ACTIONS.map((a) => (
          <div className="a-tr ai-acts" role="row" key={a.id}>
            <span role="cell" className="stack g1"><strong>{a.label}</strong><span className="a-cap">{a.hint}</span></span>
            <span role="cell">
              <select className="a-select" aria-label={`Modelo para ${a.label}`} value={v.models[a.id]} disabled={off} onChange={(e) => setV({ ...v, models: { ...v.models, [a.id]: e.target.value as AiModelId } })}>
                {AI_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
            </span>
            <span role="cell">
              <input className="a-input" inputMode="numeric" aria-label={`Créditos estimados para ${a.label}`} value={v.estimate[a.id]} disabled={off} onChange={(e) => setV({ ...v, estimate: { ...v.estimate, [a.id]: numOr(e.target.value, v.estimate[a.id]) } })} />
            </span>
          </div>
        ))}
      </div>

      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      {canEdit && (
        <div className="row g2">
          <button type="submit" className="a-btn primary" disabled={pending}>{pending ? "Guardando…" : "Guardar"}</button>
        </div>
      )}
    </form>
  );
}

/** Llave de Claude (platform_secrets 'anthropic'). Se prueba antes de guardar y nunca se vuelve a mostrar. */
export function AiKeyForm({ hasKey, canEdit }: { hasKey: boolean; canEdit: boolean }) {
  const [key, setKey] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [sure, setSure] = useState(false);
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (value: string) => {
    setMsg(null);
    start(async () => {
      const r = await saveAnthropicKey(value);
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) {
        setKey("");
        setSure(false);
        router.refresh();
      }
    });
  };
  return (
    <section className="a-card stack g2" aria-labelledby="ai-key">
      <h2 className="a-h2" id="ai-key">Conexión con Claude</h2>
      <p className="a-sub">
        {hasKey ? <span className="ok-pill">Conectado</span> : <span className="bad-pill">Sin llave</span>}{" "}
        La llave se crea en platform.claude.com › API keys, con la cuenta de la empresa. Se guarda cifrada en la base y solo la usa el servidor.
      </p>
      {canEdit && (
        <form className="row g2 wrap-row" onSubmit={(e) => { e.preventDefault(); run(key); }}>
          <label htmlFor="ai-key-in" className="sr-only">Llave de Claude</label>
          <input id="ai-key-in" className="a-input" type="password" autoComplete="off" placeholder={hasKey ? "Pega una llave nueva para cambiarla" : "sk-ant-…"} value={key} disabled={pending} onChange={(e) => setKey(e.target.value)} style={{ flex: "1 1 260px" }} />
          <button type="submit" className="a-btn primary" disabled={pending || !key.trim()}>{pending ? "Probando…" : "Probar y guardar"}</button>
          {hasKey && (
            <button type="button" className="a-btn danger" disabled={pending} onClick={() => (sure ? run("") : setSure(true))}>
              {sure ? "Sí, borrar la llave" : "Borrar llave"}
            </button>
          )}
        </form>
      )}
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </section>
  );
}

/** Consumo del mes por marca, con margen real, y pilotos sin costo. */
export function AiUsageTable({ rows, brands, packs, fx, canEdit }: { rows: AiUsageRow[]; brands: { slug: string; name: string }[]; packs: AiConfig["packs"]; fx: number; canEdit: boolean }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const [slug, setSlug] = useState("");
  const [pack, setPack] = useState<AiPackId>("s");
  const router = useRouter();
  const give = (s: string, p: string) => {
    setMsg(null);
    start(async () => {
      const r = await setIncludedAi(s, p);
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) router.refresh();
    });
  };
  const packName = (id: AiPackId | null) => packs.find((p) => p.id === id)?.name ?? "—";
  return (
    <section className="a-card stack g2" aria-labelledby="ai-use">
      <h2 className="a-h2" id="ai-use">Consumo de este mes</h2>
      {rows.length === 0 ? (
        <p className="a-sub">Ninguna marca usó el asesor este mes.</p>
      ) : (
        <div className="a-table" role="table" aria-label="Consumo del Asesor IA por marca">
          <div className="a-tr head ai-use" role="row">
            <span role="columnheader">Marca</span>
            <span role="columnheader">Pack</span>
            <span role="columnheader">Créditos usados</span>
            <span role="columnheader">Costo real</span>
            <span role="columnheader">Acciones</span>
          </div>
          {rows.map((r) => {
            const net = (r.price / 1.18) * (1 - 0.042);
            const cost = r.costUsd * fx;
            return (
              <div className="a-tr ai-use" role="row" key={r.slug}>
                <span role="cell" className="stack g1"><strong>{r.name}</strong><span className="a-cap">{r.calls} {r.calls === 1 ? "uso" : "usos"}</span></span>
                <span role="cell" className="stack g1">
                  <span>{packName(r.pack)}</span>
                  <span className="a-cap">{r.mode ? AI_MODE_LABEL[r.mode] : "Sin contrato"}{r.price > 0 ? ` · ${money(r.price)}` : r.pack ? " · sin costo" : ""}</span>
                </span>
                <span role="cell">{r.used} de {r.credits}</span>
                <span role="cell" className="stack g1">
                  <span>US$ {r.costUsd.toFixed(2)}{r.free > 0 && <span className="a-cap"> (US$ {r.free.toFixed(2)} de bienvenida)</span>}</span>
                  {net > 0 && <span className="a-cap">Margen {pct(1 - cost / net)}</span>}
                </span>
                <span role="cell">
                  {canEdit && r.pack && r.price === 0 && (
                    <button type="button" className="a-btn sm danger" disabled={pending} onClick={() => give(r.slug, "")}>Quitar piloto</button>
                  )}
                </span>
              </div>
            );
          })}
        </div>
      )}
      {canEdit && (
        <form className="stack g2" onSubmit={(e) => { e.preventDefault(); if (slug) give(slug, pack); }}>
          <h3 className="a-h3">Dar el asesor sin costo (pilotos)</h3>
          <p className="a-cap">La marca recibe los créditos del pack cada mes, sin cobro, hasta que se lo quites. Si ya lo paga, no se toca.</p>
          <div className="row g2 wrap-row">
            <label htmlFor="ai-g-brand" className="sr-only">Marca</label>
            <select id="ai-g-brand" className="a-select" value={slug} disabled={pending} onChange={(e) => setSlug(e.target.value)}>
              <option value="">Elige la marca</option>
              {brands.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
            </select>
            <label htmlFor="ai-g-pack" className="sr-only">Pack</label>
            <select id="ai-g-pack" className="a-select" value={pack} disabled={pending} onChange={(e) => setPack(e.target.value as AiPackId)}>
              {packs.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.credits} créditos</option>)}
            </select>
            <button type="submit" className="a-btn primary" disabled={pending || !slug}>Dar sin costo</button>
          </div>
        </form>
      )}
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </section>
  );
}
