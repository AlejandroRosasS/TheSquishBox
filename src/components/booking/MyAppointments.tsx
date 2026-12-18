"use client";

import Link from "next/link";
import { useState } from "react";
import { useStore } from "@/components/StoreContext";
import { IconAlert, IconCheck, IconWhatsApp } from "@/components/Icons";
import { AppointmentShell } from "@/components/booking/AppointmentView";
import { whatsappLink } from "@/lib/format";
import { bookPath } from "@/lib/agendas";
import { LOCALES_ROUTE, publicLocales } from "@/lib/locales";
import { track } from "@/lib/analytics";
import { withBase } from "@/lib/basePath";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * /cita: «¿Ya tienes una cita?». No hay cuentas de cliente: escribe el correo con el que reservó
 * y le llegan sus citas (próximas y de los últimos 3 meses), cada una con su link.
 */
export function MyAppointments() {
  const { tenant, agendas } = useStore();
  const [email, setEmail] = useState("");
  const [web, setWeb] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const agenda = agendas?.[0];
  const book = agenda?.localId || !agenda ? (publicLocales(tenant).length ? LOCALES_ROUTE : null) : bookPath(agenda);
  const wa = whatsappLink(tenant.whatsapp, `Hola ${tenant.name}, quiero saber si tengo una cita reservada.`);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const value = email.trim();
    if (!EMAIL.test(value)) {
      setError("Escribe un correo válido, por ejemplo nombre@gmail.com.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const res = await fetch(withBase("/api/citas/buscar"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: value, web }) });
      const json = (await res.json().catch(() => ({}))) as { ok?: boolean; message?: string };
      if (!res.ok || !json.ok) throw new Error(json.message || "No pudimos buscar tus citas. Inténtalo otra vez.");
      track("select_content", { content_type: "my_appointments" });
      setSentTo(value);
    } catch (err) {
      setError(err instanceof Error ? err.message : "No pudimos buscar tus citas. Inténtalo otra vez.");
    }
    setBusy(false);
  };

  if (sentTo) {
    return (
      <AppointmentShell>
        <span className="quote-ok"><IconCheck style={{ width: 26, height: 26 }} /></span>
        <h1 className="h3" style={{ margin: 0 }}>Revisa tu correo</h1>
        <p className="body">Si hay citas con <b>{sentTo}</b>, te llegan en un minuto, cada una con su link para verla o cancelarla.</p>
        <p className="small muted">Mira también en spam o promociones. Si no te llega nada, no hay citas reservadas con ese correo en los últimos 3 meses.</p>
        <div className="row g3 wrap-row" style={{ justifyContent: "center" }}>
          {book && <Link className="btn" href={book}>Reservar una cita</Link>}
          <button className="btn ghost" type="button" onClick={() => setSentTo(null)}>Probar con otro correo</button>
        </div>
        {wa && <a className="textlink" href={wa} target="_blank" rel="noreferrer"><IconWhatsApp size="sm" /> ¿Dudas? Escríbenos</a>}
      </AppointmentShell>
    );
  }

  return (
    <AppointmentShell>
      <p className="eyebrow">Mis citas</p>
      <h1 className="h3" style={{ margin: 0 }}>¿Ya tienes una cita?</h1>
      <p className="body muted">Escribe el correo con el que reservaste y te enviamos tus citas: las próximas y las de los últimos 3 meses, con el link para ver o cancelar cada una.</p>
      <form className="stack g3" style={{ alignSelf: "stretch", textAlign: "left" }} onSubmit={(e) => void submit(e)} noValidate>
        <div className={`field ${error ? "error" : ""}`}>
          <label htmlFor="mc-email">Tu correo</label>
          <input id="mc-email" className="input" type="email" placeholder="tucorreo@ejemplo.com" inputMode="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!error || undefined} aria-describedby={error ? "mc-err" : undefined} />
        </div>
        <div aria-hidden="true" style={{ position: "absolute", left: -9999, width: 1, height: 1, overflow: "hidden" }}>
          <label htmlFor="mc-web">No llenar</label>
          <input id="mc-web" tabIndex={-1} autoComplete="off" value={web} onChange={(e) => setWeb(e.target.value)} />
        </div>
        {error && <div className="alert" role="alert" id="mc-err"><IconAlert /><span className="small">{error}</span></div>}
        <button className="btn" type="submit" disabled={busy}>{busy ? "Buscando…" : "Enviarme mis citas"}</button>
      </form>
      {book && <Link className="textlink" href={book}>¿Aún no reservas? Reserva una cita</Link>}
    </AppointmentShell>
  );
}
