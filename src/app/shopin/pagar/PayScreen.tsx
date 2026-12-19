"use client";

import { useEffect, useState } from "react";
import { PlanPayForm, type PayDefaults } from "@/components/billing/PlanPayForm";
import type { PlanId } from "@/lib/plans";
import { payCardAction, payPlanAction, payQuoteAction } from "./actions";

/**
 * Formulario de pago con las acciones atadas al enlace firmado. Se abre en una pestaña nueva desde el panel
 * de la marca, que sigue abierto: al pagar, esta pestaña se cierra sola. Si el navegador no deja cerrarla
 * (por ejemplo, si se abrió pegando el enlace), queda el botón para volver al panel.
 */
export function PayScreen({ token, plan, back, defaults }: { token: string; plan: PlanId | null; back: string; defaults: PayDefaults }) {
  const [done, setDone] = useState<string | null>(null);
  const leave = () => {
    window.close();
    // Si sigue abierta un instante después, no la abrió el panel: se vuelve a él en esta misma pestaña.
    window.setTimeout(() => { if (!window.closed) window.location.assign(back); }, 300);
  };

  useEffect(() => {
    if (!done) return;
    const t = window.setTimeout(() => window.close(), 2500);
    return () => window.clearTimeout(t);
  }, [done]);

  if (done)
    return (
      <div className="stack g4" role="status">
        <p>{done}</p>
        <p className="a-cap">Esta pestaña se cierra sola y vuelves a tu panel.</p>
        <button type="button" className="a-btn primary" onClick={leave} autoFocus>Volver a mi panel</button>
      </div>
    );

  return (
    <PlanPayForm
      plan={plan}
      defaults={defaults}
      cancelLabel="Volver sin pagar"
      onCancel={leave}
      onDone={setDone}
      actions={{
        quote: (p) => payQuoteAction(token, p),
        changePlan: (p, i) => payPlanAction(token, p, i),
        changeCard: (i) => payCardAction(token, i),
      }}
    />
  );
}
