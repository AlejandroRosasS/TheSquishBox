"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveWaConfig, setIncludedWa } from "@/app/app/wa-actions";
import { WA_MODE_LABEL, waUnitCost, waWorstMargin, type WaConfig, type WaPackId } from "@/lib/whatsapp/config";
import type { WaUsageRow } from "@/lib/whatsapp/server";
import { money } from "./format";

type Msg = { ok: boolean; text: string } | null;
const pct = (n: number) => `${Math.round(n * 100)}%`;
const numOr = (s: string, d: number) => {
  const n = Number(String(s).replace(",", "."));
  return Number.isFinite(n) ? n : d;
};

/** Shopin › WhatsApp: interruptor, paquetes, exceso, anual y costo de Meta. No guarda si algún precio baja del margen mínimo. */
export function WaConfigEditor({ initial, canEdit }: { initial: WaConfig; canEdit: boolean }) {
  const [v, setV] = useState<WaConfig>(initial);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const off = !canEdit || pending;
  const setPack = (i: number, k: "name" | "messages" | "monthly" | "annual", val: string) =>
    setV((c) => ({ ...c, packs: c.packs.map((p, j) => (j === i ? { ...p, [k]: k === "name" ? val : numOr(val, p[k] as number) } : p)) }));
  const mark = (m: number) => <b style={{ color: m < v.minMargin ? "var(--a-red)" : undefined }}>{pct(m)}</b>;

  return (
    <form
      className="a-card stack g3"
      aria-labelledby="wa-cfg"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const r = await saveWaConfig(v);
          setMsg({ ok: r.ok, text: r.message });
          if (r.ok) router.refresh();
        });
      }}
    >
      <h2 className="a-h2" id="wa-cfg">Paquetes y precios</h2>
      <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
        <input type="checkbox" checked={v.enabled} disabled={off} onChange={(e) => setV({ ...v, enabled: e.target.checked })} />
        <span><b>A la venta</b> · las marcas lo ven en Admin › Notificaciones › WhatsApp y pueden contratarlo (las que ya lo tienen siguen igual si lo apagas)</span>
      </label>
      <p className="a-cap">
        WhatsApp nunca viene incluido en un plan: cualquier marca lo compra aparte. Precios con IGV. El margen es el peor caso: la marca usa todos sus avisos; se descuenta el IGV, la comisión de Culqi (4.7% del cobro) y lo que cobra Meta por aviso ({money(waUnitCost(v))}{v.metaIgvIsCost ? " con su IGV" : ""}).
      </p>
      <div className="a-table" role="table" aria-label="Paquetes de WhatsApp">
        <div className="a-tr head ai-packs" role="row">
          <span role="columnheader">Paquete</span>
          <span role="columnheader">Avisos al mes</span>
          <span role="columnheader">Mes a mes (S/)</span>
          <span role="columnheader">Anual, por mes (S/)</span>
          <span role="columnheader">Margen peor caso</span>
        </div>
        {v.packs.map((p, i) => (
          <div className="a-tr ai-packs" role="row" key={p.id}>
            <span role="cell"><input className="a-input" aria-label={`Nombre del paquete ${i + 1}`} value={p.name} maxLength={30} disabled={off} onChange={(e) => setPack(i, "name", e.target.value)} /></span>
            <span role="cell"><input className="a-input" inputMode="numeric" aria-label={`Avisos del paquete ${p.name}`} value={p.messages} disabled={off} onChange={(e) => setPack(i, "messages", e.target.value)} /></span>
            <span role="cell"><input className="a-input" inputMode="decimal" aria-label={`Precio mes a mes del paquete ${p.name}`} value={p.monthly} disabled={off} onChange={(e) => setPack(i, "monthly", e.target.value)} /></span>
            <span role="cell"><input className="a-input" inputMode="decimal" aria-label={`Precio anual por mes del paquete ${p.name}`} value={p.annual} disabled={off} onChange={(e) => setPack(i, "annual", e.target.value)} /></span>
            <span role="cell" className="a-cap">
              {mark(waWorstMargin(p.monthly, p.messages, v))} mes a mes · {mark(waWorstMargin(p.annual, p.messages, v))} anual
            </span>
          </div>
        ))}
      </div>

      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor="wa-ob">Exceso: avisos por bloque</label>
          <input id="wa-ob" className="a-input" inputMode="numeric" value={v.overageBlock} disabled={off} onChange={(e) => setV({ ...v, overageBlock: numOr(e.target.value, v.overageBlock) })} />
        </div>
        <div className="a-field">
          <label htmlFor="wa-op">Exceso: precio del bloque (S/)</label>
          <input id="wa-op" className="a-input" inputMode="decimal" value={v.overagePrice} disabled={off} onChange={(e) => setV({ ...v, overagePrice: numOr(e.target.value, v.overagePrice) })} />
        </div>
        <div className="a-field">
          <label htmlFor="wa-oc">Tope de exceso propuesto (S/ al mes)</label>
          <input id="wa-oc" className="a-input" inputMode="decimal" value={v.defaultOverageCap} disabled={off} onChange={(e) => setV({ ...v, defaultOverageCap: numOr(e.target.value, v.defaultOverageCap) })} />
        </div>
      </div>
      <p className="a-cap">Margen del exceso: {mark(waWorstMargin(v.overagePrice, v.overageBlock, v))}. Se suma al próximo cobro y nunca pasa del tope que pone la marca.</p>

      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor="wa-cm">Anual: meses de compromiso</label>
          <input id="wa-cm" className="a-input" inputMode="numeric" value={v.commitmentMonths} disabled={off} onChange={(e) => setV({ ...v, commitmentMonths: numOr(e.target.value, v.commitmentMonths) })} />
        </div>
        <div className="a-field">
          <label htmlFor="wa-ex">Anual: salida anticipada (cuotas)</label>
          <input id="wa-ex" className="a-input" inputMode="numeric" value={v.exitMonths} disabled={off} onChange={(e) => setV({ ...v, exitMonths: numOr(e.target.value, v.exitMonths) })} />
        </div>
        <div className="a-field">
          <label htmlFor="wa-mm">Margen mínimo (%)</label>
          <input id="wa-mm" className="a-input" inputMode="numeric" value={Math.round(v.minMargin * 100)} disabled={off} onChange={(e) => setV({ ...v, minMargin: numOr(e.target.value, v.minMargin * 100) / 100 })} />
        </div>
      </div>

      <h3 className="a-h3">Costo de Meta</h3>
      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor="wa-mp">Tarifa por aviso de utilidad en Perú (S/, sin IGV)</label>
          <input id="wa-mp" className="a-input" inputMode="decimal" value={v.metaPrice} disabled={off} onChange={(e) => setV({ ...v, metaPrice: numOr(e.target.value, v.metaPrice) })} />
        </div>
      </div>
      <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
        <input type="checkbox" checked={v.metaIgvIsCost} disabled={off} onChange={(e) => setV({ ...v, metaIgvIsCost: e.target.checked })} />
        <span>Contar el IGV de Meta como costo (peor caso, hasta que el contador confirme que se usa como crédito fiscal)</span>
      </label>
      <p className="a-cap">
        Meta cobra cada plantilla de utilidad entregada (S/ 0.0998 en Perú desde el 1 de octubre de 2026; puede cambiar cada trimestre) y baja hasta 25% por volumen, sumando todas las marcas. Revisa la tarifa en{" "}
        <a href="https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing" target="_blank" rel="noreferrer">Precios de WhatsApp Business</a>.
      </p>

      {canEdit && (
        <div><button type="submit" className="a-btn primary" disabled={pending}>{pending ? "Guardando…" : "Guardar"}</button></div>
      )}
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </form>
  );
}

