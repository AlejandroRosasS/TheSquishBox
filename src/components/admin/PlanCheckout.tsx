"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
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
 * cuenta de Culqi, y Culqi exige cobrar desde la URL afiliada. Así que este pop-up pide un enlace firmado y
 * abre la página de pago (www.prep4sales.com/shopin/pagar) en una pestaña nueva: el panel queda abierto.
 * Al pagar, esa pestaña se cierra sola y aquí se recarga la suscripción. Ver src/lib/billing/payLink.ts.
 */
export function PlanCheckout({ plan, onClose, onDone }: { plan: PlanId | null; billing: Billing | null; onClose: () => void; onDone: (message: string) => void }) {
  const id = useId();
  const [err, setErr] = useState<string | null>(null);
  const [step, setStep] = useState<"ask" | "opening" | "paying">("ask");
  const tab = useRef<Window | null>(null);
  const finished = useRef(false);

  const finish = useCallback(() => {
    if (finished.current) return;
    finished.current = true;
    onDone("Listo. Si completaste el pago, tu suscripción ya está al día.");
  }, [onDone]);

  // Cuando la pestaña de pago se cierra (sola al pagar, o la cierra el dueño), se recarga la suscripción.
  useEffect(() => {
    if (step !== "paying") return;
    const t = window.setInterval(() => { if (tab.current?.closed) finish(); }, 800);
    return () => window.clearInterval(t);
  }, [step, finish]);

  const go = async () => {
    setErr(null);
    setStep("opening");
    // Se abre en el mismo clic (si no, el navegador la bloquea) y después se le pone la dirección firmada.
    const w = window.open("", "_blank");
    const back = window.location.href.split("#")[0] + "#suscripcion";
    const r = await payLinkAction(plan, back).catch(() => ({ ok: false as const, message: "No se pudo abrir la página de pago. Intenta de nuevo." }));
    if (!r.ok) {
      w?.close();
      setStep("ask");
      return setErr(r.message);
    }
    if (!w) {
      setStep("ask");
      return setErr("Tu navegador bloqueó la pestaña de pago. Permite las ventanas emergentes para este sitio y vuelve a intentarlo.");
    }
    w.opener = null;
    w.location.href = r.url;
    tab.current = w;
    setStep("paying");
  };

  return (
    <div className="plan-pop" onKeyDown={(e) => { if (e.key === "Escape" && step !== "opening") onClose(); }}>
      <div className="a-dialog stack g4" role="dialog" aria-modal="true" aria-labelledby={`${id}-h`} style={{ width: "min(480px, calc(100vw - 24px))" }}>
        <h2 className="a-h2" id={`${id}-h`}>{plan ? `Pasar al plan ${PLAN_LABEL[plan]}` : "Cambiar tarjeta"}</h2>
        {step === "paying" ? (
          <p role="status">Abrimos la página de pago de Shopin en otra pestaña. Cuando termines, esa pestaña se cierra sola y aquí verás tu suscripción al día.</p>
        ) : (
          <p>Tu plan lo cobra Shopin. Abrimos su página de pago segura en una pestaña nueva; tu panel se queda abierto aquí.</p>
        )}
        {err && <p className="a-err" role="alert">{err}</p>}
        <div className="row g2" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
          {step === "paying" ? (
            <>
              <button className="a-btn" type="button" onClick={() => tab.current?.focus()}>Ir a la pestaña de pago</button>
              <button className="a-btn primary" type="button" onClick={finish}>Ya terminé</button>
            </>
          ) : (
            <>
              <button className="a-btn" type="button" onClick={onClose} disabled={step === "opening"}>Cancelar</button>
              <button className="a-btn primary" type="button" onClick={() => void go()} disabled={step === "opening"} autoFocus>{step === "opening" ? "Abriendo…" : "Ir a pagar"}</button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
