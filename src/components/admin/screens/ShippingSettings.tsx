"use client";

import { useMemo, useState } from "react";
import { limaToday, rangeLabel, type BlockedDay } from "@/lib/blockedDays";
import { parseZoneDays, type DeliveryZone } from "@/lib/delivery";
import { pickupLocales } from "@/lib/locales";
import { daysLabel, slotLabel, timeLabel, WEEKDAYS, type ShipMode, type ShipSchedule, type Slot } from "@/lib/schedule";
import { useToday } from "@/lib/useToday";
import { useAdmin } from "../AdminContext";
import { Switch } from "../AdminPage";
import { AIInfo } from "../AdminIcons";
import { useDeliveryZones, useShipSettings, type ShipSettings } from "../AdminDelivery";
import { useDb } from "../DbContext";
import { DeliveryRatesPanel } from "./DeliveryRatesPanel";
import { BlockedCalendar } from "./BlockedCalendar";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const days = (n: number) => (n === 0 ? "El mismo día" : n === 1 ? "1 día" : `${n} días`);
const LEAD_OPTIONS = Array.from({ length: 31 }, (_, i) => i);
const CUTOFFS = Array.from({ length: 28 }, (_, i) => `${String(8 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`);

/**
 * Admin › Ajustes › Entregas y cambios. Todo lo de entregas en un lugar:
 * delivery y recojo (días, franjas opcionales, anticipación, hora de corte), zonas y tarifas (la tabla de siempre,
 * con días por zona), días libres (calendario), cambios y devoluciones, y los datos para Google.
 * Antes, la anticipación, los cambios y lo de Google estaban en Textos › Envíos y cambios.
 */