/** Avisos entregados del mes por marca (lo que factura Meta), con margen real, y pilotos sin costo. */
export function WaUsageTable({ rows, brands, cfg, canEdit }: { rows: WaUsageRow[]; brands: { slug: string; name: string }[]; cfg: WaConfig; canEdit: boolean }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const [slug, setSlug] = useState("");
  const [pack, setPack] = useState<WaPackId>("s");
  const router = useRouter();
  const give = (s: string, p: string) => {
    setMsg(null);
    start(async () => {
      const r = await setIncludedWa(s, p);
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) router.refresh();
    });
  };
  const unit = waUnitCost(cfg);
  const packName = (id: WaPackId | null) => cfg.packs.find((p) => p.id === id)?.name ?? "—";
  return (
    <section className="a-card stack g2" aria-labelledby="wa-use">
      <h2 className="a-h2" id="wa-use">Consumo de este mes</h2>
      {rows.length === 0 ? (
        <p className="a-sub">Ninguna marca tiene paquete ni mandó avisos por WhatsApp este mes.</p>
      ) : (
        <div className="a-table" role="table" aria-label="Avisos de WhatsApp por marca">
          <div className="a-tr head ai-use" role="row">
            <span role="columnheader">Marca</span>
            <span role="columnheader">Paquete</span>
            <span role="columnheader">Avisos del paquete</span>
            <span role="columnheader">Costo Meta del mes</span>
            <span role="columnheader">Acciones</span>
          </div>
          {rows.map((r) => {
            const net = r.price / 1.18 - r.price * 0.047;
            const cost = r.month * unit;
            return (
              <div className="a-tr ai-use" role="row" key={r.slug}>
                <span role="cell"><strong>{r.name}</strong></span>
                <span role="cell" className="stack g1">
                  <span>{packName(r.pack)}</span>
                  <span className="a-cap">{r.mode ? WA_MODE_LABEL[r.mode] : "Sin paquete"}{r.price > 0 ? ` · ${money(r.price)}` : r.included ? " · sin costo" : ""}</span>
                </span>
                <span role="cell">{r.pack ? `${r.used} de ${r.messages}` : "—"}</span>
                <span role="cell" className="stack g1">
                  <span>{money(cost)} <span className="a-cap">({r.month} {r.month === 1 ? "aviso" : "avisos"})</span></span>
                  {net > 0 && <span className="a-cap">Margen {pct(1 - cost / net)}</span>}
                </span>
                <span role="cell">
                  {canEdit && r.included && (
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
          <h3 className="a-h3">Dar un paquete sin costo (pilotos)</h3>
          <p className="a-cap">La marca recibe los avisos del paquete cada mes, sin cobro, hasta que se lo quites. Cada aviso igual lo cobra Meta a Shopin. Si ya lo paga, no se toca.</p>
          <div className="row g2 wrap-row">
            <label htmlFor="wa-g-brand" className="sr-only">Marca</label>
            <select id="wa-g-brand" className="a-select" value={slug} disabled={pending} onChange={(e) => setSlug(e.target.value)}>
              <option value="">Elige la marca</option>
              {brands.map((b) => <option key={b.slug} value={b.slug}>{b.name}</option>)}
            </select>
            <label htmlFor="wa-g-pack" className="sr-only">Paquete</label>
            <select id="wa-g-pack" className="a-select" value={pack} disabled={pending} onChange={(e) => setPack(e.target.value as WaPackId)}>
              {cfg.packs.map((p) => <option key={p.id} value={p.id}>{p.name} · {p.messages} avisos</option>)}
            </select>
            <button type="submit" className="a-btn primary" disabled={pending || !slug}>Dar sin costo</button>
          </div>
        </form>
      )}
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </section>
  );
}
