"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useStore } from "@/components/StoreContext";
import { Logo } from "@/components/Logo";
import { IconAlert, IconCalendar, IconClock, IconPin, IconVideo, IconWhatsApp } from "@/components/Icons";
import { whatsappLink } from "@/lib/format";
import { fullAddress, publicLocales } from "@/lib/locales";
import { APPT_STATUS_LABEL, MODALITY_LABEL, MY_APPOINTMENTS_ROUTE, bookPath, fmtMinutes, fmtWhen, icsFile } from "@/lib/agendas";
import { appointmentByToken, cancelAppointment, type PublicAppointment } from "@/lib/db/appointments";
import { partyCode } from "@/lib/db/orders";
import { track } from "@/lib/analytics";

/** /cita/<link>: el cliente ve su cita, la guarda en su calendario o la cancela. */
export function AppointmentView({ token }: { token: string }) {
  const { tenant, source, agendas } = useStore();
  const [ap, setAp] = useState<PublicAppointment | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(0);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (source !== "db") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sin base no hay citas guardadas
      setAp(null);
      return;
    }
    appointmentByToken(token)
      .then((r) => {
        setNow(Date.now());
        setAp(r && r.tenant === tenant.slug ? r : null);
      })
      .catch(() => setFailed(true));
  }, [token, source, tenant.slug]);

  if (failed) {
    return <AppointmentShell><p className="body">No pudimos abrir tu cita. Revisa tu conexión y vuelve a cargar la página.</p></AppointmentShell>;
  }
  if (ap === undefined) return <AppointmentShell />;
  if (!ap) {
    return (
      <AppointmentShell>
        <h1 className="h3" style={{ margin: 0 }}>No encontramos esta cita</h1>
        <p className="body muted">Revisa que el link esté completo (viene en el correo de tu reserva).</p>
        <Link className="btn" href={MY_APPOINTMENTS_ROUTE}>Buscar mis citas con mi correo</Link>
        <Link className="textlink" href="/">Ir a la tienda</Link>
      </AppointmentShell>
    );
  }

  const code = partyCode(ap.number, { kind: "appointment" });
  const local = ap.agenda.localId ? publicLocales(tenant).find((l) => l.id === ap.agenda.localId) : undefined;
  const where = ap.agenda.modality === "presencial" ? (local ? `${local.name} · ${fullAddress(local)}` : MODALITY_LABEL.presencial) : MODALITY_LABEL[ap.agenda.modality];
  const active = ap.status === "pending" || ap.status === "confirmed";
  const future = Date.parse(ap.startsAt) > now;
  const agendaLive = (agendas ?? []).find((a) => a.id === ap.agenda.id);
  const wa = whatsappLink(local?.whatsapp || tenant.whatsapp, `Hola ${tenant.name}, te escribo por mi cita ${code} del ${fmtWhen(ap.startsAt)}.`);

  const cancel = async () => {
    setBusy(true);
    setError(null);
    try {
      await cancelAppointment(token);
      track("cancel_appointment", { agenda: ap.agenda.name });
      setAp({ ...ap, status: "cancelled", videoLink: null });
      setAsking(false);
    } catch (e) {
      setError(e instanceof Error && e.message ? e.message : "No pudimos cancelar. Inténtalo otra vez.");
    }
    setBusy(false);
  };

  const downloadIcs = () => {
    const ics = icsFile({
      uid: `${code}@${tenant.slug}`, start: ap.startsAt, end: ap.endsAt, title: `${ap.typeName || "Cita"} · ${tenant.name}`,
      location: ap.videoLink ?? (local ? fullAddress(local) : MODALITY_LABEL[ap.agenda.modality]), description: `Cita ${code} con ${tenant.name}.`, url: window.location.href,
    });
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = `cita-${code}.ics`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  return (
    <AppointmentShell>
      <p className="eyebrow">Cita N.º {code}</p>
      <h1 className="h3" style={{ margin: 0 }}>{ap.name ? `${ap.name}, ` : ""}{ap.status === "cancelled" ? "esta cita está cancelada" : ap.status === "pending" ? "tu cita está por confirmar" : ap.status === "confirmed" ? (future ? "te esperamos" : "esta cita ya pasó") : `estado: ${APPT_STATUS_LABEL[ap.status].toLowerCase()}`}</h1>
      <ul className="bk-sum-list" style={{ textAlign: "left", alignSelf: "stretch" }}>
        <li><IconCalendar size="sm" /><span><b>{cap(fmtWhen(ap.startsAt))}</b></span></li>
        <li><IconClock size="sm" /><span>{ap.typeName} · {fmtMinutes(ap.minutes)}</span></li>
        <li>{ap.agenda.modality === "presencial" ? <IconPin size="sm" /> : <IconVideo size="sm" />}<span>{where}</span></li>
      </ul>
      {ap.videoLink && active && <a className="btn" href={ap.videoLink} target="_blank" rel="noreferrer"><IconVideo size="sm" /> Entrar a la videollamada</a>}
      {ap.agenda.modality === "video" && ap.status === "pending" && <p className="small muted">El link de la videollamada aparece aquí cuando confirmemos tu cita.</p>}
      {active && future && (
        <div className="row g3 wrap-row" style={{ justifyContent: "center" }}>
          <button className="btn ghost" type="button" onClick={downloadIcs}><IconCalendar size="sm" /> Agregar a mi calendario</button>
          {!asking && <button className="btn ghost" type="button" onClick={() => setAsking(true)}>Cancelar mi cita</button>}
        </div>
      )}
      {asking && (
        <div className="note accent stack g3" role="alertdialog" aria-labelledby="ap-cancel">
          <p id="ap-cancel" className="small" style={{ margin: 0 }}><b>¿Cancelar la cita del {fmtWhen(ap.startsAt)}?</b> La hora queda libre para otra persona.</p>
          <div className="row g2 wrap-row">
            <button className="btn sm" type="button" disabled={busy} onClick={() => void cancel()}>{busy ? "Cancelando…" : "Sí, cancelar"}</button>
            <button className="btn ghost sm" type="button" disabled={busy} onClick={() => setAsking(false)}>No, mantenerla</button>
          </div>
        </div>
      )}
      {error && <div className="alert" role="alert"><IconAlert /><span className="small">{error}</span></div>}
      {ap.status === "cancelled" && agendaLive && <Link className="btn" href={bookPath(agendaLive)}>Reservar otra hora</Link>}
      {wa && <a className="textlink" href={wa} target="_blank" rel="noreferrer"><IconWhatsApp size="sm" /> ¿Quieres cambiar algo? Escríbenos</a>}
    </AppointmentShell>
  );
}

/** La página vive fuera del menú de la tienda (como la del pedido): solo el logo arriba. */
export function AppointmentShell({ children }: { children?: React.ReactNode }) {
  const { tenant } = useStore();
  return (
    <>
      <header className="header">
        <div className="wrap row" style={{ minHeight: 76, justifyContent: "center" }}>
          <Logo tenant={tenant} size="sm" href="/" />
        </div>
      </header>
      <div className="wrap" style={{ paddingBlock: "48px 96px" }}>
        {children && <div className="quote-card stack g4" style={{ alignItems: "center", textAlign: "center", maxWidth: 560, marginInline: "auto" }}>{children}</div>}
      </div>
    </>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