export function ShippingSettings() {
  const { bundle, toast } = useAdmin();
  const db = useDb();
  const { value: saved, save } = useShipSettings();
  const zonesState = useDeliveryZones();
  const [edit, setEdit] = useState<ShipSettings | null>(null);
  const [busy, setBusy] = useState(false);
  const [editingRates, setEditingRates] = useState(false);
  const mounted = !!useToday();
  const today = mounted ? limaToday() : "";
  const locales = useMemo(() => pickupLocales(bundle.tenant), [bundle.tenant]);

  if (!saved) return <p className="a-cap" style={{ padding: 16 }}>Cargando entregas…</p>;
  const v = edit ?? saved;
  const dirty = edit !== null && !same(edit, saved);
  const set = (patch: Partial<ShipSettings>) => setEdit({ ...v, ...patch });
  const setPol = (patch: Partial<ShipSettings["policies"]>) => set({ policies: { ...v.policies, ...patch } });
  const setShip = (mode: ShipMode, patch: Partial<ShipSchedule>) => set({ schedule: { ...v.schedule, [mode]: { ...v.schedule[mode], ...patch } } });

  const errs: string[] = [];
  if (!v.schedule.delivery.on && !v.schedule.pickup.on) errs.push("Deja prendido el delivery o el recojo: si no, nadie puede comprar.");
  if (v.schedule.delivery.on && !v.schedule.delivery.days.some(Boolean)) errs.push("Marca al menos un día de delivery.");
  if (v.schedule.pickup.on && !locales.length && !v.schedule.pickup.days.some(Boolean)) errs.push("Marca al menos un día de recojo.");

  const onSave = async () => {
    if (errs.length) return;
    setBusy(true);
    const ok = await save(v);
    setBusy(false);
    if (ok) {
      setEdit(null);
      toast(db ? "Guardado. La tienda ya lo muestra." : "Guardado en este navegador (demo).");
    }
  };

  const nextFree = v.blocked.filter((b) => today && b.to >= today)[0];
  const zones = zonesState.zones;
  const zoneDays = (zones ?? []).filter((z) => z.on).map((z) => parseZoneDays(z.days)).filter((d): d is NonNullable<typeof d> => !!d);

  return (
    <div className="stack g4">
      <section className="ship-sum" aria-label="Resumen de entregas">
        <div className="a-card ship-tile"><span className="a-cap">Delivery</span><b>{v.schedule.delivery.on ? daysLabel(v.schedule.delivery.days) : "Apagado"}</b><span className="a-cap">{v.schedule.delivery.on ? (v.schedule.delivery.slots.length ? v.schedule.delivery.slots.map(slotLabel).join(" · ") : "Hora por WhatsApp") : "—"}</span></div>
        <div className="a-card ship-tile"><span className="a-cap">Recojo</span><b>{!v.schedule.pickup.on ? "Apagado" : locales.length ? `En ${locales.length === 1 ? locales[0].name : `${locales.length} locales`}` : daysLabel(v.schedule.pickup.days)}</b><span className="a-cap">{!v.schedule.pickup.on ? "—" : locales.length ? "Según el horario de cada local" : v.schedule.pickup.slots.length ? v.schedule.pickup.slots.map(slotLabel).join(" · ") : "Hora por WhatsApp"}</span></div>
        <div className="a-card ship-tile"><span className="a-cap">Fecha más cercana</span><b>{v.policies.deliveryLeadDays === 0 ? "El mismo día" : v.policies.deliveryLeadDays === 1 ? "Mañana" : `En ${v.policies.deliveryLeadDays} días`}</b><span className="a-cap">{v.schedule.cutoff ? `Pedidos hasta las ${timeLabel(v.schedule.cutoff)}` : "Sin hora de corte"}</span></div>
        <div className={`a-card ship-tile${nextFree ? " warn" : ""}`}><span className="a-cap">Próximo día libre</span><b>{nextFree ? rangeLabel(nextFree).replace(/^del /, "") : "Ninguno"}</b><span className="a-cap">{nextFree ? (nextFree.note || kindText(nextFree)) : "Atiendes todos tus días"}</span></div>
      </section>

      <div className={`ship-cols${editingRates ? " wide" : ""}`}>
        <div className="stack g4" style={{ minWidth: 0 }}>
          <ShipCard mode="delivery" s={v.schedule.delivery} onChange={(p) => setShip("delivery", p)}
            lead={v.policies.deliveryLeadDays} onLead={(n) => setPol({ deliveryLeadDays: n })}
            cutoff={v.schedule.cutoff} onCutoff={(c) => set({ schedule: { ...v.schedule, cutoff: c } })} />
          <ShipCard mode="pickup" s={v.schedule.pickup} onChange={(p) => setShip("pickup", p)} locales={locales.length}
            lead={v.policies.pickupLeadDays} onLead={(n) => setPol({ pickupLeadDays: n })} />

          <section className="a-card flush" aria-labelledby="aj-rates-sum">
            {editingRates ? (
              <>
                <div style={{ padding: "12px 20px 0" }}><button className="a-btn ghost sm" type="button" onClick={() => setEditingRates(false)}>‹ Volver al resumen</button></div>
                <DeliveryRatesPanel state={zonesState} />
              </>
            ) : (
              <ZonesSummary zones={zones} lead={v.policies.deliveryLeadDays} onEdit={() => setEditingRates(true)} />
            )}
          </section>

          <ReturnsCard v={v} setPol={setPol} />
          <GoogleCard v={v} setPol={setPol} zoneMax={zoneDays.length ? Math.max(...zoneDays.map((d) => d.max)) : 0} />
        </div>

        <aside className="stack g4" style={{ minWidth: 0 }}>
          <BlockedCalendar blocked={v.blocked} onChange={(blocked) => set({ blocked })} deliveryDays={v.schedule.delivery.days} today={today} />
        </aside>
      </div>

      {(dirty || busy) && (
        <div className="ship-bar" role="region" aria-label="Guardar cambios de entregas">
          {errs.length > 0 ? <span className="a-cap" role="alert" style={{ color: "#B42318", marginRight: "auto" }}>{errs.join(" ")}</span> : <span className="a-cap" style={{ marginRight: "auto" }}>Tienes cambios sin guardar.</span>}
          <button className="a-btn ghost" type="button" disabled={busy} onClick={() => setEdit(null)}>Descartar</button>
          <button className="a-btn primary" type="button" disabled={busy || errs.length > 0} onClick={() => void onSave()}>{busy ? "Guardando…" : "Guardar cambios"}</button>
        </div>
      )}
    </div>
  );
}

