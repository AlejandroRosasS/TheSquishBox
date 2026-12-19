"use client";

import { useState } from "react";
import { BLOCK_KINDS, rangeLabel, type BlockKind, type BlockedDay } from "@/lib/blockedDays";
import { WEEKDAYS } from "@/lib/schedule";

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Setiembre", "Octubre", "Noviembre", "Diciembre"];
const newId = () => Math.random().toString(36).slice(2, 10);
const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
const kindLabel = (k: BlockKind) => BLOCK_KINDS.find((x) => x.id === k)?.label ?? k;
const covers = (b: BlockedDay, day: string) => b.from <= day && day <= b.to;
const sortList = (l: BlockedDay[]) => [...l].sort((a, b) => a.from.localeCompare(b.from));

/**
 * Días libres en calendario (Admin › Ajustes › Entregas y cambios).
 * Tocas un día → se marca «No atendemos» y abajo eliges el tipo, el motivo o «Hasta otro día…» (el siguiente toque
 * cierra el rango). Tocar un día ya marcado lo abre para editarlo o quitarlo. Mismo dato de siempre: checkout.blockedDays.
 */
export function BlockedCalendar({ blocked, onChange, deliveryDays, today }: {
  blocked: BlockedDay[]; onChange: (list: BlockedDay[]) => void; deliveryDays: boolean[]; today: string;
}) {
  const [month, setMonth] = useState("");
  const [selId, setSelId] = useState<string | null>(null);
  const [ranging, setRanging] = useState(false);

  if (!today) return <section className="a-card"><p className="a-cap">Cargando calendario…</p></section>;
  const ym = month || today.slice(0, 7);
  const [y, m] = ym.split("-").map(Number);
  const firstDow = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7; // lunes = 0
  const daysIn = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const canPrev = ym > today.slice(0, 7);
  const shift = (n: number) => {
    const d = new Date(Date.UTC(y, m - 1 + n, 1));
    setMonth(`${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`);
  };

  const sel = blocked.find((b) => b.id === selId) ?? null;
  const upcoming = blocked.filter((b) => b.to >= today);
  const update = (id: string, patch: Partial<BlockedDay>) => onChange(blocked.map((b) => (b.id === id ? { ...b, ...patch } : b)));
  const remove = (id: string) => {
    onChange(blocked.filter((b) => b.id !== id));
    if (selId === id) { setSelId(null); setRanging(false); }
  };

  const tap = (day: string) => {
    if (sel && ranging) {
      const from = day < sel.from ? day : sel.from;
      const to = day < sel.from ? sel.to : day;
      onChange(sortList(blocked.map((b) => (b.id === sel.id ? { ...b, from, to } : b))));
      setRanging(false);
      return;
    }
    const hit = blocked.find((b) => covers(b, day));
    if (hit) { setSelId(hit.id); setRanging(false); return; }
    const b: BlockedDay = { id: newId(), from: day, to: day, kind: "closed", note: "" };
    onChange(sortList([...blocked, b]));
    setSelId(b.id);
    setRanging(false);
  };

  const cells: (string | null)[] = [...Array(firstDow).fill(null), ...Array.from({ length: daysIn }, (_, i) => iso(y, m, i + 1))];

  return (
    <section className="a-card" aria-labelledby="aj-blocked">
      <div className="stack g1">
        <h2 className="a-h2" id="aj-blocked">Días libres</h2>
        <p className="a-cap">Para un viaje, una feria o cuando se acaba el stock. Toca un día para marcarlo.</p>
      </div>

      <div className="cal">
        <div className="cal-h">
          <button type="button" className="a-btn ghost sm" onClick={() => shift(-1)} disabled={!canPrev} aria-label="Mes anterior">‹</button>
          <b aria-live="polite">{MONTHS[m - 1]} {y}</b>
          <button type="button" className="a-btn ghost sm" onClick={() => shift(1)} aria-label="Mes siguiente">›</button>
        </div>
        <div className="cal-grid" role="grid" aria-label={`${MONTHS[m - 1]} ${y}`}>
          {WEEKDAYS.map((w) => <span key={w.short} className="cal-dow" aria-hidden>{w.short}</span>)}
          {cells.map((day, i) => {
            if (!day) return <span key={`e${i}`} />;
            const b = blocked.find((x) => covers(x, day));
            const past = day < today;
            const dow = (firstDow + Number(day.slice(8)) - 1) % 7;
            const cls = ["cal-day", b ? `k-${b.kind}` : "", !deliveryDays[dow] ? "rest" : "", day === today ? "today" : "", b && sel && b.id === sel.id ? "sel" : ""].filter(Boolean).join(" ");
            return (
              <button key={day} type="button" className={cls} disabled={past} onClick={() => tap(day)}
                aria-label={`${Number(day.slice(8))} de ${MONTHS[m - 1].toLowerCase()}${b ? `: ${kindLabel(b.kind)}` : ""}${!deliveryDays[dow] ? " (no haces delivery ese día de la semana)" : ""}`}>
                {Number(day.slice(8))}
              </button>
            );
          })}
        </div>
        <div className="cal-legend a-cap">
          <span><i className="k-closed" />No atendemos</span>
          <span><i className="k-noShipping" />Sin delivery ni recojo</span>
          <span><i className="k-noDelivery" />Sin delivery</span>
        </div>
      </div>

      {sel && (
        <div className="cal-edit" role="group" aria-label={`Editar ${rangeLabel(sel)}`}>
          {ranging ? (
            <p className="a-cap" role="status"><b>Toca el último día</b> del rango en el calendario.</p>
          ) : (
            <>
              <b>{rangeLabel(sel).replace(/^del /, "Del ").replace(/^el /, "El ")}</b>
              <div className="stack g1" role="radiogroup" aria-label="Qué se pausa">
                {BLOCK_KINDS.map((k) => (
                  <label key={k.id} className="cal-kind">
                    <input type="radio" name="blk-kind" checked={sel.kind === k.id} onChange={() => update(sel.id, { kind: k.id })} />
                    <span><b>{k.label}</b><span className="a-cap">{k.help}</span></span>
                  </label>
                ))}
              </div>
              <div className="a-field">
                <label htmlFor="blk-note">Motivo que ve el cliente <span className="a-cap" style={{ display: "inline" }}>(opcional)</span></label>
                <input id="blk-note" className="a-input" maxLength={80} placeholder="Ej.: Estamos en una feria" value={sel.note} onChange={(e) => update(sel.id, { note: e.target.value })} />
              </div>
              <div className="row g2" style={{ flexWrap: "wrap" }}>
                <button type="button" className="a-btn sm" onClick={() => setRanging(true)}>{sel.from === sel.to ? "Hasta otro día…" : "Cambiar último día…"}</button>
                <button type="button" className="a-btn ghost sm" onClick={() => remove(sel.id)}>Quitar</button>
                <button type="button" className="a-btn primary sm" style={{ marginLeft: "auto" }} onClick={() => setSelId(null)}>Listo</button>
              </div>
            </>
          )}
        </div>
      )}

      <div className="stack g2">
        <span className="a-label">Próximos</span>
        {upcoming.length === 0 ? (
          <p className="a-cap">Ninguno. Atiendes todos tus días de entrega.</p>
        ) : (
          <div className="row g2" style={{ flexWrap: "wrap" }}>
            {upcoming.map((b) => (
              <span key={b.id} className={`ship-chip cal-chip k-${b.kind}`}>
                <button type="button" className="cal-chip-main" onClick={() => { setSelId(b.id); setRanging(false); setMonth(b.from.slice(0, 7) < today.slice(0, 7) ? today.slice(0, 7) : b.from.slice(0, 7)); }}>
                  {rangeLabel(b).replace(/^del /, "").replace(/^el /, "")}{b.note ? ` · ${b.note}` : ""}
                </button>
                <button type="button" aria-label={`Quitar ${rangeLabel(b)}`} onClick={() => remove(b.id)}>×</button>
              </span>
            ))}
          </div>
        )}
        <p className="a-cap">Los días grises son los que no haces delivery cada semana. Los días pasados se ocultan solos.</p>
      </div>
    </section>
  );
}
