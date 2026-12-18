"use client";

import { ASK_SUGGESTIONS, openAsk } from "./AskPanel";
import { useAiVisible } from "./useAiCall";

/** Inicio: tarjeta de «Pregúntale a tu negocio» con preguntas para empezar (abre el panel lateral). */
export function AskHomeCard() {
  const v = useAiVisible();
  if (!v?.show) return null;
  return (
    <section className="a-card ai-card stack g3" aria-labelledby="home-ask">
      <div className="stack g1">
        <h2 className="a-h2" id="home-ask">✦ Pregúntale a tu negocio</h2>
        <p className="a-cap" style={{ margin: 0 }}>Tu Asesor IA lee tus ventas, productos, clientes, stock, reseñas y Google, y te responde con los números y qué haría.</p>
      </div>
      <div className="row g2 wrap-row">
        {ASK_SUGGESTIONS.slice(0, 4).map((q) => <button key={q} type="button" className="a-btn sm" onClick={() => openAsk(q)}>{q}</button>)}
        <button type="button" className="a-btn sm ai-btn" onClick={() => openAsk()}>Escribir mi pregunta</button>
      </div>
    </section>
  );
}
