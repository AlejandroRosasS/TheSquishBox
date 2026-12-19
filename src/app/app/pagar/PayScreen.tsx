"use client";

import { useState } from "react";
import { PlanPayForm, type PayDefaults } from "@/components/billing/PlanPayForm";
import type { PlanId } from "@/lib/plans";
import { payCardAction, payPlanAction, payQuoteAction } from "./actions";

/** Formulario de pago con las acciones atadas al enlace firmado; al terminar, vuelve al panel de la marca. */
export function PayScreen({ token, plan, back, defaults }: { token: string; plan: PlanId | null; back: string; defaults: PayDefaults }) {
  const [done, setDone] = useState<string | null>(null);
  const goBack = () => window.location.assign(back);

  if (done)
    return (
      <div className="stack g4" role="status">
        <p>{done}</p>
        <button type="button" className="a-btn primary" onClick={goBack} autoFocus>Volver a mi panel</button>
      </div>
    );

  return (
    <PlanPayForm
      plan={plan}
      defaults={defaults}
      cancelLabel="Volver sin pagar"
      onCancel={goBack}
      onDone={setDone}
      actions={{
        quote: (p) => payQuoteAction(token, p),
        changePlan: (p, i) => payPlanAction(token, p, i),
        changeCard: (i) => payCardAction(token, i),
      }}
    />
  );
}
