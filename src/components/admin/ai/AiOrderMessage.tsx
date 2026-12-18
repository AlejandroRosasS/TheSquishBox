"use client";

import { useState } from "react";
import { aiMessageAction } from "@/app/admin/ai-actions";
import { AiBuyDialog } from "../AiBuyDialog";
import { AIWhatsApp } from "../AdminIcons";
import { waTo } from "../screens/OrderView";
import { copyText, useAiCall, useAiVisible } from "./useAiCall";

/**
 * Pedidos: «✦ Escribirle al cliente». El Asesor IA escribe el mensaje según el estado del pedido (confirmación, pago
 * pendiente, demora, en camino, listo para recoger o pedir reseña). A Claude no le llega el celular: el link de
 * WhatsApp se arma aquí, en el navegador.
 */
export function AiOrderMessage({ orderId, phone }: { orderId: string; phone: string }) {
  const { busy, err, ref, call } = useAiCall();
  const ai = useAiVisible()?.show ?? false;
  const [text, setText] = useState<string | null>(null);
  const [why, setWhy] = useState("");
  const [copied, setCopied] = useState(false);
  if (!ai) return null;
  const wa = text ? waTo(phone, text) : null;
  return (
    <>
      <button type="button" className="a-btn ai-btn" disabled={busy} onClick={async () => { const r = await call(() => aiMessageAction(orderId)); if (r?.ok && r.data) { setText(r.data.message); setWhy(r.data.why); setCopied(false); } }}>
        {busy ? "Escribiendo…" : text ? "✦ Otro mensaje" : "✦ Escribirle al cliente"}
      </button>
      {err && <p className="a-err" role="status" style={{ flexBasis: "100%" }}>{err}</p>}
      {text !== null && (
        <div className="seo-ai stack g2" role="region" aria-label="Mensaje sugerido por tu Asesor IA" style={{ flexBasis: "100%" }}>
          <label className="a-label" htmlFor={`msg-${orderId}`}>Mensaje sugerido (puedes editarlo)</label>
          <textarea id={`msg-${orderId}`} className="a-textarea" rows={4} value={text} onChange={(e) => setText(e.target.value)} />
          {why && <p className="a-cap" style={{ margin: 0 }}>✦ {why}</p>}
          <div className="row g2 wrap-row">
            {wa ? <a className="a-btn wa sm" href={wa} target="_blank" rel="noreferrer"><AIWhatsApp />Abrir en WhatsApp</a> : <span className="a-cap">El pedido no tiene celular.</span>}
            <button type="button" className="a-btn sm" onClick={async () => { if (await copyText(text)) setCopied(true); }}>{copied ? "Copiado ✓" : "Copiar"}</button>
          </div>
        </div>
      )}
      <AiBuyDialog ref={ref} what="Tu Asesor IA escribe el mensaje justo para cada pedido según su estado: confirmación, pago pendiente, demora, en camino o pedir reseña. Lo abres en WhatsApp con un toque." />
    </>
  );
}
