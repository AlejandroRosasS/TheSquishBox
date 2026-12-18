"use client";

import { useState } from "react";
import { BLOCK_KINDS, limaToday, rangeLabel, type BlockKind, type BlockedDay } from "@/lib/blockedDays";
import { useAdmin } from "../AdminContext";
import { AIInfo } from "../AdminIcons";
import { useBlockedDays } from "../AdminDelivery";
import { useDb } from "../DbContext";
import { useToday } from "@/lib/useToday";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const newId = () => Math.random().toString(36).slice(2, 10);
const kindLabel = (k: BlockKind) => BLOCK_KINDS.find((x) => x.id === k)?.label ?? k;

/**
 * Admin › Ajustes › Delivery y días libres: días en que la marca no atiende (no hay ventas) o no hace entregas.
 * Un respiro para viajes, ferias o cuando se acaba el stock.
 */
export function BlockedDaysPanel() {
  const { toast } = useAdmin();
  const db = useDb();
  const { list: saved, save } = useBlockedDays();
  const mounted = !!useToday();
  const [edit, setEdit] = useState<BlockedDay[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [tried, setTried] = useState(false);
  const [showPast, setShowPast] = useState(false);

  if (!saved) return <p className="a-cap" style={{ padding: "16px 20px" }}>Cargando días libres…</p>;
  const today = mounted ? limaToday() : "";
  const list = edit ?? saved;
  const dirty = edit !== null && !same(edit, saved);
  const bad = (b: BlockedDay) => !b.from || !b.to || b.to < b.from;
  const errs = list.some(bad) ? ["Revisa las fechas: «Hasta» no puede ser antes de «Desde»."] : [];
  const setRow = (id: string, patch: Partial<BlockedDay>) =>
    setEdit(list.map((b) => (b.id === id ? { ...b, ...patch, ...(patch.from && (!b.to || b.to < patch.from) ? { to: patch.from } : {}) } : b)));
  const past = list.filter((b) => today && b.to < today);
  const shown = list.filter((b) => showPast || !today || b.to >= today || !b.from);
  const closedNow = today ? list.find((b) => b.kind === "closed" && b.from <= today && today <= b.to) : undefined;

  const onSave = async () => {
    setTried(true);
    if (errs.length) return;
    setBusy(true);
    const next = [...list].sort((a, b) => a.from.localeCompare(b.from));
    const ok = await save(next);
    setBusy(false);
    if (ok) {
      setEdit(null);
      setTried(false);
      toast(db ? "Días guardados. La tienda ya los respeta." : "Días guardados en este navegador (demo).");
    }
  };

  const add = () => {
    const d = today || "";
    setEdit([...list, { id: newId(), from: d, to: d, kind: "closed", note: "" }]);
  };

  return (
    <>
      <div className="a-card-h" style={{ flexWrap: "wrap" }}>
        <div className="stack g1">
          <h2 className="a-h2" id="aj-blocked">Días sin atención o sin entregas</h2>
          <p className="a-cap">Para darte un respiro: un viaje, una feria o cuando se te acaba el stock. Elige qué se pausa cada día:</p>
          <ul className="a-cap" style={{ margin: "4px 0 0", paddingLeft: 18 }}>
            {BLOCK_KINDS.map((k) => <li key={k.id}><b>{k.label}:</b> {k.help}</li>)}
          </ul>
          <p className="a-cap">Si escribes un motivo, el cliente lo ve (ej.: «Estamos en una feria»). Los días pasados se ocultan solos.</p>
        </div>
        <button className="a-btn sm" type="button" onClick={add}>+ Agregar días</button>
      </div>
      {closedNow && (
        <div className="a-banner warn" role="status" style={{ margin: "12px 20px 0" }}>
          <AIInfo size="sm" /><span><b>Hoy tu tienda no recibe pedidos</b> ({rangeLabel(closedNow)}). Los clientes ven un aviso y no pueden finalizar la compra.</span>
        </div>
      )}
      {shown.length === 0 ? (
        <p className="a-cap" style={{ padding: "16px 20px" }}>No tienes días bloqueados. Tu tienda atiende y entrega todos los días (según tus días mínimos de anticipación).</p>
      ) : (
        <div className="stack g3" style={{ padding: "16px 20px" }}>
          {shown.map((b) => {
            const wrong = tried && bad(b);
            return (
              <div key={b.id} className="blk-row">
                <div className="a-field"><label htmlFor={`bd-f-${b.id}`}>Desde</label><input id={`bd-f-${b.id}`} className="a-input" type="date" value={b.from} onChange={(e) => setRow(b.id, { from: e.target.value })} aria-invalid={wrong || undefined} /></div>
                <div className="a-field"><label htmlFor={`bd-t-${b.id}`}>Hasta</label><input id={`bd-t-${b.id}`} className="a-input" type="date" min={b.from || undefined} value={b.to} onChange={(e) => setRow(b.id, { to: e.target.value })} aria-invalid={wrong || undefined} /></div>
                <div className="a-field"><label htmlFor={`bd-k-${b.id}`}>Qué se pausa</label>
                  <select id={`bd-k-${b.id}`} className="a-select" value={b.kind} onChange={(e) => setRow(b.id, { kind: e.target.value as BlockKind })}>
                    {BLOCK_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                  </select>
                </div>
                <div className="a-field"><label htmlFor={`bd-n-${b.id}`}>Motivo para el cliente <span className="a-cap">(opcional)</span></label><input id={`bd-n-${b.id}`} className="a-input" maxLength={80} placeholder="Ej.: Estamos de viaje" value={b.note} onChange={(e) => setRow(b.id, { note: e.target.value })} /></div>
                <button className="a-btn ghost sm" type="button" onClick={() => setEdit(list.filter((x) => x.id !== b.id))} aria-label={`Quitar ${b.from ? rangeLabel(b) : "fila"} (${kindLabel(b.kind)})`}>Quitar</button>
              </div>
            );
          })}
        </div>
      )}
      <div className="stack g3" style={{ padding: "0 20px 16px", borderBottom: "1px solid var(--a-border)" }}>
        {past.length > 0 && (
          <button className="a-btn ghost sm" type="button" style={{ alignSelf: "flex-start" }} onClick={() => setShowPast((v) => !v)} aria-expanded={showPast}>
            {showPast ? "Ocultar días pasados" : `Ver días pasados (${past.length})`}
          </button>
        )}
        {tried && errs.length > 0 && <div className="a-banner err" role="alert"><AIInfo size="sm" /><span>{errs.join(" ")}</span></div>}
        <div className="row g2 wrap-row">
          <button className="a-btn primary" type="button" disabled={!dirty || busy} onClick={() => void onSave()}>{busy ? "Guardando…" : "Guardar días"}</button>
          {dirty && !busy && <button className="a-btn ghost" type="button" onClick={() => { setEdit(null); setTried(false); }}>Descartar cambios</button>}
        </div>
      </div>
    </>
  );
}
