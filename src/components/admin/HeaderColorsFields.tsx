"use client";

import type { Brand } from "@/lib/brand";
import { contrast } from "@/lib/color";
import { ColorField } from "./ColorField";

/** Colores de la franja del logo (cabecera de la tienda). Se editan en Apariencia y en Textos › Anuncio y menú. */
export type HeaderColors = Pick<Brand, "headerBg" | "headerText" | "headerIcons">;

export const pickHeader = (b?: Partial<Brand> | null): HeaderColors => ({
  ...(b?.headerBg ? { headerBg: b.headerBg } : {}),
  ...(b?.headerText ? { headerText: b.headerText } : {}),
  ...(b?.headerIcons ? { headerIcons: b.headerIcons } : {}),
});

/** Aplica los colores de la franja a una marca (sin colores propios = los quita). */
export function withHeader<T extends Partial<Brand>>(brand: T, h: HeaderColors): T {
  const next = { ...brand };
  delete next.headerBg;
  delete next.headerText;
  delete next.headerIcons;
  return { ...next, ...pickHeader(h) };
}

/** Menú: 4.5:1 (texto). Íconos: 3:1 (elemento gráfico, WCAG 1.4.11). */
export function headerContrast(h: HeaderColors, pageText: string) {
  if (!h.headerBg) return { text: null, icons: null, textBad: false, iconsBad: false };
  const text = contrast(h.headerText || pageText, h.headerBg);
  const icons = contrast(h.headerIcons || h.headerText || pageText, h.headerBg);
  return { text, icons, textBad: text < 4.5, iconsBad: icons < 3 };
}

export function HeaderColorsFields({ value, onChange, pageBg, pageText, textBad, iconsBad, idPrefix = "br" }: {
  value: HeaderColors;
  onChange: (h: HeaderColors) => void;
  pageBg: string;
  pageText: string;
  textBad?: boolean;
  iconsBad?: boolean;
  idPrefix?: string;
}) {
  return (
    <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="a-label" style={{ marginBottom: 8 }}>Franja del logo</legend>
      <div className="a-seg" role="radiogroup" aria-label="Fondo de la franja del logo" style={{ alignSelf: "flex-start" }}>
        <button type="button" role="radio" aria-checked={!value.headerBg} className={!value.headerBg ? "on" : ""} onClick={() => onChange({})}>Igual a la paleta</button>
        <button type="button" role="radio" aria-checked={!!value.headerBg} className={value.headerBg ? "on" : ""} onClick={() => onChange({ headerBg: value.headerBg || pageBg, headerText: value.headerText || pageText, headerIcons: value.headerIcons || value.headerText || pageText })}>Colores propios</button>
      </div>
      {value.headerBg ? (
        <>
          <ColorField id={`${idPrefix}-header`} label="Fondo de la franja" hint="detrás del logo y el menú" value={value.headerBg} onChange={(hex) => onChange({ ...value, headerBg: hex })} bad={textBad} />
          <ColorField id={`${idPrefix}-header-text`} label="Letras del menú" hint="links de la franja" value={value.headerText || pageText} onChange={(hex) => onChange({ ...value, headerText: hex })} bad={textBad} />
          <ColorField id={`${idPrefix}-header-icons`} label="Íconos" hint="menú del celular, buscar y carrito" value={value.headerIcons || value.headerText || pageText} onChange={(hex) => onChange({ ...value, headerIcons: hex })} bad={iconsBad} />
        </>
      ) : (
        <p className="a-cap">Hoy usa los colores «Fondo» y «Texto» de la paleta. Elige «Colores propios» para que combine con tu logo.</p>
      )}
      {(textBad || iconsBad) && <p className="a-err">{textBad ? "Las letras" : "Los íconos"} no se ven bien sobre este fondo: cambia uno de los colores.</p>}
    </fieldset>
  );
}
