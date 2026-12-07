"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { addCost, deleteCost, setUsdRate } from "@/app/shopin/actions";
import type { Cost, CostSplit } from "@/lib/shopin/costs";

const SPLITS: { value: CostSplit; label: string }[] = [
  { value: "shared", label: "Fijo del mes, repartido entre marcas" },
  { value: "per_brand", label: "Por cada marca al mes" },
  { value: "per_whatsapp", label: "Por cada WhatsApp enviado" },
  { value: "per_email", label: "Por cada correo enviado" },
  { value: "per_video_gb", label: "Por cada GB de video servido" },
];

/** Alta y baja de costos de la plataforma + tipo de cambio. Solo dueños. */
export function CostsEditor({ costs, usdPen, canEdit }: { costs: Cost[]; usdPen: number | null; canEdit: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [err, setErr] = useState<string | null>(null);
  const [form, setForm] = useState({ label: "", amount: "", currency: "USD", split: "shared" });
  const [rate, setRate] = useState(usdPen ? String(usdPen) : "");

  const run = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, after?: () => void) => {
    setErr(null);
    start(async () => {
      const r = await fn();
      if (!r.ok) setErr(r.message);
      else {
        after?.();
        router.refresh();
      }
    });
  };

  return (
    <div className="stack g3">
      <ul className="shp-list">
        {costs.map((c) => (
          <li key={c.id}>
            <span className="stack">
              <strong>{c.label}</strong>
              <span className="a-cap">
                {c.currency === "USD" ? "US$" : "S/"} {c.amount.toLocaleString("es-PE", { maximumFractionDigits: 4 })} · {SPLITS.find((s) => s.value === c.split)?.label}
              </span>
            </span>
            {canEdit && (
              <button type="button" className="a-btn sm danger" disabled={pending} onClick={() => run(() => deleteCost(c.id))}>
                Quitar
              </button>
            )}
          </li>
        ))}
        {costs.length === 0 && <li className="muted">Todavía no hay costos cargados.</li>}
      </ul>

      {canEdit && (
        <form
          className="shp-cost-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => addCost(form), () => setForm({ ...form, label: "", amount: "" }));
          }}
        >
          <div className="a-field">
            <label htmlFor="c-label">Qué es</label>
            <input id="c-label" className="a-input" placeholder="Ej.: Vercel Pro" value={form.label} onChange={(e) => setForm({ ...form, label: e.target.value })} />
          </div>
          <div className="a-field">
            <label htmlFor="c-amount">Monto</label>
            <input id="c-amount" className="a-input" inputMode="decimal" placeholder="20" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} />
          </div>
          <div className="a-field">
            <label htmlFor="c-cur">Moneda</label>
            <select id="c-cur" className="a-select" value={form.currency} onChange={(e) => setForm({ ...form, currency: e.target.value })}>
              <option value="USD">Dólares (US$)</option>
              <option value="PEN">Soles (S/)</option>
            </select>
          </div>
          <div className="a-field">
            <label htmlFor="c-split">Cómo se reparte</label>
            <select id="c-split" className="a-select" value={form.split} onChange={(e) => setForm({ ...form, split: e.target.value })}>
              {SPLITS.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="a-btn primary" disabled={pending || !form.label.trim() || !form.amount.trim()}>
            Agregar
          </button>
        </form>
      )}

      {canEdit && (
        <form
          className="shp-cost-form"
          onSubmit={(e) => {
            e.preventDefault();
            run(() => setUsdRate(rate));
          }}
        >
          <div className="a-field">
            <label htmlFor="c-rate">Tipo de cambio (S/ por US$)</label>
            <input id="c-rate" className="a-input" inputMode="decimal" placeholder="Ej.: 3.75" value={rate} onChange={(e) => setRate(e.target.value)} />
          </div>
          <button type="submit" className="a-btn" disabled={pending || !rate.trim() || rate === String(usdPen ?? "")}>
            Guardar tipo de cambio
          </button>
        </form>
      )}
      {err && (
        <p className="shp-err" role="alert">
          {err}
        </p>
      )}
    </div>
  );
}
