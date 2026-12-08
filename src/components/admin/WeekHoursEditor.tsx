"use client";

import { AITrash } from "./AdminIcons";
import { DAYS, type Closure, type DayKey, type WeekHours } from "@/lib/locales";

/** Horario semanal (hasta 2 turnos por día). Lo usan Tiendas físicas y las agendas de Citas. */
export function WeekHoursEditor({ hours, onChange, defaultRange = { from: "10:00", to: "19:00" } }: { hours: WeekHours; onChange: (h: WeekHours) => void; defaultRange?: { from: string; to: string } }) {
  const setDay = (d: DayKey, ranges: WeekHours[DayKey]) => onChange({ ...hours, [d]: ranges });
  const copyMonday = () => {
    const mon = hours.mon;
    onChange({ ...hours, tue: [...mon], wed: [...mon], thu: [...mon], fri: [...mon], sat: [...mon] });
  };
  return (
    <>
      <div className="loc-a-hours">
        {DAYS.map((d) => {
          const ranges = hours[d.key];
          const on = ranges.length > 0;
          return (
            <div key={d.key} className="loc-a-day">
              <label className="row g2" style={{ minHeight: 44, minWidth: 130 }}>
                <input type="checkbox" checked={on} onChange={(e) => setDay(d.key, e.target.checked ? [{ ...defaultRange }] : [])} />
                <b>{d.label}</b>
              </label>
              {on ? (
                <div className="row g2" style={{ flexWrap: "wrap" }}>
                  {ranges.map((r, i) => (
                    <span key={i} className="row g1">
                      <input className="a-input" type="time" step={900} aria-label={`${d.label}, turno ${i + 1}, desde`} value={r.from} onChange={(e) => setDay(d.key, ranges.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} style={{ width: 120 }} />
                      <span aria-hidden="true">–</span>
                      <input className="a-input" type="time" step={900} aria-label={`${d.label}, turno ${i + 1}, hasta`} value={r.to} onChange={(e) => setDay(d.key, ranges.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} style={{ width: 120 }} />
                      {i === 1 && <button className="a-btn ghost sm" type="button" aria-label={`Quitar segundo turno del ${d.label.toLowerCase()}`} onClick={() => setDay(d.key, [ranges[0]])}><AITrash size="sm" /></button>}
                    </span>
                  ))}
                  {ranges.length === 1 && <button className="a-btn ghost sm" type="button" onClick={() => setDay(d.key, [...ranges, { from: "16:00", to: "20:00" }])}>+ Segundo turno</button>}
                </div>
              ) : (
                <span className="a-cap">Cerrado</span>
              )}
            </div>
          );
        })}
      </div>
      {hours.mon.length > 0 && <button className="a-btn ghost sm" type="button" style={{ alignSelf: "flex-start" }} onClick={copyMonday}>Copiar el lunes de martes a sábado</button>}
      {DAYS.some((d) => hours[d.key].some((r) => r.from >= r.to)) && <p className="a-cap" role="alert" style={{ color: "var(--a-red)" }}>Hay un turno que termina antes de empezar: no se mostrará.</p>}
    </>
  );
}

/** Feriados y días cerrados (AAAA-MM-DD + motivo opcional). */
export function ClosuresEditor({ closures, onChange }: { closures: Closure[]; onChange: (c: Closure[]) => void }) {
  return (
    <>
      {closures.map((c, i) => (
        <div key={i} className="row g2" style={{ flexWrap: "wrap" }}>
          <input className="a-input" type="date" aria-label={`Cierre ${i + 1}, fecha`} value={c.date} onChange={(e) => onChange(closures.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} style={{ width: 170 }} />
          <input className="a-input" maxLength={40} placeholder="Motivo (opcional): Navidad" aria-label={`Cierre ${i + 1}, motivo`} value={c.note} onChange={(e) => onChange(closures.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)))} style={{ flex: "1 1 200px", width: "auto" }} />
          <button className="a-btn ghost sm" type="button" aria-label={`Quitar cierre ${i + 1}`} onClick={() => onChange(closures.filter((_, j) => j !== i))}><AITrash size="sm" /></button>
        </div>
      ))}
      <button className="a-btn ghost sm" type="button" style={{ alignSelf: "flex-start" }} onClick={() => onChange([...closures, { date: "", note: "" }])}>+ Agregar día cerrado</button>
    </>
  );
}
