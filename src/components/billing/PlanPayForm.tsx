"use client";

import { useEffect, useId, useState } from "react";
import { authenticate3DS, openCulqiCheckout, preloadCulqi } from "@/lib/culqi/client";
import { PLAN_LABEL, soles, type PlanId } from "@/lib/plans";
import type { ChangeResult, QuoteView } from "@/lib/billing/server";
import type { ReceiptData } from "@/lib/invoicing/rules";
import type { PayInput } from "@/app/admin/plan-actions";
import { ReceiptFields, emptyReceipt } from "@/components/admin/ReceiptFields";

export const fmtDate = (ymd: string) => ymd.slice(0, 10).split("-").reverse().join("/");

/** Lo que ya se sabe de la marca para no volver a pedirlo (correo, comprobante, teléfono y dirección del titular). */
export type PayDefaults = {
  email: string;
  receipt: Partial<ReceiptData> | null;
  ruc: string | null;
  businessName: string | null;
  phone: string;
  address: string;
};

export type PayActions = {
  quote: (plan: PlanId) => Promise<{ ok: true; quote: QuoteView; publicKey: string } | { ok: false; message: string }>;
  changePlan: (plan: PlanId, i: PayInput) => Promise<ChangeResult>;
  changeCard: (i: PayInput) => Promise<ChangeResult>;
};

/**
 * Formulario para pasar a un plan (o solo cambiar la tarjeta, con plan = null): muestra cuánto se cobra hoy,
 * pide la tarjeta con Culqi Checkout (cuenta de la plataforma) y resuelve 3DS si el banco lo pide.
 * Solo se usa en la página de pago de Shopin (/shopin/pagar): ver src/lib/billing/payLink.ts.
 */
