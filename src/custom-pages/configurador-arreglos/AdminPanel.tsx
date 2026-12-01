"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { useInventory } from "@/components/admin/AdminInventory";
import { usePaymentFees } from "@/components/admin/AdminFees";
import { Switch } from "@/components/admin/AdminPage";
import { useToday } from "@/lib/useToday";
import { formatPrice } from "@/lib/format";
import { supplyState, type Supply, type SupplyState } from "@/lib/inventory";
import { realMargin, type PricingRules } from "@/lib/pricing";
import {
  BAND_IDS, KIND_LABEL, bandRange, hue, simulate, toPublic, unitCost, unitPrice,
  type ArrangementConfig, type BandId, type ConfigItem, type ItemKind, type Palette, type SimLine,
} from "./config";
import { useArrangementConfig } from "./useConfig";

const money = (n: number) => formatPrice(n);
/** Orden: flores, floreros, extras. */
const kindOrder = (k: ItemKind) => (Object.keys(KIND_LABEL) as ItemKind[]).indexOf(k);
const parse = (s: string): number | null => {
  const t = s.replace(",", ".").trim();
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};

function MarginTag({ price, cost, rules }: { price: number; cost: number; rules: PricingRules }) {
  const m = cost ? realMargin(price, cost, rules) : null;
  if (m === null) return <span className="a-cap">—</span>;
  const target = rules.mode === "margin" ? rules.margin : (1 - 1 / Math.max(rules.multiplier, 1)) * 100;
  return <span className={`st ${m >= target ? "publicado" : m >= 0 ? "bajo" : "cancelado"}`}>{m}%</span>;
}

/**
 * Panel a medida del configurador de arreglos: bandas de precio, insumos del inventario que ve el cliente
 * (con costo, precio y margen) y un simulador. Paletas y fotos del cliente llegan después.
 */
export function ArrangementAdminPanel() {
  const inv = useInventory();
  const today = useToday();
  const { fees } = usePaymentFees();
  const { config, hydrated, save } = useArrangementConfig();
  const [draft, setDraft] = useState<ArrangementConfig | null>(null);
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- el borrador arranca con lo guardado
    if (hydrated && !draft) setDraft(config);
  }, [hydrated, config, draft]);

  const rules = useMemo(() => ({ ...inv.data.pricing, igvRate: fees.igvRate }), [inv.data.pricing, fees.igvRate]);
  const supplies = useMemo(() => new Map(inv.data.supplies.map((s) => [s.id, s])), [inv.data.supplies]);
  const states = useMemo(() => {
    const m = new Map<string, SupplyState>();
    if (today) for (const s of inv.data.supplies) m.set(s.id, supplyState(s, inv.data.movements, today));
    return m;
  }, [inv.data.supplies, inv.data.movements, today]);
  const avg = (id: string) => states.get(id)?.avgCost ?? 0;

  if (!draft || !inv.hydrated) return <p className="a-cap">Cargando el configurador…</p>;

  const dirty = JSON.stringify(draft) !== JSON.stringify(config);
  const set = (f: (d: ArrangementConfig) => ArrangementConfig) => { setMsg(null); setDraft((d) => (d ? f(d) : d)); };
  const text = (key: string, fallback: number | null) => texts[key] ?? (fallback === null ? "" : String(fallback));
  const setText = (key: string, v: string) => setTexts((t) => ({ ...t, [key]: v }));

  const onSave = async () => {
    const bad = draft.bands.find((b) => b.min !== null && b.max !== null && b.min > b.max);
    if (bad) return setMsg(`En «${bad.name}» el «desde» es mayor que el «hasta».`);
    setBusy(true);
    const ok = await save(draft, toPublic(draft, supplies, avg, rules));
    setBusy(false);
    setMsg(ok ? "Guardado y publicado en la tienda." : "No se pudo guardar del todo. Revisa el aviso e intenta de nuevo.");
  };

  const saveBar = (
    <div className="row g3" style={{ flexWrap: "wrap", alignItems: "center" }}>
      <button className="a-btn primary" type="button" disabled={!dirty || busy} onClick={() => void onSave()}>{busy ? "Guardando…" : "Guardar cambios"}</button>
      {dirty && <button className="a-btn ghost" type="button" onClick={() => { setDraft(config); setTexts({}); setMsg(null); }}>Descartar</button>}
      <span className="a-cap" role="status">{msg ?? (dirty ? "Tienes cambios sin guardar." : "Todo guardado.")} Al guardar, la tienda toma los precios de hoy (nunca los costos).</span>
    </div>
  );

  return (
    <div className="stack g5">
      <p className="a-cap">Precios con las reglas del cotizador: {rules.mode === "margin" ? `margen ${rules.margin}%` : `× ${rules.multiplier}`}{rules.igv ? `, con IGV ${fees.igvRate}%` : ", sin IGV"}. Se cambian en <Link href="/admin/inventario">Inventario › Cotizador</Link>.</p>

      <BandsCard draft={draft} set={set} text={text} setText={setText} />
      <ItemsCard draft={draft} set={set} text={text} setText={setText} supplies={inv.data.supplies} states={states} rules={rules} enabled={inv.data.enabled} />
      {saveBar}
      <Simulator cfg={draft} supplies={supplies} avg={avg} rules={rules} />

      <PalettesCard draft={draft} set={set} supplies={supplies} />
      {saveBar}
      <section className="a-card" aria-labelledby="am-photos">
        <h2 className="a-h2" id="am-photos">Fotos del cliente</h2>
        <p className="a-cap">El cliente puede subir hasta 3 fotos de referencia (se achican en su celular). Llegan con el aviso por Telegram y correo, y se ven en el pedido. Se borran solas apenas se confirma que salieron por Telegram y por correo, o a los 3 días como máximo.</p>
      </section>
    </div>
  );
}

