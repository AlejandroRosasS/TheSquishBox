"use client";

import { MAX_BUY_OPTIONS, MAX_BUY_QUESTIONS } from "@/lib/catalog";
import type { BuyQuestion, Product } from "@/lib/types";
import { Switch } from "./AdminPage";
import { AIPlus, AITrash } from "./AdminIcons";
import { HelpLink } from "./HelpLink";

const newId = () => `q${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;

/** Ejemplos que se ofrecen al agregar la primera pregunta (genéricos, no de una marca). */
const EXAMPLES: { label: string; options: string[] }[] = [
  { label: "¿Para niño o niña?", options: ["Niño", "Niña"] },
  { label: "Nombre para personalizar", options: [] },
  { label: "Talla", options: ["S", "M", "L"] },
];

/**
 * Admin › Producto: datos que se piden al cliente al agregar al carrito (p. ej. «¿Para niño o niña?»).
 * Las opciones se escriben separadas por comas; se limpian al guardar (ver cleanBuyQuestions).
 */
export function BuyQuestionsEditor({ value, onChange, others }: { value: BuyQuestion[]; onChange: (v: BuyQuestion[] | undefined) => void; others: Product[] }) {
  const set = (list: BuyQuestion[]) => onChange(list.length ? list : undefined);
  const patch = (i: number, x: Partial<BuyQuestion>) => set(value.map((q, j) => (j === i ? { ...q, ...x } : q)));
  const withQuestions = others.filter((o) => o.buyQuestions?.length);

  return (
    <section className="a-card" aria-labelledby="ed-ask">
      <div className="row between g2">
        <h2 className="a-h2" id="ed-ask">Datos que pides al comprar <span className="a-cap">(opcional)</span></h2>
        <HelpLink title="Datos que pides al comprar">
          <p>Sirve cuando necesitas saber algo de cada producto para prepararlo: si es para niño o niña, un nombre para personalizar, una talla.</p>
          <p>El cliente lo responde en la página del producto antes de agregarlo al carrito. Si compra dos (uno para niño y otro para niña), quedan como dos líneas del pedido.</p>
          <p>La respuesta llega con el pedido: en Pedidos y en los avisos de Telegram, correo y WhatsApp.</p>
          <p><b>Elegir una opción</b>: botones con las opciones que escribas. <b>Escribir</b>: un campo de texto corto.</p>
        </HelpLink>
      </div>
      <p className="a-cap">Hasta {MAX_BUY_QUESTIONS} preguntas. Llegan junto con el pedido y en tus avisos.</p>
      {value.map((q, i) => {
        const choice = q.options.length > 0;
        return (
          <div className="opt-edit" key={q.id}>
            <div className="row between">
              <b className="a-cap" style={{ fontWeight: 700 }}>Pregunta {i + 1}</b>
              <button className="a-btn sm ghost danger" type="button" style={{ width: 44, padding: 0 }} aria-label={`Quitar pregunta ${i + 1}`} onClick={() => set(value.filter((_, j) => j !== i))}><AITrash size="sm" /></button>
            </div>
            <div className="a-field">
              <label htmlFor={`ask-l-${q.id}`}>Pregunta</label>
              <input id={`ask-l-${q.id}`} className="a-input" maxLength={80} value={q.label} placeholder="Ej.: ¿Para niño o niña?" onChange={(e) => patch(i, { label: e.target.value })} />
            </div>
            <div className="a-field">
              <label htmlFor={`ask-t-${q.id}`}>Cómo responde</label>
              <select id={`ask-t-${q.id}`} className="a-input" value={choice ? "choice" : "text"} onChange={(e) => patch(i, { options: e.target.value === "choice" ? [""] : [] })}>
                <option value="choice">Elige una opción</option>
                <option value="text">Escribe la respuesta</option>
              </select>
            </div>
            {choice && (
              <div className="a-field">
                <label htmlFor={`ask-o-${q.id}`}>Opciones, separadas por comas</label>
                {/* Se guarda tal cual se escribe (con espacios) para no mover el cursor; se limpia al guardar. */}
                <input id={`ask-o-${q.id}`} className="a-input" value={q.options.join(", ")} placeholder="Niño, Niña" onChange={(e) => patch(i, { options: e.target.value.split(/, ?/).slice(0, MAX_BUY_OPTIONS + 1) })} />
              </div>
            )}
            <div className="row between">
              <div><b>Obligatoria</b><p className="a-cap">Sin respuesta no se puede agregar al carrito</p></div>
              <Switch on={q.required} onChange={(v) => patch(i, { required: v })} label={`Pregunta ${i + 1} obligatoria`} />
            </div>
          </div>
        );
      })}
      {value.length < MAX_BUY_QUESTIONS && (
        <div className="row g2 wrap-row">
          <button className="a-btn sm" type="button" onClick={() => { const ex = value.length ? { label: "", options: [] } : EXAMPLES[0]; set([...value, { id: newId(), label: ex.label, options: [...ex.options], required: true }]); }}><AIPlus size="sm" /> Agregar pregunta</button>
          {!value.length && withQuestions.length > 0 && (
            <select
              className="a-input"
              style={{ width: "auto", minHeight: 36 }}
              aria-label="Copiar las preguntas de otro producto"
              value=""
              onChange={(e) => {
                const src = withQuestions.find((o) => o.id === e.target.value);
                if (src?.buyQuestions) set(src.buyQuestions.map((q) => ({ ...q, options: [...q.options] })));
              }}
            >
              <option value="">Copiar de otro producto…</option>
              {withQuestions.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
            </select>
          )}
        </div>
      )}
    </section>
  );
}

/** Al guardar: textos limpios, opciones sin vacíos ni repetidas. Devuelve un error para mostrar si algo falta. */
export function cleanBuyQuestions(list: BuyQuestion[] | undefined): { value?: BuyQuestion[]; error?: string } {
  const out: BuyQuestion[] = [];
  for (const [i, q] of (list ?? []).entries()) {
    const label = q.label.trim();
    const choice = q.options.length > 0;
    const options = [...new Set(q.options.map((o) => o.trim()).filter(Boolean))];
    if (!label && !options.length) continue;
    if (!label) return { error: `Escribe la pregunta ${i + 1} de «Datos que pides al comprar»` };
    if (choice && options.length < 2) return { error: `«${label}» necesita al menos 2 opciones separadas por comas` };
    if (options.length > MAX_BUY_OPTIONS) return { error: `«${label}» puede tener hasta ${MAX_BUY_OPTIONS} opciones` };
    out.push({ id: q.id, label, options, required: q.required });
  }
  return { value: out.length ? out : undefined };
}