export function PlanPayForm({ plan, defaults, actions, onCancel, onDone, cancelLabel = "Cancelar" }: { plan: PlanId | null; defaults: PayDefaults; actions: PayActions; onCancel: () => void; onDone: (message: string) => void; cancelLabel?: string }) {
  const id = useId();
  const [quote, setQuote] = useState<QuoteView | null>(null);
  const [publicKey, setPublicKey] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newCard, setNewCard] = useState(true);
  const [email, setEmail] = useState(defaults.email);
  const [receipt, setReceipt] = useState<ReceiptData>(() => emptyReceipt(defaults.receipt, { ruc: defaults.ruc, name: defaults.businessName }));
  // Culqi registra al titular de la tarjeta como persona: nombre y apellido por separado (solo letras).
  const [holderFirst, setHolderFirst] = useState("");
  const [holderLast, setHolderLast] = useState("");

  useEffect(() => {
    preloadCulqi();
    // Para cambiar solo la tarjeta se pide la llave con el plan Pro (no cobra nada).
    void actions.quote(plan ?? "pro").then((r) => {
      if (!r.ok) return setErr(r.message);
      setPublicKey(r.publicKey);
      if (plan) {
        setQuote(r.quote);
        setNewCard(!r.quote.hasCard);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan]);

  const finish = (r: ChangeResult) => {
    if (r.ok) return onDone(r.message);
    if ("review" in r) return setErr("Tu banco no pudo verificar la tarjeta. Prueba con otra.");
    if (r.needCard) setNewCard(true);
    setErr(r.message);
  };

  const run = async (call: (i: PayInput) => Promise<ChangeResult>) => {
    setErr(null);
    setBusy(true);
    try {
      const charging = plan !== null && (quote?.amount ?? 0) > 0;
      if (charging && receipt.type === "factura" && (receipt.doc.length !== 11 || receipt.name.trim().length < 3)) throw new Error("Para factura escribe el RUC (11 dígitos) y la razón social.");
      let input: PayInput = charging || !plan ? { receipt } : {};
      if (newCard) {
        if (!/@/.test(email)) throw new Error("Escribe el correo donde te llegan los recibos.");
        if (holderFirst.trim().length < 2 || holderLast.trim().length < 2) throw new Error("Escribe el nombre y el apellido del titular de la tarjeta.");
        const amount = Math.max(300, Math.round((quote?.amount || quote?.price || 3) * 100));
        const token = await openCulqiCheckout({ publicKey, title: plan ? `Plan ${PLAN_LABEL[plan]}` : "Tarjeta para tu plan", amountCents: amount, email, firstName: holderFirst.trim(), lastName: holderLast.trim() });
        input = { ...input, token, payer: { email, firstName: holderFirst.trim(), lastName: holderLast.trim(), phone: defaults.phone, address: defaults.address } };
        let r = await call(input);
        if (!r.ok && "review" in r) {
          const auth3DS = await authenticate3DS({ publicKey, tokenId: token, amountCents: amount, email });
          r = await call({ ...input, auth3DS });
        }
        return finish(r);
      }
      return finish(await call(input));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "No se pudo completar el pago.");
    } finally {
      setBusy(false);
    }
  };

  const submit = () => run((i) => (plan ? actions.changePlan(plan, i) : actions.changeCard(i)));
  const charge = quote?.amount ?? 0;
  const label = !plan ? "Guardar tarjeta" : quote?.kind === "downgrade" || plan === "free" ? "Confirmar cambio" : charge > 0 ? `Pagar ${soles(charge)}` : "Confirmar";

  return (
    <form className="stack g4" onSubmit={(e) => { e.preventDefault(); void submit(); }} aria-labelledby={`${id}-h`}>
      <h2 className="a-h2" id={`${id}-h`}>{plan ? `Pasar al plan ${PLAN_LABEL[plan]}` : "Cambiar tarjeta"}</h2>
      {plan && quote && (
        <div className="stack g2">
          {quote.kind === "start" && plan !== "free" && <p>Hoy pagas <b>{soles(quote.amount)}</b> (IGV incluido) y tu plan queda activo al toque. Se renueva solo el {fmtDate(quote.periodEnd)} por {soles(quote.price)} al mes.</p>}
          {quote.kind === "upgrade" && (quote.amount > 0
            ? <p>Hoy pagas <b>{soles(quote.amount)}</b>: la diferencia por los días que quedan de tu periodo (hasta el {fmtDate(quote.periodEnd)}). Desde ahí, {soles(quote.price)} al mes.</p>
            : <p>Quedan pocos días de tu periodo: hoy no se cobra nada. Desde el {fmtDate(quote.periodEnd)}, {soles(quote.price)} al mes.</p>)}
          {(quote.kind === "downgrade" || plan === "free") && <p>No se cobra nada hoy. Tu plan actual sigue hasta el final del periodo pagado y después pasas al plan {PLAN_LABEL[plan]}{quote.price > 0 ? ` (${soles(quote.price)} al mes)` : ""}.</p>}
          {quote.overage && <p className="a-cap">{quote.overage}</p>}
          <p className="a-cap">Puedes cambiar de plan cuando quieras. Si un cobro falla, tienes unos días para arreglarlo; tu tienda nunca se apaga.</p>
        </div>
      )}
      {plan && !quote && !err && <p className="a-sub">Calculando…</p>}

      {(!plan || (quote && quote.amount > 0) || (quote && quote.kind === "start" && plan !== "free")) && (
        <div className="stack g3">
          {plan && quote?.hasCard && (
            <label className="row g2">
              <input type="checkbox" checked={!newCard} onChange={(e) => setNewCard(!e.target.checked)} />
              <span>Usar mi tarjeta {quote.card}</span>
            </label>
          )}
          {newCard && (
            <>
              <label className="stack g1">
                <span className="a-label">Correo para los recibos</span>
                <input className="a-input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="email" />
              </label>
              <div className="row g2 wrap-row">
                <label className="stack g1" style={{ flex: "1 1 160px" }}>
                  <span className="a-label">Nombre del titular</span>
                  <input className="a-input" required value={holderFirst} onChange={(e) => setHolderFirst(e.target.value)} autoComplete="cc-given-name" />
                </label>
                <label className="stack g1" style={{ flex: "1 1 160px" }}>
                  <span className="a-label">Apellido del titular</span>
                  <input className="a-input" required value={holderLast} onChange={(e) => setHolderLast(e.target.value)} autoComplete="cc-family-name" />
                </label>
              </div>
              <p className="a-cap">Escribes tu tarjeta en la ventana segura de Culqi: nosotros nunca vemos el número. Culqi la valida con un cargo que se devuelve al instante.</p>
            </>
          )}
          {(!plan || (quote && quote.amount > 0)) && <ReceiptFields value={receipt} onChange={setReceipt} />}
        </div>
      )}

      {err && <p className="a-err" role="alert">{err}</p>}
      <div className="row g2" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
        <button className="a-btn" type="button" onClick={onCancel} disabled={busy}>{cancelLabel}</button>
        <button className="a-btn primary" type="submit" disabled={busy || !publicKey || (plan !== null && !quote)}>{busy ? "Procesando…" : label}</button>
      </div>
    </form>
  );
}