function PalettesCard({ draft, set, supplies }: Pick<EditProps, "draft" | "set"> & { supplies: Map<string, Supply> }) {
  // Colores en uso: los de los insumos del configurador (un color = una opción).
  const colors = [...new Map(draft.items.filter((i) => i.color && supplies.has(i.supplyId)).map((i) => [i.color.toUpperCase(), i.colorName || i.color])).entries()].sort((a, b) => hue(a[0]) - hue(b[0]));
  const setPal = (id: string, patch: Partial<Palette>) => set((d) => ({ ...d, palettes: d.palettes.map((p) => (p.id === id ? { ...p, ...patch } : p)) }));
  const add = () => set((d) => ({ ...d, palettes: [...d.palettes, { id: `p${Date.now().toString(36)}`, name: "", colors: [] }] }));
  return (
    <section className="a-card" aria-labelledby="am-pal">
      <h2 className="a-h2" id="am-pal">Paletas preferidas</h2>
      <p className="a-cap">Combinaciones de colores con nombre. Si el cliente elige una, ve solo las flores de esos colores. Los colores salen de los insumos de arriba.</p>
      {!colors.length && <p className="a-cap">Primero ponle color a los insumos del configurador.</p>}
      {draft.palettes.map((p, i) => (
        <div key={p.id} className="am-item on">
          <div className="row g3" style={{ alignItems: "flex-end", flexWrap: "wrap" }}>
            <div className="a-field grow">
              <label htmlFor={`am-pal-${p.id}`}>Nombre de la paleta {i + 1}</label>
              <input id={`am-pal-${p.id}`} className="a-input" maxLength={40} placeholder="Ej.: Tonos pastel" value={p.name} onChange={(e) => setPal(p.id, { name: e.target.value })} />
            </div>
            <button className="a-btn ghost" type="button" onClick={() => set((d) => ({ ...d, palettes: d.palettes.filter((x) => x.id !== p.id) }))}>Quitar</button>
          </div>
          <div className="row g2" style={{ flexWrap: "wrap" }} role="group" aria-label={`Colores de ${p.name || `la paleta ${i + 1}`}`}>
            {colors.map(([hex, label]) => {
              const on = p.colors.includes(hex);
              return (
                <button key={hex} type="button" className={`a-chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => setPal(p.id, { colors: on ? p.colors.filter((c) => c !== hex) : [...p.colors, hex] })}>
                  <span className="am-dot" style={{ background: hex, width: 14, height: 14 }} aria-hidden="true" />{label}
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <button className="a-btn" type="button" style={{ alignSelf: "flex-start" }} onClick={add} disabled={!colors.length}>Agregar paleta</button>
    </section>
  );
}

type EditProps = {
  draft: ArrangementConfig;
  set: (f: (d: ArrangementConfig) => ArrangementConfig) => void;
  text: (key: string, fallback: number | null) => string;
  setText: (key: string, v: string) => void;
};

function BandsCard({ draft, set, text, setText }: EditProps) {
  const setBand = (id: BandId, patch: Partial<ArrangementConfig["bands"][number]>) =>
    set((d) => ({ ...d, bands: d.bands.map((b) => (b.id === id ? { ...b, ...patch } : b)) }));
  return (
    <section className="a-card" aria-labelledby="am-bands">
      <h2 className="a-h2" id="am-bands">Bandas de precio</h2>
      <p className="a-cap">El cliente primero elige una banda y solo ve los insumos que actives para ella. El rango es lo que verá como precio.</p>
      {draft.bands.map((b, i) => {
        const count = draft.items.filter((it) => it.bands.includes(b.id)).length;
        return (
          <div key={b.id} className="am-band">
            <div className="a-field">
              <label htmlFor={`am-b-${b.id}`}>Nombre de la banda {i + 1}</label>
              <input id={`am-b-${b.id}`} className="a-input" maxLength={40} value={b.name} onChange={(e) => setBand(b.id, { name: e.target.value })} />
            </div>
            <div className="a-field">
              <label htmlFor={`am-min-${b.id}`}>Desde</label>
              <div className="a-prefix"><span>S/</span><input id={`am-min-${b.id}`} inputMode="decimal" placeholder="0.00" value={text(`min:${b.id}`, b.min)} onChange={(e) => { setText(`min:${b.id}`, e.target.value); setBand(b.id, { min: parse(e.target.value) }); }} /></div>
            </div>
            <div className="a-field">
              <label htmlFor={`am-max-${b.id}`}>Hasta</label>
              <div className="a-prefix"><span>S/</span><input id={`am-max-${b.id}`} inputMode="decimal" placeholder="Sin tope" value={text(`max:${b.id}`, b.max)} onChange={(e) => { setText(`max:${b.id}`, e.target.value); setBand(b.id, { max: parse(e.target.value) }); }} /></div>
            </div>
            <p className="a-cap am-band-n">{count === 1 ? "1 insumo" : `${count} insumos`}</p>
          </div>
        );
      })}
    </section>
  );
}

const FILTERS = [
  { id: "on", label: "En el configurador" },
  { id: "all", label: "Todos los insumos" },
] as const;

function ItemsCard({ draft, set, text, setText, supplies, states, rules, enabled }: EditProps & { supplies: Supply[]; states: Map<string, SupplyState>; rules: PricingRules; enabled: boolean }) {
  const [filter, setFilter] = useState<"on" | "all">(draft.items.length ? "on" : "all");
  const [q, setQ] = useState("");
  const active = supplies.filter((s) => !s.archived);
  const itemOf = (id: string) => draft.items.find((i) => i.supplyId === id);
  const setItem = (id: string, patch: Partial<ConfigItem>) => set((d) => ({ ...d, items: d.items.map((i) => (i.supplyId === id ? { ...i, ...patch } : i)) }));
  const toggle = (s: Supply, on: boolean) =>
    set((d) => ({
      ...d,
      items: on
        ? [...d.items, { supplyId: s.id, kind: /florero/i.test(`${s.name} ${s.category}`) ? "florero" : "flor", color: "", colorName: "", price: null, bands: [...BAND_IDS] }]
        : d.items.filter((i) => i.supplyId !== s.id),
    }));
  const needle = q.trim().toLowerCase();
  const list = active
    .filter((s) => (filter === "on" ? !!itemOf(s.id) : true))
    .filter((s) => !needle || `${s.name} ${s.category}`.toLowerCase().includes(needle))
    .sort((a, b) => {
      const ia = itemOf(a.id), ib = itemOf(b.id);
      if (!!ia !== !!ib) return ia ? -1 : 1;
      if (ia && ib && ia.kind !== ib.kind) return kindOrder(ia.kind) - kindOrder(ib.kind);
      return hue(ia?.color ?? "") - hue(ib?.color ?? "") || a.name.localeCompare(b.name);
    });

  return (
    <section className="a-card" aria-labelledby="am-items">
      <h2 className="a-h2" id="am-items">Insumos del configurador</h2>
      <p className="a-cap">Elige qué insumos del inventario puede usar el cliente, su color y en qué bandas aparecen. El costo incluye la merma esperada; si no pones precio, se usa el sugerido.</p>
      {!enabled && <p className="a-cap">El Inventario de insumos está apagado. Préndelo en <Link href="/admin/ajustes#modulos">Ajustes › Módulos</Link> para cargar flores, floreros y sus costos.</p>}
      {enabled && !active.length && <p className="a-cap">Aún no hay insumos. Agrégalos en <Link href="/admin/inventario">Inventario</Link> y aparecerán aquí.</p>}
      {active.length > 0 && (
        <>
          <div className="row g2" style={{ flexWrap: "wrap" }} role="group" aria-label="Mostrar">
            {FILTERS.map((f) => (
              <button key={f.id} type="button" className={`a-chip ${filter === f.id ? "on" : ""}`} aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
                {f.label} <span className="n">{f.id === "on" ? draft.items.length : active.length}</span>
              </button>
            ))}
            <input className="a-input" style={{ maxWidth: 260 }} type="search" placeholder="Buscar insumo" aria-label="Buscar insumo" value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          {!list.length && <p className="a-cap">{filter === "on" ? "Todavía no hay insumos en el configurador. Pasa a «Todos los insumos» y prende los que quieras." : "Ningún insumo coincide."}</p>}
          <ul className="am-items">
            {list.map((s) => {
              const it = itemOf(s.id);
              const st = states.get(s.id);
              const cost = unitCost(s, st?.avgCost ?? 0);
              const price = it ? unitPrice(it, cost, rules) : 0;
              const id = `am-i-${s.id}`;
              return (
                <li key={s.id} className={`am-item ${it ? "on" : ""}`}>
                  <div className="row between g3">
                    <div className="row g3 grow" style={{ minWidth: 0 }}>
                      {it?.color ? <span className="am-dot" style={{ background: it.color }} aria-hidden="true" /> : null}
                      <div style={{ minWidth: 0 }}>
                        <b id={`${id}-n`}>{s.name}</b>
                        <p className="a-cap">{[s.category, `por ${s.unit}`, st?.avgCost ? `costo ${money(cost)}` : "sin compras: sin costo"].filter(Boolean).join(" · ")}</p>
                      </div>
                    </div>
                    <Switch on={!!it} onChange={(v) => toggle(s, v)} label={`Usar ${s.name} en el configurador`} />
                  </div>
                  {it && (
                    <div className="am-item-f">
                      <div className="a-field">
                        <label htmlFor={`${id}-k`}>Tipo</label>
                        <select id={`${id}-k`} className="a-select" value={it.kind} onChange={(e) => setItem(s.id, { kind: e.target.value as ItemKind })}>
                          {(Object.keys(KIND_LABEL) as ItemKind[]).map((k) => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                        </select>
                      </div>
                      <div className="a-field">
                        <label htmlFor={`${id}-c`}>Color</label>
                        <div className="row g2">
                          <input type="color" className="am-color" value={it.color || "#FFFFFF"} onChange={(e) => setItem(s.id, { color: e.target.value.toUpperCase() })} aria-label={`Color de ${s.name}`} />
                          <input id={`${id}-c`} className="a-input" placeholder="Ej.: rosa palo" maxLength={30} value={it.colorName} onChange={(e) => setItem(s.id, { colorName: e.target.value })} />
                        </div>
                      </div>
                      <div className="a-field">
                        <label htmlFor={`${id}-p`}>Precio por {s.unit}</label>
                        <div className="a-prefix"><span>S/</span><input id={`${id}-p`} inputMode="decimal" placeholder={cost ? price.toFixed(2) : "0.00"} value={text(`p:${s.id}`, it.price)} onChange={(e) => { setText(`p:${s.id}`, e.target.value); setItem(s.id, { price: parse(e.target.value) }); }} /></div>
                        <p className="a-cap">{it.price === null ? "Sugerido" : "Manual"} · margen <MarginTag price={price} cost={cost} rules={rules} /></p>
                      </div>
                      <div className="a-field">
                        <span className="a-field-legend" id={`${id}-b`} style={{ margin: 0 }}>Aparece en</span>
                        <div className="row g2" style={{ flexWrap: "wrap" }} role="group" aria-labelledby={`${id}-b`}>
                          {draft.bands.map((b) => {
                            const on = it.bands.includes(b.id);
                            return (
                              <button key={b.id} type="button" className={`a-chip ${on ? "on" : ""}`} aria-pressed={on} onClick={() => setItem(s.id, { bands: on ? it.bands.filter((x) => x !== b.id) : [...it.bands, b.id] })}>
                                {b.name}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}

function Simulator({ cfg, supplies, avg, rules }: { cfg: ArrangementConfig; supplies: Map<string, Supply>; avg: (id: string) => number; rules: PricingRules }) {
  const [band, setBand] = useState<BandId>("b1");
  const [qty, setQty] = useState<Record<string, string>>({});
  const items = cfg.items
    .filter((i) => i.bands.includes(band) && supplies.has(i.supplyId))
    .sort((a, b) => kindOrder(a.kind) - kindOrder(b.kind) || hue(a.color) - hue(b.color));
  const lines: SimLine[] = items.map((i) => ({ supplyId: i.supplyId, qty: parse(qty[i.supplyId] ?? "") ?? 0 }));
  const r = simulate(lines, band, cfg, supplies, avg, rules);
  const fitText = {
    ok: "Cae dentro del rango de la banda.",
    below: `Queda por debajo de la banda (${r.band ? bandRange(r.band, money) : ""}).`,
    above: `Se pasa de la banda (${r.band ? bandRange(r.band, money) : ""}).`,
    "no-range": "La banda aún no tiene rango.",
  }[r.fit];

  return (
    <section className="a-card" aria-labelledby="am-sim">
      <h2 className="a-h2" id="am-sim">Simulador</h2>
      <p className="a-cap">Arma una combinación como lo haría el cliente y mira costo, precio y margen. No se guarda: usa lo que está en pantalla, aunque no lo hayas guardado.</p>
      <div className="row g2" style={{ flexWrap: "wrap" }} role="group" aria-label="Banda">
        {cfg.bands.map((b) => (
          <button key={b.id} type="button" className={`a-chip ${band === b.id ? "on" : ""}`} aria-pressed={band === b.id} onClick={() => setBand(b.id)}>
            {b.name} <span className="n">{bandRange(b, money)}</span>
          </button>
        ))}
      </div>
      {!items.length ? (
        <p className="a-cap">Esta banda no tiene insumos. Actívalos arriba, en «Aparece en».</p>
      ) : (
        <div className="am-sim">
          <ul className="am-sim-list">
            {items.map((i) => {
              const s = supplies.get(i.supplyId)!;
              const id = `am-q-${s.id}`;
              return (
                <li key={s.id} className="row between g3">
                  <label htmlFor={id} className="row g2 grow" style={{ minWidth: 0 }}>
                    {i.color ? <span className="am-dot" style={{ background: i.color }} aria-hidden="true" /> : null}
                    <span>{s.name}{i.colorName ? <span className="a-cap"> · {i.colorName}</span> : null}<span className="a-cap"> · {KIND_LABEL[i.kind]}</span></span>
                  </label>
                  <input id={id} className="a-input am-qty" inputMode="decimal" placeholder="0" value={qty[s.id] ?? ""} onChange={(e) => setQty((q) => ({ ...q, [s.id]: e.target.value }))} aria-label={`Cantidad de ${s.name} (${s.unit})`} />
                </li>
              );
            })}
          </ul>
          <div className="stack g2 am-sim-sum" aria-live="polite">
            <div className="row between g2"><span>Costo</span><b className="money">{money(r.cost)}</b></div>
            <div className="row between g2 a-cap"><span>Suma de precios</span><span className="money">{money(r.subtotal)}</span></div>
            <div className="row between g2"><span>Precio para el cliente</span><b className="money">{money(r.price)}</b></div>
            <div className="row between g2"><span>Margen</span>{r.margin === null ? <span className="a-cap">—</span> : <MarginTag price={r.price} cost={r.cost} rules={rules} />}</div>
            {r.rows.length > 0 && <p className={`st ${r.fit === "ok" ? "publicado" : r.fit === "no-range" ? "cancelado" : "bajo"}`} style={{ whiteSpace: "normal", height: "auto", padding: "4px 10px" }}>{fitText}</p>}
            {r.missingCost.length > 0 && <p className="a-cap">Sin costo todavía (sin compras): {r.missingCost.join(", ")}. El margen no es real.</p>}
            {r.rows.length > 0 && <button className="a-btn sm ghost" type="button" style={{ alignSelf: "flex-start" }} onClick={() => setQty({})}>Limpiar</button>}
          </div>
        </div>
      )}
    </section>
  );
}
