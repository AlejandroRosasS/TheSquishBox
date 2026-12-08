"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useSearchParams } from "next/navigation";
import { useStore } from "@/components/StoreContext";
import { Logo } from "@/components/Logo";
import { IconAlert, IconCalendar, IconCheck, IconClock, IconLock, IconPin, IconVideo, IconWhatsApp } from "@/components/Icons";
import { formatPrice, whatsappLink } from "@/lib/format";
import { asset } from "@/lib/assets";
import { fullAddress, publicLocales } from "@/lib/locales";
import { APPT_STATUS_LABEL, MODALITY_LABEL, MY_APPOINTMENTS_ROUTE, bookPath, fmtMinutes, fmtWhen, icsFile } from "@/lib/agendas";
import { appointmentByToken, cancelAppointment, type PublicAppointment } from "@/lib/db/appointments";
import { partyCode } from "@/lib/db/orders";
import { track, trackWhatsApp } from "@/lib/analytics";
import { authenticate3DS, chargeOrder, deviceFingerprint, openCulqiCheckout, preloadCulqi } from "@/lib/culqi/client";
import { kickAlerts } from "@/lib/db/orders";

/** /cita/<link>: el cliente ve su cita, la guarda en su calendario o la cancela. */
export function AppointmentView({ token }: { token: string }) {
  const { tenant, source, agendas } = useStore();
  const [ap, setAp] = useState<PublicAppointment | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  const [now, setNow] = useState(0);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      appointmentByToken(token)
        .then((r) => {
          setNow(Date.now());
          setAp(r && r.tenant === tenant.slug ? r : null);
        })
        .catch(() => setFailed(true)),
    [token, tenant.slug],
  );
  useEffect(() => {
    if (source !== "db") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- sin base no hay citas guardadas
      setAp(null);
      return;
    }
    void load();
  }, [source, load]);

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
  const payDue = !!ap.pay && ap.pay.status === "pending" && active && !ap.pay.expired;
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
      <h1 className="h3" style={{ margin: 0 }}>{ap.name ? `${ap.name}, ` : ""}{ap.status === "cancelled" ? "esta cita está cancelada" : payDue ? "falta tu adelanto para confirmar la cita" : ap.pay?.expired && ap.pay.status === "pending" ? "se venció el tiempo para pagar" : ap.status === "pending" ? "tu cita está por confirmar" : ap.status === "confirmed" ? (future ? "te esperamos" : "esta cita ya pasó") : `estado: ${APPT_STATUS_LABEL[ap.status].toLowerCase()}`}</h1>
      <ul className="bk-sum-list" style={{ textAlign: "left", alignSelf: "stretch" }}>
        <li><IconCalendar size="sm" /><span><b>{cap(fmtWhen(ap.startsAt))}</b></span></li>
        <li><IconClock size="sm" /><span>{ap.typeName} · {fmtMinutes(ap.minutes)}</span></li>
        <li>{ap.agenda.modality === "presencial" ? <IconPin size="sm" /> : <IconVideo size="sm" />}<span>{where}</span></li>
      </ul>
      {payDue && ap.pay && <DepositPay code={code} pay={ap.pay} startsAt={ap.startsAt} onPaid={() => void load()} />}
      {ap.pay?.expired && ap.pay.status === "pending" && active && <p className="body muted">La hora quedó libre porque el pago con tarjeta no se completó en 30 minutos. Puedes reservar otra vez.</p>}
      {ap.pay?.status === "paid" && <p className="small" style={{ margin: 0 }}><IconCheck size="sm" /> Adelanto pagado: <b>{formatPrice(ap.pay.deposit, tenant.currency)}</b></p>}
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
      {(ap.status === "cancelled" || (ap.pay?.expired && ap.pay.status === "pending")) && agendaLive && <Link className="btn" href={bookPath(agendaLive)}>Reservar otra hora</Link>}
      {wa && <a className="textlink" href={wa} target="_blank" rel="noreferrer"><IconWhatsApp size="sm" /> ¿Quieres cambiar algo? Escríbenos</a>}
    </AppointmentShell>
  );
}

/**
 * Adelanto de la cita: tarjeta (Culqi de la marca, el monto lo pone el servidor) o Yape (manual: el equipo lo
 * marca como recibido en Pedidos o en Citas). Con ?pagar=1 (recién reservada con tarjeta) la ventana se abre sola.
 */
