"use client";

import Link from "next/link";
import { forwardRef, useId } from "react";

/** Ventana «Esto lo hace tu Asesor IA» con accesos a los packs (anual o mes a mes). Se abre con ref.current.showModal(). */
export const AiBuyDialog = forwardRef<HTMLDialogElement, { what: string }>(function AiBuyDialog({ what }, ref) {
  const id = useId();
  const close = () => (ref && "current" in ref ? ref.current?.close() : undefined);
  return (
    <dialog ref={ref} className="a-dialog" style={{ width: "min(520px, calc(100vw - 24px))" }} aria-labelledby={`${id}-h`}
      onClick={(e) => { if (e.target === e.currentTarget) close(); }}>
      <div className="stack g4">
        <h2 className="a-h2" id={`${id}-h`}>Esto lo hace tu Asesor IA</h2>
        <div className="stack g2">
          <p>{what}</p>
          <p className="a-cap">También escribe los textos de Google de tus productos, interpreta tus resultados y te arma un plan de 30 días. Funciona con créditos mensuales: anual con pago mensual (más barato) o mes a mes.</p>
        </div>
        <div className="row g2" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
          <button className="a-btn ghost" type="button" onClick={close}>Ahora no</button>
          <Link className="a-btn" href="/admin/seo/asesor?modo=monthly#ai-packs">Ver packs mes a mes</Link>
          <Link className="a-btn primary" href="/admin/seo/asesor?modo=annual#ai-packs">Ver packs anuales</Link>
        </div>
      </div>
    </dialog>
  );
});