const kindText = (b: BlockedDay) => (b.kind === "closed" ? "No atendemos" : b.kind === "noShipping" ? "Sin delivery ni recojo" : "Sin delivery");

/** Delivery o recojo: prendido, días de la semana, franjas opcionales, anticipación y (delivery) hora de corte. */
function ShipCard({ mode, s, onChange, lead, onLead, cutoff, onCutoff, locales = 0 }: {
  mode: ShipMode; s: ShipSchedule; onChange: (p: Partial<ShipSchedule>) => void; lead: number; onLead: (n: number) => void;
  cutoff?: string; onCutoff?: (c: string) => void; locales?: number;
}) {
  const isDel = mode === "delivery";
  const id = `sh-${mode}`;
  const [adding, setAdding] = useState<Slot | null>(null);
  const addOk = adding && adding.from && adding.to && adding.from < adding.to;
  const useLocales = !isDel && locales > 0;
  return (
    <section className="a-card" aria-labelledby={`${id}-h`}>
      <div className="row between g3">
        <div className="grow"><h2 className="a-h2" id={`${id}-h`}>{isDel ? "Delivery" : "Recojo"}</h2><p className="a-cap">{isDel ? "Qué días y en qué horario llevas pedidos." : "Gratis para el cliente. Qué días puede recoger."}</p></div>
        <Switch on={s.on} onChange={(on) => onChange({ on })} label={isDel ? "Delivery activo" : "Recojo activo"} />
      </div>
      {s.on && (
        <>
          {useLocales ? (
            <p className="a-cap">Recogen en tus Tiendas físicas: los días y horarios salen de cada local (Admin › Tiendas físicas).</p>
          ) : (
            <>
              <div className="stack g2">
                <span className="a-label" id={`${id}-d`}>Días de {isDel ? "delivery" : "recojo"}</span>
                <div className="ship-days" role="group" aria-labelledby={`${id}-d`}>
                  {WEEKDAYS.map((w, i) => (
                    <button key={w.short} type="button" className={`ship-day${s.days[i] ? " on" : ""}`} aria-pressed={s.days[i]} aria-label={w.name}
                      onClick={() => onChange({ days: s.days.map((d, j) => (j === i ? !d : d)) })}>{w.short}</button>
                  ))}
                </div>
              </div>
              <div className="stack g2">
                <span className="a-label">Horarios <span className="a-cap" style={{ display: "inline", fontWeight: 400 }}>(opcional)</span></span>
                <div className="row g2" style={{ flexWrap: "wrap" }}>
                  {s.slots.map((sl, i) => (
                    <span key={`${sl.from}-${sl.to}`} className="ship-chip">{slotLabel(sl)}
                      <button type="button" aria-label={`Quitar horario ${slotLabel(sl)}`} onClick={() => onChange({ slots: s.slots.filter((_, j) => j !== i) })}>×</button>
                    </span>
                  ))}
                  {!adding && s.slots.length < 6 && <button className="a-btn sm" type="button" onClick={() => setAdding({ from: "10:00", to: "13:00" })}>+ Agregar horario</button>}
                </div>
                {adding && (
                  <div className="row g2" style={{ flexWrap: "wrap", alignItems: "flex-end" }}>
                    <div className="a-field"><label htmlFor={`${id}-from`}>Desde</label><input id={`${id}-from`} className="a-input" type="time" step={1800} value={adding.from} onChange={(e) => setAdding({ ...adding, from: e.target.value })} /></div>
                    <div className="a-field"><label htmlFor={`${id}-to`}>Hasta</label><input id={`${id}-to`} className="a-input" type="time" step={1800} value={adding.to} onChange={(e) => setAdding({ ...adding, to: e.target.value })} /></div>
                    <button className="a-btn primary sm" type="button" disabled={!addOk} style={{ minHeight: 44 }} onClick={() => { if (addOk) { onChange({ slots: [...s.slots, adding].sort((a, b) => a.from.localeCompare(b.from)) }); setAdding(null); } }}>Agregar</button>
                    <button className="a-btn ghost sm" type="button" style={{ minHeight: 44 }} onClick={() => setAdding(null)}>Cancelar</button>
                  </div>
                )}
                <p className="a-cap">{s.slots.length ? "El cliente elige uno de estos horarios en el checkout." : "Sin horarios, el cliente elige solo el día y la hora la coordinas por WhatsApp."}</p>
              </div>
            </>
          )}
          <div className="ship-grid">
            <div className="a-field">
              <label htmlFor={`${id}-lead`}>Anticipación mínima</label>
              <select id={`${id}-lead`} className="a-select" value={lead} onChange={(e) => onLead(Number(e.target.value))}>
                {LEAD_OPTIONS.map((n) => <option key={n} value={n}>{days(n)}</option>)}
              </select>
              <span className="a-cap">Desde la compra hasta la primera fecha que puede elegir.{isDel ? " Una zona puede tener la suya en Editar tarifas." : ""}</span>
            </div>
            {isDel && onCutoff && (
              <div className="a-field">
                <label htmlFor={`${id}-cut`}>Hora de corte</label>
                <select id={`${id}-cut`} className="a-select" value={cutoff ?? ""} onChange={(e) => onCutoff(e.target.value)}>
                  <option value="">Sin hora de corte</option>
                  {CUTOFFS.map((c) => <option key={c} value={c}>{timeLabel(c)}</option>)}
                </select>
                <span className="a-cap">Después de esa hora, el pedido cuenta desde mañana (delivery y recojo).</span>
              </div>
            )}
          </div>
        </>
      )}
    </section>
  );
}

