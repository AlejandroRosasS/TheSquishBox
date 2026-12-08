"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { claimInvoice, issueInvoice, releaseInvoice, resendNotice, saveInvoicing, skipInvoice } from "@/app/shopin/comprobantes/actions";
import type { InvoiceStatus } from "@/lib/invoicing/rules";

type R = { ok: true } | { ok: false; message: string };

function useAct() {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const act = (fn: () => Promise<R>, okText: string, after?: () => void) => {
    setMsg(null);
    start(async () => {
      const r = await fn().catch(() => ({ ok: false as const, message: "No se pudo completar. Revisa tu conexión." }));
      setMsg(r.ok ? { ok: true, text: okText } : { ok: false, text: r.message });
      if (r.ok) {
        after?.();
        router.refresh();
      }
    });
  };
  return { msg, pending, act };
}

/** Valor con botón «Copiar» (para pegarlo en SOL). */
export function CopyValue({ value }: { value: string }) {
  const [done, setDone] = useState(false);
  if (!value) return <span>—</span>;
  return (
    <span className="shp-copy">
      <span>{value}</span>
      <button type="button" className="a-btn sm" aria-label={`Copiar ${value}`} onClick={() => { void navigator.clipboard?.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }}>
        {done ? "Copiado" : "Copiar"}
      </button>
    </span>
  );
}

/** Reservar, registrar, devolver o descartar un comprobante, y reenviar el aviso al contador. */
export function InvoiceActions(p: {
  id: number;
  status: InvoiceStatus;
  docType: "factura" | "boleta";
  canSkip: boolean;
  mine: boolean;
  claimedBy: string | null;
  claimedAt: string | null;
  today: string;
  notice: { status: string; attempts: number; error: string | null };
}) {
  const { msg, pending, act } = useAct();
  const [type, setType] = useState<string>(p.docType);
  const [series, setSeries] = useState(p.docType === "factura" ? "E001" : "EB01");
  const [number, setNumber] = useState("");
  const [issuedOn, setIssuedOn] = useState(p.today);
  const [why, setWhy] = useState("");
  const [checked, setChecked] = useState(false);
  const [mode, setMode] = useState<"none" | "release" | "skip">("none");

  return (
    <section className="a-card stack g3" aria-labelledby="cp-acc">
      <h2 className="a-label" id="cp-acc">Emisión</h2>

      {p.status === "pending" && (
        <div className="stack g2">
          <p>Antes de entrar a SOL, reserva este comprobante. Si Shopin no te lo da, <b>no lo emitas</b>: otra persona o el proceso automático ya lo tiene.</p>
          <div className="row g2 wrap-row">
            <button type="button" className="a-btn primary" disabled={pending} onClick={() => act(() => claimInvoice(p.id), "Reservado para ti. Ya puedes emitirlo en SOL.")}>Tomar para emitir en SOL</button>
            {p.canSkip && <button type="button" className="a-btn" disabled={pending} onClick={() => setMode(mode === "skip" ? "none" : "skip")}>No se emite…</button>}
          </div>
        </div>
      )}

      {p.status === "auto" && <p>El proceso automático tomó este comprobante. No lo emitas en SOL.</p>}

      {p.status === "manual" && (
        <div className="stack g3">
          <p>{p.mine ? "Lo tomaste tú." : `Lo tomó ${p.claimedBy ?? "otra persona"}.`} Emítelo en SOL y registra aquí lo que te dio SOL.</p>
          <form className="stack g2" onSubmit={(e) => { e.preventDefault(); act(() => issueInvoice(p.id, { type, series, number, issuedOn }), "Registrado como emitido."); }}>
            <div className="row g2 wrap-row">
              <div className="a-field" style={{ flex: "1 1 150px" }}>
                <label htmlFor="cp-type">Tipo</label>
                <select id="cp-type" className="a-input" value={type} onChange={(e) => { setType(e.target.value); setSeries(e.target.value === "factura" ? "E001" : "EB01"); }}>
                  <option value="boleta">Boleta</option>
                  <option value="factura">Factura</option>
                </select>
              </div>
              <div className="a-field" style={{ flex: "1 1 110px" }}>
                <label htmlFor="cp-series">Serie</label>
                <input id="cp-series" className="a-input" value={series} onChange={(e) => setSeries(e.target.value.toUpperCase().slice(0, 4))} required />
              </div>
              <div className="a-field" style={{ flex: "1 1 130px" }}>
                <label htmlFor="cp-num">Correlativo</label>
                <input id="cp-num" className="a-input" inputMode="numeric" value={number} onChange={(e) => setNumber(e.target.value.replace(/\D/g, "").slice(0, 8))} required />
              </div>
              <div className="a-field" style={{ flex: "1 1 160px" }}>
                <label htmlFor="cp-date">Fecha de emisión</label>
                <input id="cp-date" className="a-input" type="date" value={issuedOn} max={p.today} onChange={(e) => setIssuedOn(e.target.value)} required />
              </div>
            </div>
            <div className="row g2 wrap-row">
              <button type="submit" className="a-btn primary" disabled={pending || !number}>Registrar emitido</button>
              <button type="button" className="a-btn" disabled={pending} onClick={() => setMode(mode === "release" ? "none" : "release")}>No lo emití…</button>
            </div>
          </form>
        </div>
      )}

      {mode !== "none" && (p.status === "manual" || p.status === "pending") && (
        <form className="stack g2" onSubmit={(e) => {
          e.preventDefault();
          if (mode === "release") act(() => releaseInvoice(p.id, why, checked), "Devuelto a pendiente.", () => setMode("none"));
          else act(() => skipInvoice(p.id, why), "Marcado «no se emite».", () => setMode("none"));
        }}>
          {mode === "release" && (
            <label className="row g2" style={{ minHeight: 44 }}>
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
              <span>Revisé en SOL y este comprobante <b>no</b> se emitió.</span>
            </label>
          )}
          <div className="a-field">
            <label htmlFor="cp-why">Motivo</label>
            <input id="cp-why" className="a-input" value={why} onChange={(e) => setWhy(e.target.value)} placeholder={mode === "release" ? "Ej.: no pude entrar a SOL hoy" : "Ej.: cobro de prueba"} required />
          </div>
          <div><button type="submit" className="a-btn" disabled={pending || (mode === "release" && !checked)}>{mode === "release" ? "Devolver a pendiente" : "Confirmar «no se emite»"}</button></div>
        </form>
      )}

      <div className="row between g2 wrap-row">
        <p className="a-cap">
          Aviso por correo: {p.notice.status === "sent" ? "enviado" : p.notice.status === "failed" ? `falló (${p.notice.error ?? "sin detalle"}), se reintenta solo` : p.notice.status === "sending" ? "enviándose" : "pendiente"}
          {p.notice.attempts > 1 ? ` · ${p.notice.attempts} intentos` : ""}
        </p>
        <button type="button" className="a-btn sm" disabled={pending || p.notice.status === "sending"} onClick={() => act(() => resendNotice(p.id), "Aviso enviado.")}>Reenviar aviso</button>
      </div>
      {msg && <p className={msg.ok ? "a-note" : "shp-err"} role="status">{msg.text}</p>}
    </section>
  );
}

