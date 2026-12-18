"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useStore } from "@/components/StoreContext";
import { IconAlert, IconCalendar, IconCheck, IconClock, IconPin, IconVideo, IconWhatsApp } from "@/components/Icons";
import { track } from "@/lib/analytics";
import { formatPrice, whatsappLink } from "@/lib/format";
import { LEGAL_ROUTES } from "@/lib/legal";
import { fullAddress, publicLocales } from "@/lib/locales";
import {
  APPOINTMENT_ROUTE,
  MY_APPOINTMENTS_ROUTE, MODALITY_LABEL, addDays, bookableRange, fmtDay, fmtMinutes, fmtTime, fmtWhen, freeSlots, icsFile, limaMs, opensOn,
  type Busy, type PublicAgenda,
} from "@/lib/agendas";
import { bookAppointment, fetchBusy, type PayMethod } from "@/lib/db/appointments";
import { partyCode } from "@/lib/db/orders";
import { browserSiteBase } from "@/lib/basePath";

const digits = (s: string) => s.replace(/\D/g, "");
const PAGE = 14;

type Done = { code: string; status: "pending" | "confirmed"; startsAt: string; endsAt: string; token: string | null; name: string };

/**
 * Reservar una cita: tipo → día → hora libre → datos. Solo se muestran horas libres; la base revisa otra vez
 * al guardar (si alguien la tomó un segundo antes, avisa y se recargan las horas).
 */
