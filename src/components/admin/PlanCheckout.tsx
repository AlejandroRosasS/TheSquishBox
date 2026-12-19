"use client";

import { useEffect, useId, useState } from "react";
import { useAdmin } from "./AdminContext";
import { useDb } from "./DbContext";
import { payLinkAction } from "@/app/admin/plan-actions";
import { PLAN_LABEL, type PlanId } from "@/lib/plans";
import type { ReceiptData } from "@/lib/invoicing/rules";

/** Estado de cobro de la marca (función tenant_billing, migración 0032). */
export type Billing = {
  enabled: boolean;
  state: "none" | "active" | "grace" | "lapsed";
  paidUntil: string | null;
  graceUntil: string | null;
  card: { brand: string | null; last4: string | null } | null;
  email: string | null;
  ruc: string | null;
  businessName: string | null;
  receipt: Partial<ReceiptData> | null;
  charges: {
    id: number; kind: string; plan: string; amount: number; status: string; period_start: string; period_end: string; receipt_url: string | null; created_at: string;
    invoice: { status: string; type: string; series: string | null; number: number | null; issued_on: string | null } | null;
  }[];
};

export function useTenantBilling(): { billing: Billing | null; reload: () => void } {
  const { bundle } = useAdmin();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const slug = bundle.tenant.slug;
  const [billing, setBilling] = useState<Billing | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!client) return;
    client.rpc("tenant_billing", { tenant_slug: slug }).then(({ data, error }) => {
      if (error || !data) return setBilling(null);
      const d = data as Record<string, unknown>;
      setBilling({
        enabled: d.enabled === true,
        state: (d.state as Billing["state"]) ?? "none",
        paidUntil: (d.paid_until as string | null) ?? null,
        graceUntil: (d.grace_until as string | null) ?? null,
        card: (d.card as Billing["card"]) ?? null,
        email: (d.email as string | null) ?? null,
        ruc: (d.ruc as string | null) ?? null,
        businessName: (d.business_name as string | null) ?? null,
        receipt: (d.receipt as Partial<ReceiptData> | null) ?? null,
        charges: Array.isArray(d.charges) ? (d.charges as Billing["charges"]) : [],
      });
    });
  }, [client, slug, tick]);
  return { billing, reload: () => setTick((t) => t + 1) };
}

export const fmtDate = (ymd: string) => ymd.slice(0, 10).split("-").reverse().join("/");
export const cardText = (c: Billing["card"]) => (c ? [c.brand, c.last4 ? `•••• ${c.last4}` : ""].filter(Boolean).join(" ") || "Tarjeta guardada" : "");

/**
 * Pop-up de «Pagar» / «Cambiar tarjeta». El panel de la marca no cobra: el plan lo cobra Prep4Sales con su
 * cuenta de Culqi, y Culqi exige cobrar desde la URL afiliada. Así que este pop-up pide un enlace firmado
 * y lleva al dueño a la página de pago de Shopin (shopin.prep4sales.com/app/pagar), que vuelve aquí al terminar.
 * Ver src/lib/billing/payLink.ts. `billing` y `onDone` se mantienen por compatibilidad con quien lo abre.
 */
export function PlanCheckout({ plan, onClose }: { plan: PlanId | null; billing: Billing | null; onClose: () => void; onDone: (message: string) => void }) {
  const id = useId();
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const go = async () => {
    setErr(null);
    setBusy(true);
    const back = window.location.href.split("#")[0] + "#suscripcion";
    const r = await payLinkAction(plan, back).catch(() => ({ ok: false as const, message: "No se pudo abrir la página de pago. Intenta de nuevo." }));
    if (!r.ok) {
      setBusy(false);
      return setErr(r.message);
    }
    window.location.assign(r.url);
  };

  return (
    <div className="plan-pop" onKeyDown={(e) => { if (e.key === "Escape" && !busy) onClose(); }}>
      <div className="a-dialog stack g4" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} style={{ width: "min(480px, calc(100vw - 24px))" }}>
        <h2 className="a-h2" id={`${id}-h`}>{plan ? `Pasar al plan ${PLAN_LABEL[plan]}` : "Cambiar tarjeta"}</h2>
        <p>Tu plan lo cobra Shopin. Te llevamos a la página de pago segura de Shopin y, al terminar, vuelves aquí.</p>
        {err && <p className="a-err" role="alert">{err}</p>}
        <div className="row g2" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button className="a-btn" type="button" onClick={onClose} disabled={busy}>Cancelar</button>
          <button className="a-btn primary" type="button" onClick={() => void go()} disabled={busy} autoFocus>{busy ? "Abriendo…" : "Ir a pagar"}</button>
        </div>
      </div>
    </div>
  );
}