/** Resumen de tarifas agrupado por precio; «Editar tarifas» abre la tabla de siempre. */
function ZonesSummary({ zones, lead, onEdit }: { zones: DeliveryZone[] | null; lead: number; onEdit: () => void }) {
  const [margins, setMargins] = useState(false);
  const active = (zones ?? []).filter((z) => z.on);
  const groups = new Map<string, DeliveryZone[]>();
  for (const z of active) {
    const k = z.mode === "coordinate" ? "A coordinar" : `S/ ${Number(z.fee || 0)}`;
    groups.set(k, [...(groups.get(k) ?? []), z]);
  }
  const ordered = [...groups.entries()].sort(([a], [b]) => (a === "A coordinar" ? 1 : b === "A coordinar" ? -1 : parseFloat(a.slice(3)) - parseFloat(b.slice(3))));
  const margin = (zs: DeliveryZone[]) => {
    const ms = zs.map((z) => parseFloat(z.fee) - parseFloat(z.cost)).filter(Number.isFinite);
    if (!ms.length) return "—";
    const lo = Math.min(...ms), hi = Math.max(...ms);
    const f = (n: number) => `${n >= 0 ? "+" : "−"} S/ ${Math.abs(Math.round(n * 100) / 100)}`;
    return lo === hi ? f(lo) : `${f(lo)} a ${f(hi)}`;
  };
  return (
    <>
      <div className="a-card-h" style={{ flexWrap: "wrap" }}>
        <div className="stack g1"><h2 className="a-h2" id="aj-rates-sum">Zonas y tarifas</h2><p className="a-cap">{zones ? `${active.length} ${active.length === 1 ? "zona activa" : "zonas activas"}, agrupadas por lo que cobras.` : "Cargando tarifas…"}</p></div>
        <div className="row g2" style={{ flexWrap: "wrap" }}>
          <label className="row g2 a-cap" style={{ minHeight: 44 }}><input type="checkbox" checked={margins} onChange={(e) => setMargins(e.target.checked)} style={{ width: 18, height: 18 }} /> Ver margen</label>
          <button className="a-btn sm" type="button" onClick={onEdit}>Editar tarifas</button>
        </div>
      </div>
      {ordered.map(([price, zs]) => (
        <div key={price} className="zone-grp">
          <b>{price}</b>
          <div className="row g1" style={{ flexWrap: "wrap" }}>
            {zs.map((z) => {
              const d = parseZoneDays(z.days);
              return <span key={z.name} className="ship-chip soft">{z.name}{z.courier ? ` · ${z.courier}` : ""}{d && d.min !== lead ? ` · ${d.min === d.max ? days(d.min) : `${d.min} a ${d.max} días`}` : ""}</span>;
            })}
          </div>
          <span className="a-cap" style={{ fontWeight: 700, color: "#1F6B35", whiteSpace: "nowrap" }}>{margins && price !== "A coordinar" ? margin(zs) : ""}</span>
        </div>
      ))}
    </>
  );
}

