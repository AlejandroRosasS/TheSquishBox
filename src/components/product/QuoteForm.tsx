"use client";

import Link from "next/link";
import { useState } from "react";
import type { Product } from "@/lib/types";
import { track } from "@/lib/analytics";
import { useStore } from "@/components/StoreContext";
import { LEGAL_ROUTES } from "@/lib/legal";
import { partyCode, placePartyRequest, type QuoteParty } from "@/lib/db/orders";
import { useToday } from "@/lib/useToday";
import { IconAlert, IconCheck } from "@/components/Icons";

const digits = (s: string) => s.replace(/\D/g, "");

/**
 * «Pedir cotización» de un producto: preguntas propias del producto, fecha, presupuesto, mensaje y datos.
 * Entra a Admin › Pedidos como «Cotización» (código Q-0001) y avisa por los canales de Notificaciones.
 * El consentimiento del tratamiento de datos es obligatorio; el de novedades, opcional y aparte.
 */
export function QuoteForm({ product: p, onClose }: { product: Product; onClose?: () => void }) {
  const { tenant, source } = useStore();
  const today = useToday();
  const questions = p.quoteQuestions ?? [];
  const [answers, setAnswers] = useState<string[]>(() => questions.map(() => ""));
  const [date, setDate] = useState("");
  const [budget, setBudget] = useState("");
  const [message, setMessage] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState(false);
  const [sent, setSent] = useState<{ code: string; name: string; phone: string } | null>(null);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (message.trim().length < 3) er.msg = "Cuéntanos qué necesitas.";
    if (name.trim().length < 3) er.name = "Escribe tu nombre.";
    if (digits(phone).length !== 9) er.phone = "Escribe un celular de 9 dígitos.";
    if (email && !/^\S+@\S+\.\S+$/.test(email)) er.email = "Revisa tu correo.";
    if (!consent) er.consent = "Para responderte necesitamos tu autorización.";
    setErrors(er);
    if (Object.keys(er).length) {
      document.getElementById(`q-${Object.keys(er)[0]}`)?.focus();
      return;
    }
    const party: QuoteParty = {
      kind: "quote",
      product: { id: p.id, name: p.name },
      answers: questions.map((q, i) => ({ q, a: (answers[i] ?? "").trim() })).filter((a) => a.a),
      budget: budget.trim(),
      date,
      idea: message.trim(),
      refs: [],
      consent: { data: true, marketing, at: new Date().toISOString() },
    };
    let code: string;
    if (source === "db") {
      setSending(true);
      setSendError(false);
      try {
        const n = await placePartyRequest(tenant.slug, {
          customer: { name: name.trim(), phone: phone.trim(), email: email.trim() },
          delivery: date ? { district: "", date } : {},
          party,
        });
        code = partyCode(n, party);
      } catch {
        setSendError(true);
        setSending(false);
        return;
      }
      setSending(false);
    } else {
      const n = Number(localStorage.getItem(`quote:${tenant.slug}`) || "0") + 1;
      localStorage.setItem(`quote:${tenant.slug}`, String(n));
      code = partyCode(n, party);
    }
    // Google Analytics: la cotización cuenta como «lead» (sin datos personales).
    track("generate_lead", { lead_source: "cotizacion", item_id: p.id, item_name: p.name });
    setSent({ code, name: name.trim().split(" ")[0], phone: phone.trim() });
  };

  if (sent) {
    return (
      <div className="quote-card stack g3" role="status" style={{ alignItems: "center", textAlign: "center" }}>
        <span className="quote-ok"><IconCheck style={{ width: 26, height: 26 }} /></span>
        <p className="eyebrow">Cotización N.º {sent.code}</p>
        <p className="h4">¡Gracias, {sent.name}! Recibimos tu pedido de cotización.</p>
        <p className="small muted">Te escribimos por WhatsApp al {sent.phone} con la propuesta y el precio de {p.name}.</p>
        <Link className="btn ghost" href="/tienda">Seguir viendo</Link>
      </div>
    );
  }

  const fieldCls = (k: string) => `field ${errors[k] ? "error" : ""}`;
  const err = (k: string) => (errors[k] ? <p className="err-msg" id={`q-${k}-err`}>{errors[k]}</p> : null);
  const aria = (k: string) => ({ id: `q-${k}`, "aria-invalid": !!errors[k] || undefined, "aria-describedby": errors[k] ? `q-${k}-err` : undefined });

  return (
    <form className="quote-card stack g4" onSubmit={submit} noValidate aria-labelledby="q-title">
      <div className="row between g3">
        <p className="h4" id="q-title">Pide tu cotización</p>
        {onClose && <button type="button" className="textlink" onClick={onClose}>Cerrar</button>}
      </div>
      <p className="small muted">Sobre: <b>{p.name}</b>. Te respondemos por WhatsApp con una propuesta y su precio.</p>
      {questions.map((q, i) => (
        <div className="field" key={i}>
          <label htmlFor={`q-a${i}`}>{q} <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label>
          <input id={`q-a${i}`} className="input" value={answers[i] ?? ""} maxLength={300} onChange={(e) => setAnswers((a) => a.map((x, j) => (j === i ? e.target.value : x)))} />
        </div>
      ))}
      <div className={fieldCls("msg")}>
        <label htmlFor="q-msg">Cuéntanos qué necesitas</label>
        <textarea className="textarea" maxLength={1500} value={message} onChange={(e) => setMessage(e.target.value)} {...aria("msg")} />
        {err("msg")}
      </div>
      <div className="grid2">
        <div className="field"><label htmlFor="q-date">¿Para cuándo? <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label><input id="q-date" className="input" type="date" min={today} value={date} onChange={(e) => setDate(e.target.value)} /></div>
        <div className="field"><label htmlFor="q-budget">Presupuesto aproximado <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label><input id="q-budget" className="input" maxLength={60} placeholder="Ej.: S/ 500" value={budget} onChange={(e) => setBudget(e.target.value)} /></div>
      </div>
      <div className={fieldCls("name")}><label htmlFor="q-name">Nombre</label><input className="input" autoComplete="name" placeholder="Nombre y apellido" value={name} onChange={(e) => setName(e.target.value)} {...aria("name")} />{err("name")}</div>
      <div className="grid2">
        <div className={fieldCls("phone")}><label htmlFor="q-phone">Celular (WhatsApp)</label><input className="input" type="tel" inputMode="numeric" autoComplete="tel" placeholder="9XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)} {...aria("phone")} />{err("phone")}</div>
        <div className={fieldCls("email")}><label htmlFor="q-email">Correo <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label><input className="input" type="email" autoComplete="email" placeholder="tucorreo@ejemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} {...aria("email")} />{err("email")}</div>
      </div>
      <div className={fieldCls("consent")}>
        <label className="quote-check">
          <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} {...aria("consent")} />
          <span className="small">Autorizo a {tenant.name} a usar mis datos para responder esta cotización, según su <Link className="link" href={LEGAL_ROUTES.privacy} target="_blank">Política de privacidad</Link>.</span>
        </label>
        {err("consent")}
      </div>
      <label className="quote-check">
        <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
        <span className="small">Quiero recibir novedades y promociones de {tenant.name} (opcional).</span>
      </label>
      {sendError && <div className="alert" role="alert"><IconAlert /><span className="small">No pudimos enviar tu pedido. Revisa tu conexión e inténtalo otra vez.</span></div>}
      <button className="btn block" type="submit" disabled={sending}>{sending ? "Enviando…" : "Enviar pedido de cotización"}</button>
    </form>
  );
}
