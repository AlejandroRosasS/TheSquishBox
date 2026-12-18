"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { aiAskAction, aiChatsAction } from "@/app/admin/ai-actions";
import type { AskAnswer } from "@/lib/ai/config";
import { AiBuyDialog } from "../AiBuyDialog";
import { useAiCall, useAiVisible } from "./useAiCall";

/**
 * «✦ Pregúntale a tu negocio»: botón fijo en todas las pantallas que abre un panel lateral. Claude responde con los
 * números de la tienda (ventas, productos, clientes, stock, reseñas, Google, citas) usando herramientas de solo lectura.
 * La conversación de esta sesión queda en el navegador; las preguntas pagadas se guardan para verlas otra vez sin costo.
 */

export const ASK_EVENT = "ai-ask";
/** Abre el panel desde cualquier pantalla, con una pregunta lista para enviar (opcional). */
export const openAsk = (q?: string) => window.dispatchEvent(new CustomEvent(ASK_EVENT, { detail: { q } }));

export const ASK_SUGGESTIONS = [
  "¿Cuál fue mi mejor mes?",
  "¿Qué producto me deja más margen?",
  "¿Qué distritos me compran más?",
  "¿Qué clientes no vuelven hace 3 meses?",
  "¿Cuánto vendí esta semana contra la anterior?",
  "¿Por qué bajaron mis clics en Google?",
];

type Turn = { q: string; a: AskAnswer; credits?: number };
const SESSION = "ai:ask";

const readSession = (): Turn[] => {
  try {
    const v = JSON.parse(sessionStorage.getItem(SESSION) ?? "[]");
    return Array.isArray(v) ? v.slice(-12) : [];
  } catch {
    return [];
  }
};

const titleOf = () => (typeof document === "undefined" ? "" : document.title.split("·")[0].split("|")[0].trim());

