"use client";

import { useState } from "react";
import { zoneErrors, type DeliveryMode, type DeliveryZone } from "@/lib/delivery";
import { useAdmin } from "../AdminContext";
import { Switch } from "../AdminPage";
import { AIInfo } from "../AdminIcons";
import { useDeliveryZones, type DeliveryState } from "../AdminDelivery";
import { useDb } from "../DbContext";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** Admin › Ajustes › Tarifas de delivery: precio fijo o «a coordinar» por distrito, costo promedio y activo. */
export function DeliveryRatesPanel({ state }: { state?: DeliveryState } = {}) {
  const { toast } = useAdmin();
  const db = useDb();
  const own = useDeliveryZones();
  const { zones, save } = state ?? own;
  const [edit, setEdit] = useState<DeliveryZone[] | null>(null);
  const [newD, setNewD] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);

  if (!zones) return <p className="a-cap" style={{ padding: "16px 20px" }}>Cargando tarifas…</p>;
  const list = edit ?? zones;
  const dirty = edit !== null && !same(edit, zones);
  const errs = zoneErrors(list);
  const setZone = (i: number, patch: Partial<DeliveryZone>) => setEdit(list.map((z, j) => (j === i ? { ...z, ...patch } : z)));

  const onSave = async () => {
    setTried(true);
    if (errs.length) return;
    setBusy(true);
    const ok = await save(list);
    setBusy(false);
    if (ok) {
      setEdit(null);
      setTried(false);
      toast(db ? "Tarifas guardadas. La tienda ya las muestra." : "Tarifas guardadas en este navegador (demo).");
    }
  };

  return (
    <>
      <div className="a-card-h" style={{ flexWrap: "wrap" }}>
        <div className="stack g1">
          <h2 className="a-h2" id="aj-rates">Tarifas de delivery</h2>
          <p className="a-cap">Por distrito: <b>precio fijo</b> (se cobra en la compra) o <b>a coordinar</b> (la tienda muestra «A coordinar», el total va sin delivery y acuerdas el costo por WhatsApp; puedes anotar el courier, ej. Olva). Los distritos inactivos no aparecen en la tienda. <b>Días de entrega</b> (opcional): para zonas que tardan más que tu anticipación general, ej. «2» o «3 a 5» para provincias; vacío = la general.</p>
        </div>
        <button className="a-btn sm" type="button" onClick={() => setNewD("")}>+ Agregar distrito</button>
      </div>
      {newD !== null && (
        <form
          className="row g2"
          style={{ padding: "12px 20px", borderBottom: "1px solid var(--a-border)" }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!newD.trim()) return;
            setEdit([...list, { name: newD.trim(), mode: "coordinate", fee: "", cost: "", on: true }]);
            setNewD(null);
          }}
        >
          <input className="a-input" autoFocus aria-label="Nombre del distrito o zona" placeholder="Distrito o zona (ej.: Otros distritos de Lima)" value={newD} onChange={(e) => setNewD(e.target.value)} />
          <button className="a-btn primary sm" type="submit">Agregar</button>
          <button className="a-btn ghost sm" type="button" onClick={() => setNewD(null)}>Cancelar</button>
        </form>
      )}
      <div className="rate zone head"><span>Distrito</span><span>Tipo</span><span>Cobro / courier</span><span>Costo promedio</span><span>Días de entrega</span><span>Margen</span><span>Activo</span></div>
      {list.map((z, i) => {
        const coord = z.mode === "coordinate";
        const fee = parseFloat(z.fee), cost = parseFloat(z.cost);
        const has = !coord && Number.isFinite(fee) && Number.isFinite(cost);
        const m = has ? Math.round((fee - cost) * 100) / 100 : 0;
        const missing = tried && z.on && !coord && !(Number.isFinite(fee) && fee >= 0);
        return (
          <div key={i} className={`rate zone ${z.on ? "" : "off"}`}>
            <b className="nm">{z.name}</b>
            <div className="tp">
              <span className="m-lbl">Tipo</span>
              <select className="a-select" value={z.mode} onChange={(e) => setZone(i, { mode: e.target.value as DeliveryMode })} aria-label={`Tipo de cobro ${z.name}`}>
                <option value="fixed">Precio fijo</option>
                <option value="coordinate">A coordinar</option>
              </select>
            </div>
            <div>
              <span className="m-lbl">{coord ? "Courier" : "Cobro"}</span>
              {coord ? (
                <input className="a-input" value={z.courier ?? ""} onChange={(e) => setZone(i, { courier: e.target.value })} placeholder="Courier (ej.: Olva)" aria-label={`Courier ${z.name} (opcional)`} style={{ minHeight: 38, fontSize: 14 }} />
              ) : (
                <div className="a-prefix" style={missing ? { borderColor: "#B42318" } : undefined}>
                  <span>S/</span>
                  <input inputMode="decimal" value={z.fee} onChange={(e) => setZone(i, { fee: e.target.value })} aria-label={`Cobro ${z.name}`} aria-invalid={missing || undefined} />
                </div>
              )}
            </div>
            <div><span className="m-lbl">Costo</span><div className="a-prefix"><span>S/</span><input inputMode="decimal" value={z.cost} onChange={(e) => setZone(i, { cost: e.target.value })} aria-label={`Costo ${z.name}`} /></div></div>
            <div><span className="m-lbl">Días de entrega</span><input className="a-input" value={z.days ?? ""} onChange={(e) => setZone(i, { days: e.target.value })} placeholder="General" aria-label={`Días de entrega ${z.name} (opcional)`} style={{ minHeight: 38, fontSize: 14 }} /></div>
            <span className="mg a-cap" style={{ fontWeight: 700, color: coord || !has ? undefined : m >= 0 ? "#1F6B35" : "#B42318" }}>
              {!z.on ? "No aparece" : coord ? "A coordinar" : has ? `${m >= 0 ? "+" : "−"} S/ ${Math.abs(m)}` : "—"}
            </span>
            <span className="swc"><Switch on={z.on} onChange={(v) => setZone(i, { on: v })} label={`Activo ${z.name}`} /></span>
          </div>
        );
      })}
      <div className="stack g3" style={{ padding: "16px 20px", borderBottom: "1px solid var(--a-border)" }}>
        {tried && errs.length > 0 && (
          <div className="a-banner err" role="alert"><AIInfo size="sm" /><span>{errs.join(" ")}</span></div>
        )}
        <div className="row g2 wrap-row">
          <button className="a-btn primary" type="button" disabled={!dirty || busy} onClick={() => void onSave()}>{busy ? "Guardando…" : "Guardar tarifas"}</button>
          {dirty && !busy && <button className="a-btn ghost" type="button" onClick={() => { setEdit(null); setTried(false); }}>Descartar cambios</button>}
        </div>
      </div>
    </>
  );
}
