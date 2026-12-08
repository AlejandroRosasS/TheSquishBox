"use client";
/* eslint-disable @next/next/no-img-element -- miniatura del admin, ya resuelta por AdminMedia */

import { useId, useState } from "react";
import type { Highlight } from "@/lib/types";
import { contrast } from "@/lib/color";
import { FIGURES, FIGURE_KEYS, DEFAULT_FIGURE, Figure } from "@/components/Figures";
import { useAdmin } from "./AdminContext";
import { ColorField } from "./ColorField";
import { SlotImage } from "./SlotImage";
import { PhotoPicker } from "./PhotoPicker";
import { SlotSizeHelp, SlotSizes } from "./ImageSize";
import { SLOTS, idealSize } from "@/lib/media";
import { useAdminMedia } from "./AdminMedia";
import { AIDown, AIPlus, AITrash, AIUp } from "./AdminIcons";

const HEX = /^#[0-9A-Fa-f]{6}$/;

/** Colores con los que hoy se pinta el círculo i (los de fábrica de la marca o la paleta). */
function useDefaults() {
  const { bundle } = useAdmin();
  const { tenant, storefront } = bundle;
  const pal = tenant.palettes[tenant.defaultPalette] ?? Object.values(tenant.palettes)[0];
  const color = (v: string) => tenant.brandColors[v] ?? v;
  return (i: number) => {
    const h = storefront.brand.highlights[i % 4];
    const bg = h ? color(h.bg) : pal.primary;
    const fg = h ? color(h.fg) : pal.onPrimary;
    return { bg: HEX.test(bg) ? bg.toUpperCase() : "#000000", fg: HEX.test(fg) ? fg.toUpperCase() : "#FFFFFF" };
  };
}

