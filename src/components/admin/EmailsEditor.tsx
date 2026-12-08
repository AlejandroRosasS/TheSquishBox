"use client";

import { useId } from "react";
import type { Storefront } from "@/lib/types";
import { contrast } from "@/lib/color";
import { useStoredDoc } from "@/lib/admin/useStoredDoc";
import type { AppearanceDoc } from "@/lib/brand";
import { lookFrom } from "@/lib/mail/layout";
import { useAdmin } from "./AdminContext";
import { ColorField } from "./ColorField";

type Emails = Storefront["emails"];

/** Textos › Correos: colores de la franja y del botón, firma y nota del pie de los correos de la marca. */
export function EmailsEditor({ value, onChange }: { value: Emails; onChange: (v: Emails) => void }) {
  const { bundle } = useAdmin();
  const [appearance] = useStoredDoc<AppearanceDoc>("appearance");
  const ap = appearance.draft ?? appearance.published;
  // Colores que usa el correo cuando no tiene propios: la franja del logo y el «Principal» de la paleta.
  const auto = lookFrom(bundle.tenant, { emails: { ...value, headerBg: "", headerText: "", buttonBg: "", buttonText: "" } }, ap?.tokens, undefined);
  const set = (patch: Partial<Emails>) => onChange({ ...value, ...patch });
  const sigId = useId();
  const noteId = useId();
  const head = { bg: value.headerBg || auto.headerBg, text: value.headerText || auto.headerText };
  const btn = { bg: value.buttonBg || auto.buttonBg, text: value.buttonText || auto.buttonText };
  const headBad = !!value.headerBg && contrast(head.text, head.bg) < 4.5;
  const btnBad = !!value.buttonBg && contrast(btn.text, btn.bg) < 4.5;

  const seg = (label: string, own: boolean, onAuto: () => void, onOwn: () => void, autoLabel: string) => (
    <div className="a-seg" role="radiogroup" aria-label={label} style={{ alignSelf: "flex-start" }}>
      <button type="button" role="radio" aria-checked={!own} className={!own ? "on" : ""} onClick={onAuto}>{autoLabel}</button>
      <button type="button" role="radio" aria-checked={own} className={own ? "on" : ""} onClick={onOwn}>Colores propios</button>
    </div>
  );

  return (
    <div className="stack g4">
      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }} data-path="emails.headerBg">
        <legend className="a-label" style={{ marginBottom: 8 }}>Franja del logo en el correo</legend>
        {seg("Colores de la franja del correo", !!value.headerBg, () => set({ headerBg: "", headerText: "" }), () => set({ headerBg: head.bg, headerText: head.text }), "Igual a la tienda")}
        {value.headerBg ? (
          <>
            <ColorField id="em-head" label="Fondo de la franja" hint="detrás del logo" value={head.bg} onChange={(hex) => set({ headerBg: hex })} bad={headBad} />
            <ColorField id="em-head-text" label="Nombre de la marca" hint="al lado del logo" value={head.text} onChange={(hex) => set({ headerText: hex })} bad={headBad} />
            {headBad && <p className="a-err">El nombre no se lee bien sobre este fondo: cambia uno de los colores.</p>}
          </>
        ) : (
          <p className="a-cap">Usa los colores de la franja del logo de tu tienda (Apariencia o Anuncio y menú).</p>
        )}
      </fieldset>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }} data-path="emails.buttonBg">
        <legend className="a-label" style={{ marginBottom: 8 }}>Botón</legend>
        {seg("Colores del botón del correo", !!value.buttonBg, () => set({ buttonBg: "", buttonText: "" }), () => set({ buttonBg: btn.bg, buttonText: btn.text }), "Igual a la tienda")}
        {value.buttonBg ? (
          <>
            <ColorField id="em-btn" label="Fondo del botón" value={btn.bg} onChange={(hex) => set({ buttonBg: hex })} bad={btnBad} />
            <ColorField id="em-btn-text" label="Letras del botón" value={btn.text} onChange={(hex) => set({ buttonText: hex })} bad={btnBad} />
            {btnBad && <p className="a-err">Las letras del botón no se leen bien: cambia uno de los colores.</p>}
          </>
        ) : (
          <p className="a-cap">Usa los colores «Principal» y «Texto sobre principal» de tu paleta, como los botones de la tienda.</p>
        )}
      </fieldset>

      <div className="a-field" data-path="emails.signature">
        <label htmlFor={sigId}>Firma</label>
        <textarea id={sigId} className="a-input" rows={2} value={value.signature} aria-describedby={`${sigId}-h`} onChange={(e) => set({ signature: e.target.value })} />
        <p className="a-cap" id={`${sigId}-h`}>Va debajo del botón. {"{marca}"} se cambia por el nombre de tu marca. Vacía = sin firma.</p>
      </div>

      <div className="a-field" data-path="emails.note">
        <label htmlFor={noteId}>Nota al pie</label>
        <textarea id={noteId} className="a-input" rows={2} value={value.note} placeholder="Ej.: Síguenos en Instagram @tumarca" aria-describedby={`${noteId}-h`} onChange={(e) => set({ note: e.target.value })} />
        <p className="a-cap" id={`${noteId}-h`}>Una línea chica al final del correo, debajo del motivo del correo. Opcional.</p>
      </div>
    </div>
  );
}