/** Cambios y devoluciones (antes en Textos › Envíos y cambios). */
function ReturnsCard({ v, setPol }: { v: ShipSettings; setPol: (p: Partial<ShipSettings["policies"]>) => void }) {
  const p = v.policies;
  return (
    <section className="a-card" aria-labelledby="aj-returns">
      <div><h2 className="a-h2" id="aj-returns">Cambios y devoluciones</h2><p className="a-cap">Se usa en tu página Cambios y devoluciones y en lo que Google muestra de tus productos. Debe coincidir con Merchant Center.</p></div>
      <div className="row between g3"><b>Aceptas cambios</b><Switch on={p.returnsAccepted} onChange={(on) => setPol({ returnsAccepted: on })} label="Aceptas cambios" /></div>
      {p.returnsAccepted && (
        <>
          <div className="a-seg" role="radiogroup" aria-label="Cuándo aceptas cambios" style={{ justifySelf: "start", alignSelf: "flex-start" }}>
            <button type="button" role="radio" aria-checked={p.returnsOnlyDefects} className={p.returnsOnlyDefects ? "on" : ""} onClick={() => setPol({ returnsOnlyDefects: true })}>Solo por fallas o errores</button>
            <button type="button" role="radio" aria-checked={!p.returnsOnlyDefects} className={!p.returnsOnlyDefects ? "on" : ""} onClick={() => setPol({ returnsOnlyDefects: false })}>También si se arrepiente</button>
          </div>
          <div className="ship-grid">
            <div className="a-field"><label htmlFor="rt-days">Plazo para pedirlo (días)</label><input id="rt-days" className="a-input" inputMode="numeric" value={p.returnDays} onChange={(e) => setPol({ returnDays: Math.min(365, Math.max(0, parseInt(e.target.value.replace(/\D/g, "") || "0", 10))) })} /></div>
            <div className="a-field"><label htmlFor="rt-who">El envío del cambio lo paga</label>
              <select id="rt-who" className="a-select" value={p.customerPaysReturnShipping ? "c" : "t"} onChange={(e) => setPol({ customerPaysReturnShipping: e.target.value === "c" })}><option value="c">El cliente</option><option value="t">La tienda (gratis para el cliente)</option></select>
            </div>
            {p.customerPaysReturnShipping && (
              <div className="a-field"><label htmlFor="rt-fee">Tarifa fija si tú lo recoges <span className="a-cap" style={{ display: "inline" }}>(opcional)</span></label><div className="a-prefix"><span>S/</span><input id="rt-fee" inputMode="decimal" value={p.returnShippingFee || ""} placeholder="0 = lo envía el cliente" onChange={(e) => { const n = parseFloat(e.target.value.replace(",", ".")); setPol({ returnShippingFee: Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0 }); }} /></div></div>
            )}
          </div>
          {p.customerPaysReturnShipping && (
            <label className="row g2" style={{ minHeight: 44 }}><input type="checkbox" checked={p.defectReturnsFree} onChange={(e) => setPol({ defectReturnsFree: e.target.checked })} style={{ width: 18, height: 18 }} /> Si llegó con fallas o equivocado, el cambio es gratis</label>
          )}
          <p className="a-cap">Si cambias quién paga, revisa también el texto de Textos › Términos y políticas › Cambios y devoluciones.</p>
        </>
      )}
    </section>
  );
}

