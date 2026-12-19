"use client";

import { useState } from "react";

/**
 * Cantidad con − / + y caja para escribir el número (estándar del admin).
 * Mientras se escribe solo acepta dígitos; al salir de la caja (o con Enter)
 * ajusta el valor al rango [min, max]. Si la caja queda vacía vuelve al mínimo.
 */
export function NumberStepper({
  value,
  onChange,
  min = 0,
  max = 99999,
  label,
  decLabel,
  incLabel,
  className = "stepq",
  labelledBy,
}: {
  value: number;
  onChange: (n: number) => void;
  min?: number;
  max?: number;
  /** Nombre accesible de la caja (si no hay labelledBy). */
  label?: string;
  decLabel?: string;
  incLabel?: string;
  className?: string;
  labelledBy?: string;
}) {
  // Lo que se está escribiendo; null = muestra el valor guardado.
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? String(value);
  const setText = (t: string) => setDraft(t);

  const clamp = (n: number) => Math.min(max, Math.max(min, n));

  function type(raw: string) {
    const digits = raw.replace(/\D/g, "").slice(0, String(max).length);
    setText(digits);
    if (digits === "") return;
    const n = clamp(parseInt(digits, 10));
    if (n !== value) onChange(n);
  }

  function commit() {
    const n = text === "" ? min : clamp(parseInt(text, 10));
    if (n !== value) onChange(n);
    setDraft(null);
  }

  return (
    <div className={className} role="group" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label}>
      <button type="button" onClick={() => onChange(clamp(value - 1))} disabled={value <= min} aria-label={decLabel ?? "Restar"}>−</button>
      <input
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete="off"
        value={text}
        aria-label={label ?? "Cantidad"}
        onFocus={(e) => { setDraft(String(value)); e.currentTarget.select(); }}
        onChange={(e) => type(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
          else if (e.key === "ArrowUp") { e.preventDefault(); const n = clamp(value + 1); onChange(n); setText(String(n)); }
          else if (e.key === "ArrowDown") { e.preventDefault(); const n = clamp(value - 1); onChange(n); setText(String(n)); }
        }}
      />
      <button type="button" onClick={() => onChange(clamp(value + 1))} disabled={value >= max} aria-label={incLabel ?? "Sumar"}>+</button>
    </div>
  );
}