export function AskPanel({ path }: { path: string }) {
  const id = useId();
  const dlg = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const end = useRef<HTMLDivElement>(null);
  const { busy, err, ref, call } = useAiCall();
  const [q, setQ] = useState("");
  const [turns, setTurns] = useState<Turn[]>([]);
  const [past, setPast] = useState<{ q: string; a: AskAnswer; createdAt: string }[] | null>(null);
  const [showPast, setShowPast] = useState(false);
  const visible = useAiVisible()?.show ?? false;

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la conversación vive en el navegador
    setTurns(readSession());
  }, []);
  useEffect(() => {
    try {
      sessionStorage.setItem(SESSION, JSON.stringify(turns.slice(-12)));
    } catch {
      /* sin almacenamiento: igual funciona */
    }
    end.current?.scrollIntoView({ block: "end" });
  }, [turns]);

  const ask = useCallback(
    async (text: string) => {
      const question = text.trim();
      if (question.length < 3 || busy) return;
      const history = turns.slice(-4).map((t) => ({ q: t.q, a: t.a.answer }));
      const r = await call(() => aiAskAction(question, history, { path: path ?? "", title: titleOf() }));
      if (r?.ok && r.data) {
        const { credits, id: _id, ...a } = r.data;
        void _id;
        setTurns((t) => [...t, { q: question, a, credits }]);
        setQ("");
        setPast(null);
      }
    },
    [busy, call, path, turns],
  );

  const open = useCallback((pre?: string) => {
    dlg.current?.showModal();
    if (pre) void ask(pre);
    else setTimeout(() => input.current?.focus(), 30);
  }, [ask]);

  useEffect(() => {
    const on = (e: Event) => open((e as CustomEvent<{ q?: string }>).detail?.q);
    window.addEventListener(ASK_EVENT, on);
    return () => window.removeEventListener(ASK_EVENT, on);
  }, [open]);

  const loadPast = async () => {
    setShowPast((v) => !v);
    if (past) return;
    const r = await aiChatsAction();
    setPast(r.ok ? r.data.map((c) => ({ q: c.q, a: c.answer, createdAt: c.createdAt })) : []);
  };

  if (!visible) return null;
  return (
    <>
      <button type="button" className="ai-fab" onClick={() => open()} aria-haspopup="dialog" aria-label="Pregúntale a tu negocio" title="Pregúntale a tu negocio">
        <span aria-hidden="true">✦</span>
        <span className="ai-fab-txt">Pregúntale a tu negocio</span>
      </button>
      <dialog ref={dlg} className="ai-ask" aria-labelledby={`${id}-h`} onClick={(e) => { if (e.target === e.currentTarget) dlg.current?.close(); }}>
        <div className="ai-ask-in">
          <div className="row between g2">
            <h2 className="a-h2" id={`${id}-h`}>✦ Pregúntale a tu negocio</h2>
            <button type="button" className="a-btn sm ghost" onClick={() => dlg.current?.close()} aria-label="Cerrar">✕</button>
          </div>
          <p className="a-cap">Responde con tus ventas, productos, clientes, stock, reseñas y Google. Cada pregunta usa unos 6 créditos; las que siguen en la misma conversación salen más baratas.</p>

          <div className="ai-ask-log stack g4" aria-live="polite">
            {!turns.length && (
              <div className="stack g2">
                <span className="a-label">Para empezar</span>
                <div className="row g2 wrap-row">
                  {ASK_SUGGESTIONS.map((s) => (
                    <button key={s} type="button" className="a-btn sm" disabled={busy} onClick={() => void ask(s)}>{s}</button>
                  ))}
                </div>
              </div>
            )}
            {turns.map((t, i) => <TurnView key={i} t={t} busy={busy} onFollow={(f) => void ask(f)} />)}
            {busy && <p className="a-cap" role="status">Revisando tus números…</p>}
            {err && <p className="a-err" role="status">{err}</p>}
            <div ref={end} />
          </div>

          <form className="stack g2" onSubmit={(e) => { e.preventDefault(); void ask(q); }}>
            <label className="sr-only" htmlFor={`${id}-q`}>Tu pregunta</label>
            <textarea
              id={`${id}-q`}
              ref={input}
              className="a-textarea"
              rows={2}
              maxLength={600}
              value={q}
              placeholder="Ej.: ¿qué vendí más en noviembre?"
              onChange={(e) => setQ(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); void ask(q); } }}
            />
            <div className="row between g2 wrap-row">
              <div className="row g2">
                <button type="button" className="a-btn sm ghost" onClick={() => void loadPast()} aria-expanded={showPast}>Preguntas anteriores</button>
                {turns.length > 0 && <button type="button" className="a-btn sm ghost" onClick={() => setTurns([])}>Nueva conversación</button>}
              </div>
              <button type="submit" className="a-btn primary ai-btn" disabled={busy || q.trim().length < 3}>{busy ? "Pensando…" : "Preguntar"}</button>
            </div>
          </form>

          {showPast && (
            <div className="stack g2">
              <span className="a-label">Tus últimas preguntas (verlas no gasta créditos)</span>
              {past === null && <p className="a-cap">Cargando…</p>}
              {past?.length === 0 && <p className="a-cap">Todavía no hay preguntas guardadas.</p>}
              {past?.map((p, i) => (
                <button key={i} type="button" className="a-btn sm ghost" style={{ justifyContent: "flex-start", textAlign: "left" }} onClick={() => { setTurns((t) => [...t, { q: p.q, a: p.a }]); setShowPast(false); }}>
                  {p.q}
                </button>
              ))}
            </div>
          )}
        </div>
        <AiBuyDialog ref={ref} what="Pregúntale lo que quieras de tu tienda: tu mejor mes, qué producto te deja más margen, qué clientes no vuelven o por qué bajaron tus clics. Tu Asesor IA lee tus ventas, clientes, stock, reseñas y Google y te responde con los números y qué haría." />
      </dialog>
    </>
  );
}

function TurnView({ t, busy, onFollow }: { t: Turn; busy: boolean; onFollow: (q: string) => void }) {
  return (
    <div className="stack g2">
      <p className="ai-q">{t.q}</p>
      <div className="ai-a stack g3">
        <p style={{ margin: 0, whiteSpace: "pre-line" }}>{t.a.answer}</p>
        {t.a.numbers.length > 0 && (
          <dl className="ai-nums">
            {t.a.numbers.map((n, i) => (
              <div key={i}><dt>{n.label}</dt><dd>{n.value}</dd></div>
            ))}
          </dl>
        )}
        {t.a.todo.length > 0 && (
          <div className="stack g1">
            <span className="a-label">Lo que haría yo</span>
            <ol className="ai-steps">{t.a.todo.map((x, i) => <li key={i}>{x}</li>)}</ol>
          </div>
        )}
        {t.a.followups.length > 0 && (
          <div className="row g2 wrap-row">
            {t.a.followups.map((f) => <button key={f} type="button" className="a-btn sm ghost" disabled={busy} onClick={() => onFollow(f)}>{f}</button>)}
          </div>
        )}
        {t.credits ? <span className="a-cap">{t.credits} créditos</span> : null}
      </div>
    </div>
  );
}