/** Datos para Google (antes en Textos › Envíos y cambios): días hábiles de preparación y traslado y costo de envío. */
function GoogleCard({ v, setPol, zoneMax }: { v: ShipSettings; setPol: (p: Partial<ShipSettings["policies"]>) => void; zoneMax: number }) {
  const p = v.policies;
  const num = (s: string) => Math.min(60, Math.max(0, parseInt(s.replace(/\D/g, "") || "0", 10)));
  const lead = p.deliveryLeadDays;
  const suggested = { handlingDaysMin: lead, handlingDaysMax: lead, transitDaysMin: 1, transitDaysMax: Math.max(1, (zoneMax || lead + 2) - lead) };
  const matches = (Object.keys(suggested) as (keyof typeof suggested)[]).every((k) => p[k] === suggested[k]);
  return (
    <details className="a-card ship-details">
      <summary>
        <span className="grow"><b style={{ fontSize: 16 }}>Para Google</b><br /><span className="a-cap">Google muestra en tus productos: {p.handlingDaysMin}–{p.handlingDaysMax} días de preparación + {p.transitDaysMin}–{p.transitDaysMax} de traslado (hábiles). También se usa en tu página Entregas.</span></span>
        <span className="a-btn sm" aria-hidden="true">Revisar</span>
      </summary>
      <div className="stack g3" style={{ paddingTop: 14 }}>
        <div className="ship-grid">
          <div className="a-field"><label htmlFor="g-h1">Preparación: mínimo</label><input id="g-h1" className="a-input" inputMode="numeric" value={p.handlingDaysMin} onChange={(e) => setPol({ handlingDaysMin: num(e.target.value) })} /></div>
          <div className="a-field"><label htmlFor="g-h2">Preparación: máximo</label><input id="g-h2" className="a-input" inputMode="numeric" value={p.handlingDaysMax} onChange={(e) => setPol({ handlingDaysMax: num(e.target.value) })} /></div>
          <div className="a-field"><label htmlFor="g-t1">Traslado: mínimo</label><input id="g-t1" className="a-input" inputMode="numeric" value={p.transitDaysMin} onChange={(e) => setPol({ transitDaysMin: num(e.target.value) })} /></div>
          <div className="a-field"><label htmlFor="g-t2">Traslado: máximo</label><input id="g-t2" className="a-input" inputMode="numeric" value={p.transitDaysMax} onChange={(e) => setPol({ transitDaysMax: num(e.target.value) })} /></div>
        </div>
        {!matches && (
          <div className="a-banner info"><AIInfo size="sm" /><span>Según tus entregas sugerimos {suggested.handlingDaysMin} de preparación y {suggested.transitDaysMin}–{suggested.transitDaysMax} de traslado. <button type="button" className="a-link" onClick={() => setPol(suggested)}>Usar lo sugerido</button></span></div>
        )}
        <div className="a-field" style={{ maxWidth: 320 }}>
          <label htmlFor="g-rate">Costo de envío para Google</label>
          <div className="a-prefix"><span>S/</span><input id="g-rate" inputMode="decimal" value={p.googleShippingRate || ""} placeholder="Automático" onChange={(e) => { const n = parseFloat(e.target.value.replace(",", ".")); setPol({ googleShippingRate: Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0 }); }} /></div>
          <span className="a-cap">Vacío = la tarifa más alta de tus distritos con precio fijo. Google pide no informar menos de lo que cobras.</span>
        </div>
      </div>
    </details>
  );
}