function Row({ item, i, n, onChange, onMove, onRemove, renderText }: {
  item: Highlight; i: number; n: number;
  onChange: (v: Highlight) => void; onMove: (d: number) => void; onRemove: () => void;
  renderText: (k: "label" | "href", value: string, set: (v: string) => void) => React.ReactNode;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [picking, setPicking] = useState(false);
  const { resolve } = useAdminMedia();
  const def = useDefaults()(i);
  const bg = item.bg && HEX.test(item.bg) ? item.bg : def.bg;
  const fg = item.fg && HEX.test(item.fg) ? item.fg : def.fg;
  const custom = !!(item.bg || item.fg);
  const low = contrast(fg, bg) < 3;
  const icon = item.icon && FIGURES[item.icon] ? item.icon : DEFAULT_FIGURE;
  // «Foto propia» se elige aunque todavía no haya foto; al volver a «Figura» se quita la foto.
  const [photoMode, setPhotoMode] = useState(!!item.image);
  const photo = photoMode || !!item.image;
  const setPhoto = (on: boolean) => {
    setPhotoMode(on);
    if (!on && item.image) {
      const next = { ...item };
      delete next.image;
      onChange(next);
    }
  };
  const reset = () => {
    const next = { ...item };
    delete next.bg;
    delete next.fg;
    onChange(next);
  };
  return (
    <div className="stack g3" data-path={`highlights.${i}`} style={{ borderTop: i ? "1px solid var(--a-border)" : 0, paddingTop: i ? 12 : 0 }}>
      <div className="row between g2">
        <div className="row g3">
          <span className="hl-prev" style={{ background: bg, color: fg }} aria-hidden="true">{item.image ? <img src={resolve(item.image) ?? item.image} alt="" /> : <Figure name={icon} />}</span>
          <p className="a-label" style={{ margin: 0 }}>Círculo {i + 1}</p>
        </div>
        <div className="mv">
          <button type="button" disabled={i === 0} aria-label={`Subir círculo ${i + 1}`} onClick={() => onMove(-1)}><AIUp size="sm" /></button>
          <button type="button" disabled={i === n - 1} aria-label={`Bajar círculo ${i + 1}`} onClick={() => onMove(1)}><AIDown size="sm" /></button>
          <button type="button" aria-label={`Quitar círculo ${i + 1}`} onClick={onRemove}><AITrash size="sm" /></button>
        </div>
      </div>
      {renderText("label", item.label, (v) => onChange({ ...item, label: v }))}
      {renderText("href", item.href, (v) => onChange({ ...item, href: v }))}
      <div className="a-seg" role="radiogroup" aria-label={`Qué lleva el círculo ${i + 1}`} style={{ alignSelf: "flex-start" }}>
        <button type="button" role="radio" aria-checked={!photo} className={!photo ? "on" : ""} onClick={() => setPhoto(false)}>Figura</button>
        <button type="button" role="radio" aria-checked={photo} className={photo ? "on" : ""} onClick={() => setPhoto(true)}>Foto propia</button>
      </div>
      {photo ? (
        item.image ? (
          <div style={{ maxWidth: 200 }}>
            <SlotImage slotKey="highlight" compact value={{ image: item.image }} onChange={(v) => onChange({ ...item, image: v.image })} />
          </div>
        ) : (
          <div className="stack g2">
            <button className="a-btn sm" type="button" style={{ alignSelf: "flex-start" }} onClick={() => setPicking(true)}>Elegir foto</button>
            <span className="row g2 wrap-row" style={{ alignItems: "center" }}><SlotSizes slot={SLOTS.highlight} /><SlotSizeHelp slot={SLOTS.highlight} /></span>
            <PhotoPicker open={picking} title={`Foto del círculo ${i + 1}`} hint={`Cuadrada, se recorta en círculo. Tamaño ideal: ${idealSize("1:1")}.`} onPick={(src) => { onChange({ ...item, image: src }); setPicking(false); }} onClose={() => setPicking(false)} />
          </div>
        )
      ) : (
        <>
        <div className="a-field">
          <span style={{ fontSize: 13, fontWeight: 600 }}>Figura</span>
          <details className="fig-lib" open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
            <summary>
              <span className="fig-cur" aria-hidden="true"><Figure name={icon} /></span>
              <span className="grow">{FIGURES[icon].name}</span>
              <span className="a-btn sm">{open ? "Cerrar" : "Cambiar figura"}</span>
            </summary>
            <div className="fig-pick" role="group" aria-label={`Figuras para el círculo ${i + 1}`}>
              {FIGURE_KEYS.map((k) => (
                <button key={k} type="button" className={k === icon ? "on" : ""} aria-pressed={k === icon} aria-label={FIGURES[k].name} title={FIGURES[k].name} onClick={() => { onChange({ ...item, icon: k }); setOpen(false); }}>
                  <Figure name={k} />
                </button>
              ))}
            </div>
          </details>
        </div>
        <div className="g3" style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))" }}>
          <ColorField id={`${id}-bg`} label="Color del círculo" value={bg} onChange={(hex) => onChange({ ...item, bg: hex })} bad={low} />
          <ColorField id={`${id}-fg`} label="Color de la figura" value={fg} onChange={(hex) => onChange({ ...item, fg: hex })} bad={low} />
        </div>
        </>
      )}
      {!photo && <div className="row g2 wrap-row">
        {low && <span className="a-err">La figura casi no se ve sobre ese color.</span>}
        {custom ? (
          <button className="a-btn ghost sm" type="button" onClick={reset}>Volver a los colores de la marca</button>
        ) : (
          <span className="a-cap">Hoy usa los colores de la marca.</span>
        )}
      </div>}
    </div>
  );
}

/** Admin › Textos › Destacados: los círculos de Inicio con su texto, link, figura y colores propios. */
export function HighlightsEditor({ items, onChange, renderText }: {
  items: Highlight[];
  onChange: (v: Highlight[]) => void;
  renderText: (i: number, k: "label" | "href", value: string, set: (v: string) => void) => React.ReactNode;
}) {
  const id = useId();
  const move = (i: number, d: number) => {
    const j = i + d;
    if (j < 0 || j >= items.length) return;
    const out = items.slice();
    [out[i], out[j]] = [out[j], out[i]];
    onChange(out);
  };
  return (
    <fieldset className="tx-group" aria-labelledby={id} data-path="highlights">
      <div className="tx-group-h">
        <span id={id} className="a-h3">Destacados (círculos tipo historias)</span>
        <span className="a-cap">{items.length}</span>
      </div>
      {items.map((item, i) => (
        <Row
          key={i}
          item={item}
          i={i}
          n={items.length}
          onChange={(v) => onChange(items.map((x, j) => (j === i ? v : x)))}
          onMove={(d) => move(i, d)}
          onRemove={() => onChange(items.filter((_, j) => j !== i))}
          renderText={(k, value, set) => renderText(i, k, value, set)}
        />
      ))}
      <button className="a-btn sm" type="button" style={{ alignSelf: "flex-start" }} onClick={() => onChange([...items, { label: "", href: "", icon: DEFAULT_FIGURE }])}>
        <AIPlus size="sm" /> Agregar
      </button>
    </fieldset>
  );
}
