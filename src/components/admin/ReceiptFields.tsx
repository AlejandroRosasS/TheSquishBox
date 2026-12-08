"use client";

import { useId } from "react";
import type { ReceiptData } from "@/lib/invoicing/rules";

/** Boleta o factura para los cobros del plan (pop-up de pago y Ajustes › Suscripción). */
export function ReceiptFields({ value, onChange }: { value: ReceiptData; onChange: (v: ReceiptData) => void }) {
  const id = useId();
  const set = (patch: Partial<ReceiptData>) => onChange({ ...value, ...patch });
  const factura = value.type === "factura";
  return (
    <fieldset className="stack g2" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="a-label">Comprobante</legend>
      <div className="row g3 wrap-row" role="radiogroup">
        <label className="row g2" style={{ minHeight: 44 }}>
          <input type="radio" name={`${id}-t`} checked={!factura} onChange={() => set({ type: "boleta", docType: value.doc && /^\d{8}$/.test(value.doc) ? "1" : "0" })} />
          <span>Boleta</span>
        </label>
        <label className="row g2" style={{ minHeight: 44 }}>
          <input type="radio" name={`${id}-t`} checked={factura} onChange={() => set({ type: "factura", docType: "6" })} />
          <span>Factura (con RUC)</span>
        </label>
      </div>
      <div className="row g2 wrap-row">
        <label className="stack g1" style={{ flex: "1 1 140px" }}>
          <span className="a-label">{factura ? "RUC" : "DNI (opcional)"}</span>
          <input
            className="a-input"
            inputMode={factura ? "numeric" : "text"}
            required={factura}
            value={value.doc}
            onChange={(e) => set({ doc: factura ? e.target.value.replace(/\D/g, "").slice(0, 11) : e.target.value.replace(/\s/g, "").toUpperCase().slice(0, 12) })}
          />
        </label>
        <label className="stack g1" style={{ flex: "2 1 200px" }}>
          <span className="a-label">{factura ? "Razón social" : "Nombre"}</span>
          <input className="a-input" required={factura} value={value.name} onChange={(e) => set({ name: e.target.value })} autoComplete={factura ? "organization" : "name"} />
        </label>
      </div>
      {factura && (
        <label className="stack g1">
          <span className="a-label">Dirección fiscal (opcional)</span>
          <input className="a-input" value={value.address} onChange={(e) => set({ address: e.target.value })} autoComplete="street-address" />
        </label>
      )}
      <p className="a-cap">El comprobante electrónico de SUNAT te llega al correo de los recibos después del cobro.</p>
    </fieldset>
  );
}

export const emptyReceipt = (r?: Partial<ReceiptData> | null, fallback?: { ruc?: string | null; name?: string | null }): ReceiptData => {
  if (r?.type) return { type: r.type === "factura" ? "factura" : "boleta", docType: r.docType ?? "", doc: r.doc ?? "", name: r.name ?? "", address: r.address ?? "" };
  if (fallback?.ruc && /^\d{11}$/.test(fallback.ruc)) return { type: "factura", docType: "6", doc: fallback.ruc, name: fallback.name ?? "", address: "" };
  return { type: "boleta", docType: "0", doc: "", name: fallback?.name ?? "", address: "" };
};
