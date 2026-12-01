"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setGaProperty } from "@/app/shopin/actions";

/** Campo del ID de propiedad de GA4 en la Ficha de una marca. */
export function GaPropertyForm({ slug, current, canEdit }: { slug: string; current: string | null; canEdit: boolean }) {
  const [value, setValue] = useState(current ?? "");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const changed = value.trim() !== (current ?? "");

  return (
    <form
      className="shp-ga-form"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const r = await setGaProperty(slug, value);
          if (r.ok) {
            setMsg({ ok: true, text: value.trim() ? "Guardado. Leyendo el tráfico…" : "Quitado." });
            router.refresh();
          } else setMsg({ ok: false, text: r.message });
        });
      }}
    >
      <div className="a-field">
        <label htmlFor="ga-prop">ID de propiedad de GA4</label>
        <input
          id="ga-prop"
          className="a-input"
          inputMode="numeric"
          autoComplete="off"
          placeholder="Ej.: 412345678"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={!canEdit || pending}
          aria-describedby="ga-prop-help"
        />
        <span id="ga-prop-help" className="a-cap">
          Es un número, no el G-…. En Google Analytics: Administrar › Detalles de la propiedad.
        </span>
      </div>
      {canEdit && (
        <button type="submit" className={`a-btn${changed ? " primary" : ""}`} disabled={(!changed && !current) || pending}>
          {pending ? "Guardando…" : changed ? "Guardar" : "Volver a leer"}
        </button>
      )}
      {msg && (
        <p className={msg.ok ? "a-cap" : "shp-err"} role="status">
          {msg.text}
        </p>
      )}
    </form>
  );
}