/** Ajustes de Comprobantes: emisor y correos del contador. Solo dueños de Shopin. */
export function InvoicingSettingsForm({ issuerRuc, issuerName, accountantEmails }: { issuerRuc: string; issuerName: string; accountantEmails: string }) {
  const { msg, pending, act } = useAct();
  const [ruc, setRuc] = useState(issuerRuc);
  const [name, setName] = useState(issuerName);
  const [emails, setEmails] = useState(accountantEmails);
  return (
    <section className="a-card stack g3" aria-labelledby="cp-aj">
      <h2 className="a-label" id="cp-aj">Ajustes</h2>
      <form className="stack g2" onSubmit={(e) => { e.preventDefault(); act(() => saveInvoicing({ issuerRuc: ruc, issuerName: name, accountantEmails: emails }), "Guardado."); }}>
        <div className="row g2 wrap-row">
          <div className="a-field" style={{ flex: "1 1 160px" }}>
            <label htmlFor="cp-ruc">RUC emisor</label>
            <input id="cp-ruc" className="a-input" inputMode="numeric" value={ruc} onChange={(e) => setRuc(e.target.value.replace(/\D/g, "").slice(0, 11))} />
          </div>
          <div className="a-field" style={{ flex: "2 1 220px" }}>
            <label htmlFor="cp-name">Razón social del emisor</label>
            <input id="cp-name" className="a-input" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        </div>
        <div className="a-field">
          <label htmlFor="cp-mails">Correos del contador (avisos de cobros por emitir)</label>
          <input id="cp-mails" className="a-input" value={emails} onChange={(e) => setEmails(e.target.value)} placeholder="contador@estudio.pe" />
        </div>
        <p className="a-cap">Los cobros en modo prueba avisan solo a los dueños de Shopin. El contador recibe solo los cobros reales.</p>
        <div><button type="submit" className="a-btn primary" disabled={pending}>Guardar</button></div>
      </form>
      {msg && <p className={msg.ok ? "a-note" : "shp-err"} role="status">{msg.text}</p>}
    </section>
  );
}