function DepositPay({ code, pay, startsAt, onPaid }: { code: string; pay: NonNullable<PublicAppointment["pay"]>; startsAt: string; onPaid: () => void }) {
  const { tenant, culqiKey } = useStore();
  const params = useSearchParams();
  const cur = tenant.currency;
  const yape = tenant.payments.methods.includes("yape") ? tenant.payments.yape : undefined;
  const card = tenant.payments.methods.includes("tarjeta") && !!culqiKey;
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const auto = useRef(false);

  const payCard = async () => {
    if (!culqiKey || !pay.payer) return;
    setError(null);
    const amountCents = Math.round(pay.deposit * 100);
    const [firstName, ...rest] = pay.payer.name.trim().split(/\s+/);
    let tkn: string;
    try {
      tkn = await openCulqiCheckout({
        publicKey: culqiKey, title: tenant.name, amountCents, email: pay.payer.email,
        firstName: firstName ?? "", lastName: rest.join(" "), color: cssToken("--primary"), textColor: cssToken("--on-primary"),
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos validar tu tarjeta.");
      return;
    }
    setPaying(true);
    try {
      const deviceId = await deviceFingerprint(culqiKey);
      let res = await chargeOrder(pay.orderId, tkn, deviceId);
      if (!res.ok && res.review) {
        const auth = await authenticate3DS({ publicKey: culqiKey, tokenId: tkn, amountCents, email: pay.payer.email });
        res = await chargeOrder(pay.orderId, tkn, deviceId, auth);
      }
      if (!res.ok) {
        setError(`${res.message || "Tu banco no aprobó el pago."} No se realizó ningún cobro.`);
        setPaying(false);
        return;
      }
      kickAlerts(); // correo de confirmación y aviso al equipo
      track("appointment_deposit_paid", { value: pay.deposit, currency: cur, payment_type: "tarjeta" });
      onPaid();
    } catch (e) {
      setError(e instanceof Error ? e.message : "No pudimos procesar tu pago.");
    }
    setPaying(false);
  };

  useEffect(() => {
    if (card) preloadCulqi();
    if (card && pay.method === "tarjeta" && params.get("pagar") === "1" && !auto.current) {
      auto.current = true;
      void payCard();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- una vez al abrir
  }, [card]);

  const wa = whatsappLink(tenant.whatsapp, `Hola ${tenant.name}, reservé la cita ${code} para el ${fmtWhen(startsAt)} y te envío la captura de mi Yape por ${formatPrice(pay.deposit, cur)}.`);
  const until = pay.deadline ? new Date(pay.deadline).toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit", timeZone: "America/Lima" }) : null;

  return (
    <div className="stack g3" style={{ alignSelf: "stretch", textAlign: "left" }}>
      <div className="note accent stack g2">
        <p className="small" style={{ margin: 0 }}><b>Adelanto para separar tu hora: {formatPrice(pay.deposit, cur)}</b></p>
        <p className="small" style={{ margin: 0 }}>
          {pay.method === "tarjeta" && until ? `Tu hora está separada hasta las ${until}. Si no se completa el pago, se libera.` : "Tu hora queda separada mientras confirmamos tu pago."}
        </p>
      </div>
      {card && (
        <button className="btn block" type="button" disabled={paying} onClick={() => void payCard()}>
          <IconLock size="sm" /> {paying ? "Procesando pago…" : `Pagar ${formatPrice(pay.deposit, cur)} con tarjeta`}
        </button>
      )}
      {card && culqiKey?.startsWith("pk_test_") && <p className="demo-note">Modo prueba de Culqi: no se cobra dinero real. Usa la tarjeta 4111 1111 1111 1111, vence 09/30, CVV 123.</p>}
      {error && <div className="alert" role="alert"><IconAlert /><span className="small">{error}</span></div>}
      {yape?.phone && (
        <div className="quote-card stack g2" style={{ padding: 16 }}>
          <p className="small" style={{ margin: 0 }}><b>{card ? "O paga con Yape" : "Paga con Yape"}</b></p>
          <p className="small" style={{ margin: 0 }}>Yapea {formatPrice(pay.deposit, cur)} al <b>{yape.phone}</b>{yape.holder ? ` (${yape.holder})` : ""} y mándanos la captura por WhatsApp. Cuando la veamos, confirmamos tu cita y te llega un correo.</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- QR de Yape de la marca */}
          {yape.qr && <img src={asset(tenant.slug, yape.qr)} alt={`QR de Yape de ${tenant.name}`} width={180} height={180} style={{ alignSelf: "center", borderRadius: 12, background: "#fff", border: "1px solid var(--border)" }} />}
          {wa && <a className="btn ghost" href={wa} target="_blank" rel="noreferrer" onClick={() => trackWhatsApp("cita", "pago_yape")}><IconWhatsApp size="sm" /> Enviar captura por WhatsApp</a>}
        </div>
      )}
      {!card && !yape?.phone && <p className="small muted">Te escribimos para coordinar el pago del adelanto.</p>}
    </div>
  );
}

/** Color de la marca (token CSS de la tienda) para pintar la ventana de Culqi. */
function cssToken(name: string): string | undefined {
  const el = document.querySelector(".store") ?? document.documentElement;
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  return /^#[0-9a-f]{3,8}$/i.test(v) ? v : undefined;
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
