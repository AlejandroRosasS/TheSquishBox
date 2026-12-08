"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { settleAttempt, voidChargeAttempt } from "@/app/shopin/comprobantes/actions";

/** Shopin › Cobros: resolver un intento de cobro que Culqi no confirmó. */
export function OpenAttempt({ attempt }: { attempt: number }) {
  const [mode, setMode] = useState<"none" | "paid" | "void">("none");
  const [chr, setChr] = useState("");
  const [note, setNote] = useState("");
  const [checked, setChecked] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      if (!r.ok) return setMsg(r.message);
      setMode("none");
      router.refresh();
    });
  return (
    <div className="stack g2" style={{ minWidth: 240 }}>
      <div className="row g2 wrap-row">
        <button type="button" className="a-btn sm" onClick={() => setMode(mode === "paid" ? "none" : "paid")}>Sí se cobró…</button>
        <button type="button" className="a-btn sm" onClick={() => setMode(mode === "void" ? "none" : "void")}>No se cobró…</button>
      </div>
      {mode === "paid" && (
        <form className="row g2 wrap-row" onSubmit={(e) => { e.preventDefault(); run(() => settleAttempt(chr)); }}>
          <label className="stack g1">
            <span className="a-label">ID del cobro en Culqi</span>
            <input className="a-input" value={chr} onChange={(e) => setChr(e.target.value.trim())} placeholder="chr_live_…" required />
          </label>
          <button type="submit" className="a-btn sm primary" disabled={pending}>Confirmar con Culqi</button>
        </form>
      )}
      {mode === "void" && (
        <form className="stack g2" onSubmit={(e) => { e.preventDefault(); run(() => voidChargeAttempt(attempt, note, checked)); }}>
          <label className="row g2">
            <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
            <span>Revisé en CulqiPanel: no hay un cargo con este intento.</span>
          </label>
          <input className="a-input" aria-label="Qué revisaste" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: revisé CulqiPanel › Ventas del día" required />
          <div><button type="submit" className="a-btn sm" disabled={pending || !checked}>Liberar para volver a cobrar</button></div>
        </form>
      )}
      {msg && <p className="shp-err" role="alert">{msg}</p>}
    </div>
  );
}