export function BookingView({ agenda: a }: { agenda: PublicAgenda }) {
  const { tenant, catalog, source, culqiKey } = useStore();
  const params = useSearchParams();
  const router = useRouter();
  // Medios para el adelanto: los mismos del checkout (Yape con número; tarjeta solo con Culqi activo).
  const payMethods = (["yape", "tarjeta"] as PayMethod[]).filter((m) =>
    m === "yape" ? tenant.payments.methods.includes("yape") && !!tenant.payments.yape?.phone : tenant.payments.methods.includes("tarjeta") && source === "db" && !!culqiKey,
  );
  const local = a.localId ? publicLocales(tenant).find((l) => l.id === a.localId) : undefined;
  const product = useMemo(() => {
    const id = params.get("producto");
    const p = id ? catalog.products.find((x) => x.id === id) : undefined;
    return p ? { id: p.id, name: p.name } : undefined;
  }, [params, catalog]);

  const [typeId, setTypeId] = useState(() => {
    const t = params.get("tipo");
    return a.types.find((x) => x.id === t)?.id ?? a.types[0]?.id ?? "";
  });
  const type = a.types.find((t) => t.id === typeId) ?? a.types[0];
  const deposit = source === "db" ? (type?.deposit ?? 0) : 0;
  const [payMethod, setPayMethod] = useState<PayMethod>(payMethods[0] ?? "yape");

  // Hora actual (en el navegador: la página puede venir del caché).
  const [now, setNow] = useState<number | null>(null);
  const [busy, setBusy] = useState<Busy[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [date, setDate] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [page, setPage] = useState(0);

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [note, setNote] = useState("");
  const [consent, setConsent] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const slotsRef = useRef<HTMLDivElement>(null);

  const loadBusy = async () => {
    const t = Date.now();
    setNow(t);
    if (source !== "db") return setBusy([]);
    try {
      setBusy(await fetchBusy(tenant.slug, a.id, t, t + (a.daysAhead + 1) * 86400000));
      setLoadError(false);
    } catch {
      setLoadError(true);
      setBusy([]);
    }
  };

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lee las horas ocupadas al abrir
    void loadBusy();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- una vez al abrir
  }, [a.id]);

  const range = now ? bookableRange(a, now) : null;
  const days = useMemo(() => {
    if (!range) return [];
    const out: string[] = [];
    for (let d = range.first; d <= range.last && out.length < 366; d = addDays(d, 1)) out.push(d);
    return out;
  }, [range?.first, range?.last]); // eslint-disable-line react-hooks/exhaustive-deps

  const slotsOf = (d: string) => (now != null && busy && type ? freeSlots(a, type.minutes, d, busy, now) : []);
  const freeByDay = useMemo(() => new Map(days.map((d) => [d, slotsOf(d).length])), [days, busy, type?.id, now]); // eslint-disable-line react-hooks/exhaustive-deps
  const firstFree = days.find((d) => (freeByDay.get(d) ?? 0) > 0) ?? null;

  // Al cargar (o al cambiar de tipo), se elige el primer día con horas libres.
  useEffect(() => {
    if (!busy) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- elige un día por defecto cuando ya se sabe qué hay libre
    setDate((cur) => (cur && (freeByDay.get(cur) ?? 0) > 0 ? cur : firstFree));
    setSlot(null);
  }, [busy, typeId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!date) return;
    const i = days.indexOf(date);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- muestra la semana del día elegido
    if (i >= 0) setPage(Math.floor(i / PAGE));
  }, [date]); // eslint-disable-line react-hooks/exhaustive-deps

  const slots = date ? slotsOf(date) : [];
  const shownDays = days.slice(page * PAGE, page * PAGE + PAGE);
  const where = a.modality === "presencial" ? (local ? `${local.name} · ${fullAddress(local)}` : MODALITY_LABEL.presencial) : MODALITY_LABEL[a.modality];

  const pickSlot = (s: string) => {
    setSlot(s);
    requestAnimationFrame(() => formRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!date || !slot || !type) return;
    const er: Record<string, string> = {};
    if (name.trim().length < 3) er.name = "Escribe tu nombre.";
    if (digits(phone).length !== 9) er.phone = "Escribe un celular de 9 dígitos.";
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) er.email = "Escribe tu correo: ahí te llega la confirmación.";
    if (!consent) er.consent = "Para reservar necesitamos tu autorización.";
    setErrors(er);
    if (Object.keys(er).length) {
      document.getElementById(`b-${Object.keys(er)[0]}`)?.focus();
      return;
    }
    const startsAt = new Date(limaMs(date, slot)).toISOString();
    const first = name.trim().split(" ")[0];
    setSendError(null);
    let result: Done;
    if (source === "db") {
      setSending(true);
      try {
        const r = await bookAppointment(tenant.slug, {
          agenda_id: a.id,
          type_id: type.id,
          starts_at: startsAt,
          customer: { name: name.trim(), phone: phone.trim(), email: email.trim() },
          note: note.trim(),
          ...(product ? { product } : {}),
          consent: { data: true, marketing, at: new Date().toISOString() },
          ...(deposit > 0 ? { pay_method: payMethod } : {}),
        });
        if (r.deposit > 0) {
          // Con adelanto, se paga en el link de la cita (ahí también queda para volver a pagar si algo falla).
          track("book_appointment", { channel: "web", agenda: a.name, appointment_type: type.name, deposit: r.deposit, payment_type: r.payMethod ?? "", ...(product ? { item_id: product.id } : {}) });
          router.push(`${APPOINTMENT_ROUTE}/${r.token}${r.payMethod === "tarjeta" ? "?pagar=1" : ""}`);
          return;
        }
        result = { code: partyCode(r.number, { kind: "appointment" }), status: r.status === "pending" ? "pending" : "confirmed", startsAt: r.startsAt, endsAt: r.endsAt, token: r.token, name: first };
      } catch (err) {
        setSending(false);
        const msg = err instanceof Error ? err.message : "";
        setSendError(msg && !/fetch|network/i.test(msg) ? msg : "No pudimos reservar. Revisa tu conexión e inténtalo otra vez.");
        if (/ocupar|disponible|horario/i.test(msg)) {
          setSlot(null);
          void loadBusy();
        }
        return;
      }
      setSending(false);
    } else {
      // Sin base (demo): la reserva queda solo en este navegador.
      const n = Number(localStorage.getItem(`appt:${tenant.slug}`) || "0") + 1;
      localStorage.setItem(`appt:${tenant.slug}`, String(n));
      const end = new Date(Date.parse(startsAt) + type.minutes * 60000).toISOString();
      result = { code: partyCode(n, { kind: "appointment" }), status: a.autoConfirm ? "confirmed" : "pending", startsAt, endsAt: end, token: null, name: first };
    }
    track("book_appointment", { channel: "web", agenda: a.name, appointment_type: type.name, ...(product ? { item_id: product.id } : {}) });
    setDone(result);
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const downloadIcs = (d: Done) => {
    const ics = icsFile({
      uid: `${d.code}@${tenant.slug}`,
      start: d.startsAt,
      end: d.endsAt,
      title: `${type?.name ?? "Cita"} · ${tenant.name}`,
      location: a.modality === "presencial" && local ? fullAddress(local) : MODALITY_LABEL[a.modality],
      description: `Cita ${d.code} con ${tenant.name}.`,
      url: d.token ? `${browserSiteBase()}${APPOINTMENT_ROUTE}/${d.token}` : undefined,
    });
    const url = URL.createObjectURL(new Blob([ics], { type: "text/calendar;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `cita-${d.code}.ics`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  if (done) {
    const wa = whatsappLink(local?.whatsapp || tenant.whatsapp, `Hola ${tenant.name}, reservé la cita ${done.code} para el ${fmtWhen(done.startsAt)}.`);
    return (
      <div className="wrap bk-done" style={{ paddingBlock: "48px 96px" }}>
        <div className="quote-card stack g4" role="status" style={{ alignItems: "center", textAlign: "center", maxWidth: 560, marginInline: "auto" }}>
          <span className="quote-ok"><IconCheck style={{ width: 26, height: 26 }} /></span>
          <p className="eyebrow">Cita N.º {done.code}</p>
          <h1 className="h3" style={{ margin: 0 }}>{done.status === "confirmed" ? `¡Listo, ${done.name}! Tu cita está confirmada.` : `¡Gracias, ${done.name}! Recibimos tu reserva.`}</h1>
          <p className="body"><b>{cap(fmtWhen(done.startsAt))}</b><br />{type?.name} · {type ? fmtMinutes(type.minutes) : ""}<br />{where}</p>
          <p className="small muted">
            {done.status === "confirmed"
              ? `Te enviamos la confirmación a ${email.trim()}${a.modality === "video" ? " con el link de la videollamada" : ""}. Un día antes te recordamos.`
              : `Te confirmamos la hora por WhatsApp o por correo (${email.trim()}) lo antes posible.`}
          </p>
          <div className="row g3 wrap-row" style={{ justifyContent: "center" }}>
            <button className="btn" type="button" onClick={() => downloadIcs(done)}><IconCalendar size="sm" /> Agregar a mi calendario</button>
            {done.token && <Link className="btn ghost" href={`${APPOINTMENT_ROUTE}/${done.token}`}>Ver o cancelar mi cita</Link>}
          </div>
          {wa && <a className="textlink" href={wa} target="_blank" rel="noreferrer"><IconWhatsApp size="sm" /> ¿Alguna duda? Escríbenos</a>}
        </div>
      </div>
    );
  }

  const fieldCls = (k: string) => `field ${errors[k] ? "error" : ""}`;
  const err = (k: string) => (errors[k] ? <p className="err-msg" id={`b-${k}-err`}>{errors[k]}</p> : null);
  const aria = (k: string) => ({ id: `b-${k}`, "aria-invalid": !!errors[k] || undefined, "aria-describedby": errors[k] ? `b-${k}-err` : undefined });

  return (
    <div className="wrap" style={{ paddingBlock: "40px 96px" }}>
      {local && <p className="small" style={{ marginBottom: 20 }}><Link className="link" href="/locales">← {local.name}</Link></p>}
      <div className="bk-layout">
        <div className="stack g6">
          <header className="stack g3">
            <p className="eyebrow">Reserva tu cita</p>
            <h1 className="h1">{a.name}</h1>
            {a.description && <p className="body muted" style={{ whiteSpace: "pre-line" }}>{a.description}</p>}
            <p className="bk-where">{a.modality === "presencial" ? <IconPin size="sm" /> : a.modality === "video" ? <IconVideo size="sm" /> : <IconWhatsApp size="sm" />}<span>{where}</span></p>
            {product && <p className="small">Sobre: <b>{product.name}</b></p>}
            <p className="small"><Link className="link" href={MY_APPOINTMENTS_ROUTE}>¿Ya reservaste? Busca tu cita con tu correo</Link></p>
          </header>

          {a.types.length > 1 && (
            <section className="stack g3" aria-labelledby="bk-type">
              <h2 className="h4" id="bk-type">1. ¿Qué tipo de cita?</h2>
              <div className="stack g2" role="radiogroup" aria-labelledby="bk-type">
                {a.types.map((t) => (
                  <button key={t.id} type="button" role="radio" aria-checked={t.id === type?.id} className={`opt ${t.id === type?.id ? "on" : ""}`} onClick={() => setTypeId(t.id)}>
                    <span className={`radio ${t.id === type?.id ? "on" : ""}`} aria-hidden="true" />
                    <span className="grow stack">
                      <b>{t.name}</b>
                      <span className="small muted">{fmtMinutes(t.minutes)}{t.price ? ` · ${formatPrice(t.price, tenant.currency)}` : ""}{t.description ? ` · ${t.description}` : ""}</span>
                    </span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="stack g3" aria-labelledby="bk-day">
            <div className="row between g3">
              <h2 className="h4" id="bk-day">{a.types.length > 1 ? "2. " : "1. "}Elige el día</h2>
              {days.length > PAGE && (
                <div className="row g2">
                  <button className="btn ghost sm" type="button" disabled={page === 0} onClick={() => setPage((p) => p - 1)} aria-label="Días anteriores">‹</button>
                  <button className="btn ghost sm" type="button" disabled={(page + 1) * PAGE >= days.length} onClick={() => setPage((p) => p + 1)} aria-label="Días siguientes">›</button>
                </div>
              )}
            </div>
            {!busy ? (
              <p className="small muted">Buscando horas libres…</p>
            ) : (
              <div className="bk-days" role="radiogroup" aria-label="Día de la cita">
                {shownDays.map((d) => {
                  const free = freeByDay.get(d) ?? 0;
                  const open = opensOn(a, d);
                  const dt = new Date(`${d}T12:00:00Z`);
                  const wd = dt.toLocaleDateString("es-PE", { weekday: "short", timeZone: "UTC" }).replace(".", "");
                  const mo = dt.toLocaleDateString("es-PE", { month: "short", timeZone: "UTC" }).replace(".", "");
                  return (
                    <button
                      key={d}
                      type="button"
                      role="radio"
                      aria-checked={d === date}
                      aria-label={`${fmtDay(d)}${free ? `, ${free} ${free === 1 ? "hora libre" : "horas libres"}` : open ? ", sin horas libres" : ", no hay atención"}`}
                      disabled={!free}
                      className={`bk-day ${d === date ? "on" : ""}`}
                      onClick={() => { setDate(d); setSlot(null); requestAnimationFrame(() => slotsRef.current?.focus()); }}
                    >
                      <span className="bk-wd">{wd}</span>
                      <span className="bk-dn">{Number(d.slice(8))}</span>
                      <span className="bk-mo">{mo}</span>
                    </button>
                  );
                })}
              </div>
            )}
            {busy && !firstFree && <div className="note"><IconAlert size="sm" /><span>No quedan horas libres por ahora. Escríbenos y buscamos una.</span></div>}
            {loadError && <p className="small muted" role="alert">No pudimos revisar las horas ocupadas: al reservar te confirmamos si sigue libre.</p>}
          </section>

          {date && (
            <section className="stack g3" aria-labelledby="bk-time">
              <h2 className="h4" id="bk-time">{a.types.length > 1 ? "3. " : "2. "}Elige la hora <span className="small muted" style={{ fontWeight: 500 }}>· {fmtDay(date)}</span></h2>
              <div className="bk-slots" role="radiogroup" aria-labelledby="bk-time" tabIndex={-1} ref={slotsRef}>
                {slots.map((s) => (
                  <button key={s} type="button" role="radio" aria-checked={s === slot} className={`chip bk-slot ${s === slot ? "on" : ""}`} onClick={() => pickSlot(s)}>{fmtTime(s)}</button>
                ))}
              </div>
              <p className="small muted"><IconClock size="sm" /> Hora de Lima. La cita dura {type ? fmtMinutes(type.minutes) : ""}.</p>
            </section>
          )}

          {date && slot && (
            <form ref={formRef} className="quote-card stack g4" onSubmit={submit} noValidate aria-labelledby="bk-form" style={{ scrollMarginTop: 90 }}>
              <h2 className="h4" id="bk-form">{a.types.length > 1 ? "4. " : "3. "}Tus datos</h2>
              <div className={fieldCls("name")}><label htmlFor="b-name">Nombre</label><input className="input" autoComplete="name" placeholder="Nombre y apellido" value={name} onChange={(e) => setName(e.target.value)} {...aria("name")} />{err("name")}</div>
              <div className="grid2">
                <div className={fieldCls("phone")}><label htmlFor="b-phone">Celular (WhatsApp)</label><input className="input" type="tel" inputMode="numeric" autoComplete="tel" placeholder="9XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)} {...aria("phone")} />{err("phone")}</div>
                <div className={fieldCls("email")}><label htmlFor="b-email">Correo</label><input className="input" type="email" autoComplete="email" placeholder="tucorreo@ejemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} {...aria("email")} />{err("email")}</div>
              </div>
              <div className="field"><label htmlFor="b-note">¿Algo que debamos saber? <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label><textarea id="b-note" className="textarea" maxLength={1500} value={note} onChange={(e) => setNote(e.target.value)} /></div>
              <div className={fieldCls("consent")}>
                <label className="quote-check">
                  <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} {...aria("consent")} />
                  <span className="small">Autorizo a {tenant.name} a usar mis datos para gestionar esta cita, según su <Link className="link" href={LEGAL_ROUTES.privacy} target="_blank">Política de privacidad</Link>.</span>
                </label>
                {err("consent")}
              </div>
              <label className="quote-check">
                <input type="checkbox" checked={marketing} onChange={(e) => setMarketing(e.target.checked)} />
                <span className="small">Quiero recibir novedades y promociones de {tenant.name} (opcional).</span>
              </label>
              {deposit > 0 && (
                <fieldset className="stack g2" style={{ border: 0, padding: 0, margin: 0 }}>
                  <legend className="h4" style={{ marginBottom: 8 }}>Adelanto para separar tu hora: {formatPrice(deposit, tenant.currency)}</legend>
                  {payMethods.length > 1 && (
                    <div className="stack g2" role="radiogroup" aria-label="¿Cómo pagas el adelanto?">
                      {payMethods.map((m) => (
                        <button key={m} type="button" role="radio" aria-checked={m === payMethod} className={`opt ${m === payMethod ? "on" : ""}`} onClick={() => setPayMethod(m)}>
                          <span className={`radio ${m === payMethod ? "on" : ""}`} aria-hidden="true" />
                          <span className="grow stack">
                            <b>{m === "yape" ? "Yape" : "Tarjeta de crédito o débito"}</b>
                            <span className="small muted">{m === "yape" ? "Yapeas y nos mandas la captura. Confirmamos tu cita al verla." : "Pagas al toque y tu cita queda lista."}</span>
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                  <p className="small muted">
                    {payMethods.length === 0
                      ? "Te escribimos para coordinar el pago del adelanto."
                      : payMethod === "tarjeta"
                        ? "Al reservar se abre la ventana segura de Culqi. Separamos la hora 30 minutos mientras pagas."
                        : `Al reservar te mostramos el número de Yape${tenant.payments.yape?.holder ? ` (${tenant.payments.yape.holder})` : ""}. La hora queda separada hasta que confirmemos tu pago.`}
                  </p>
                </fieldset>
              )}
              {sendError && <div className="alert" role="alert"><IconAlert /><span className="small">{sendError}</span></div>}
              <button className="btn block" type="submit" disabled={sending}>{sending ? "Reservando…" : deposit > 0 && payMethod === "tarjeta" && payMethods.includes("tarjeta") ? `Reservar y pagar ${formatPrice(deposit, tenant.currency)}` : `Reservar ${fmtDay(date)}, ${fmtTime(slot)}`}</button>
              <p className="small muted" style={{ textAlign: "center" }}>{deposit > 0 ? "Tu cita se confirma cuando recibimos el adelanto." : a.autoConfirm ? "La cita queda confirmada al reservar." : "Te confirmamos la hora lo antes posible."}</p>
            </form>
          )}
        </div>

        <aside className="bk-sum quote-card stack g3" aria-label="Resumen de tu cita">
          <p className="eyebrow">Tu cita</p>
          <p className="h4" style={{ margin: 0 }}>{type?.name}</p>
          <ul className="bk-sum-list">
            <li><IconClock size="sm" /><span>{type ? fmtMinutes(type.minutes) : ""}{type?.price ? ` · ${formatPrice(type.price, tenant.currency)}` : ""}</span></li>
            <li><IconCalendar size="sm" /><span>{date && slot ? cap(`${fmtDay(date)}, ${fmtTime(slot)}`) : date ? cap(fmtDay(date)) : "Elige día y hora"}</span></li>
            <li>{a.modality === "presencial" ? <IconPin size="sm" /> : <IconVideo size="sm" />}<span>{where}</span></li>
            {deposit > 0 && <li><IconCheck size="sm" /><span>Adelanto para separar: <b>{formatPrice(deposit, tenant.currency)}</b></span></li>}
          </ul>
        </aside>
      </div>
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
