"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { AdminPage, DemoNote, Switch } from "../AdminPage";
import { useAdmin } from "../AdminContext";
import { useRole } from "../useRole";
import { HelpLink } from "../HelpLink";
import { AIPlus, AITrash, AIWhatsApp } from "../AdminIcons";
import { useTenantUsage } from "../SubscriptionPanel";
import { ClosuresEditor, WeekHoursEditor } from "../WeekHoursEditor";
import { useCitas, type AgendaDraft, type Appt } from "../useCitas";
import { waTo } from "./OrderView";
import { calendarFeedPath } from "@/app/admin/citas-actions";
import { PLAN_LABEL } from "@/lib/plans";
import { isManager } from "@/lib/team/roles";
import { fullAddress, localesOf } from "@/lib/locales";
import { partyCode } from "@/lib/db/orders";
import { formatPrice } from "@/lib/format";
import { AiTip } from "../ai/AiTip";
import {
  APPT_STATUS_LABEL, BOOK_ROUTE, MODALITY_LABEL, agendaProblems, fmtDay, fmtMinutes, fmtTime, fmtWhen, limaDate, limaTime, newAgenda,
  type Agenda, type AgendaType, type AppointmentStatus, type Modality,
} from "@/lib/agendas";
import { withBase } from "@/lib/basePath";

type Tab = "agenda" | "agendas";
type Filter = "next" | "pending" | "past" | "cancelled";
const FILTERS: [Filter, string][] = [["next", "Próximas"], ["pending", "Por confirmar"], ["past", "Pasadas"], ["cancelled", "Canceladas"]];
const ST_CLASS: Record<AppointmentStatus, string> = { pending: "nuevo", confirmed: "prep", done: "entregado", no_show: "cancelado", cancelled: "cancelado" };

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const code = (a: Appt) => (a.number != null ? partyCode(a.number, { kind: "appointment" }) : "");

/** Admin › Citas: la agenda del día a día (confirmar, cancelar, asistió) y las agendas donde se reserva. */
export function CitasAdminView() {
  const { bundle, toast } = useAdmin();
  const role = useRole();
  const manager = isManager(role);
  const c = useCitas();
  const [tab, setTab] = useState<Tab>("agenda");
  const [focus, setFocus] = useState<string | null>(null);

  // ?tab=agendas y ?cita=R-0007 (desde Pedidos o Productos).
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- lee la dirección una vez
    if (q.get("tab") === "agendas") setTab("agendas");
    setFocus(q.get("cita"));
  }, []);

  const top = manager && tab === "agenda" && c.agendas && c.agendas.length === 0 ? <button className="a-btn primary sm" type="button" onClick={() => setTab("agendas")}>Crear agenda</button> : null;

  return (
    <AdminPage title="Citas" topRight={top}>
      <div className="stack g1">
        <h1 className="a-h1">Citas</h1>
        <p className="a-sub">Tus clientes reservan solos en la tienda, viendo solo las horas libres. Aquí confirmas, cancelas y marcas quién vino.</p>
      </div>
      {manager && <div className="ai-tips" style={{ marginTop: 12 }}><AiTip kind="agenda" label="Cómo llenar mi agenda" what="Tu Asesor IA mira tus citas de los últimos meses y las próximas, y te da ideas concretas para llenar los huecos, con un mensaje listo para invitar a tus clientes." /></div>}
      {c.missing && <div className="a-banner warn" role="alert" style={{ marginTop: 16 }}><span>Falta activar las citas en la base: corre la migración <b>0033_appointments.sql</b> en Supabase.</span></div>}
      {c.error && <div className="a-banner warn" role="alert" style={{ marginTop: 16 }}><span>{c.error}</span></div>}

      {manager && (
        <div className="a-seg a-tabs" role="tablist" aria-label="Secciones de citas" style={{ marginTop: 16 }}>
          {([["agenda", "Agenda"], ["agendas", "Agendas"]] as [Tab, string][]).map(([id, label]) => (
            <button key={id} id={`ct-tab-${id}`} type="button" role="tab" className={tab === id ? "on" : ""} aria-selected={tab === id} aria-controls={`ct-panel-${id}`} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
      )}

      <div role="tabpanel" id="ct-panel-agenda" aria-labelledby="ct-tab-agenda" hidden={tab !== "agenda"} style={{ marginTop: 16 }}>
        {tab === "agenda" && <AgendaList citas={c} focus={focus} onCreate={manager ? () => setTab("agendas") : undefined} />}
      </div>
      {manager && (
        <div role="tabpanel" id="ct-panel-agendas" aria-labelledby="ct-tab-agendas" hidden={tab !== "agendas"} style={{ marginTop: 16 }}>
          {tab === "agendas" && <AgendasEditor citas={c} host={hostOf(bundle.tenant.domain)} toast={toast} />}
        </div>
      )}
      {c.demo && <div style={{ marginTop: 16 }}><DemoNote>Agendas y citas de ejemplo: se guardan en este navegador.</DemoNote></div>}
    </AdminPage>
  );
}

const hostOf = (domain: string | undefined) => (domain && !domain.startsWith("[") ? domain : "tutienda.com");

// ─────────── Agenda (las citas) ───────────

function AgendaList({ citas: c, focus, onCreate }: { citas: ReturnType<typeof useCitas>; focus: string | null; onCreate?: () => void }) {
  const { bundle, toast } = useAdmin();
  const [filter, setFilter] = useState<Filter>("next");
  const [agendaId, setAgendaId] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [now, setNow] = useState<number | null>(null);
  const focused = useRef<HTMLLIElement>(null);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la hora se toma en el navegador
    setNow(Date.now());
  }, []);
  useEffect(() => {
    if (focus && c.appts) requestAnimationFrame(() => focused.current?.scrollIntoView({ block: "center" }));
  }, [focus, c.appts]);

  const names = useMemo(() => new Map((c.agendas ?? []).map((a) => [a.id, a])), [c.agendas]);
  const list = useMemo(() => {
    if (!c.appts || now == null) return [];
    const today = limaDate(now);
    return c.appts
      .filter((a) => !agendaId || a.agendaId === agendaId)
      .filter((a) => {
        const end = Date.parse(a.endsAt);
        if (filter === "cancelled") return a.status === "cancelled";
        if (filter === "pending") return a.status === "pending";
        if (filter === "past") return a.status !== "cancelled" && end < now;
        return a.status !== "cancelled" && limaDate(Date.parse(a.startsAt)) >= today && (end >= now || a.status === "pending" || a.status === "confirmed");
      })
      .sort((x, y) => (filter === "past" || filter === "cancelled" ? y.startsAt.localeCompare(x.startsAt) : x.startsAt.localeCompare(y.startsAt)));
  }, [c.appts, filter, agendaId, now]);
  const byDay = useMemo(() => {
    const m = new Map<string, Appt[]>();
    for (const a of list) {
      const d = limaDate(Date.parse(a.startsAt));
      m.set(d, [...(m.get(d) ?? []), a]);
    }
    return [...m];
  }, [list]);
  const pending = (c.appts ?? []).filter((a) => a.status === "pending" && now != null && Date.parse(a.endsAt) >= now).length;

  const act = async (a: Appt, status: AppointmentStatus, msg: string) => {
    if (status === "cancelled" && !window.confirm(`¿Cancelar la cita de ${a.customer.name} (${fmtWhen(a.startsAt)})? Le avisamos por correo y la hora queda libre.`)) return;
    setBusy(a.id);
    const e = await c.setStatus(a, status);
    setBusy(null);
    toast(e ?? msg);
  };

  const markPaid = async (a: Appt) => {
    if (!window.confirm(`¿Recibiste el adelanto de ${formatPrice(a.deposit, bundle.tenant.currency)} de ${a.customer.name}? La cita se confirma y le avisamos por correo.`)) return;
    setBusy(a.id);
    const e = await c.markDepositPaid(a);
    setBusy(null);
    toast(e ?? "Adelanto recibido: la cita quedó confirmada");
  };

  if (!c.appts || !c.agendas) return <p className="a-cap">Cargando…</p>;
  if (!c.agendas.length && !c.appts.length) {
    return (
      <section className="a-card stack g3">
        <h2 className="a-h2">Aún no tienes agendas</h2>
        <p className="a-cap">Una agenda es tu horario de citas: en un local de Tiendas físicas o virtual (videollamada o llamada). Crea una y comparte su link, o ponla en un local o en un producto.</p>
        {onCreate && <button className="a-btn primary" type="button" style={{ alignSelf: "flex-start" }} onClick={onCreate}><AIPlus size="sm" /> Crear mi primera agenda</button>}
      </section>
    );
  }

  return (
    <div className="stack g4">
      <div className="row between g3" style={{ flexWrap: "wrap" }}>
        <div className="a-seg" role="radiogroup" aria-label="Mostrar" style={{ maxWidth: "100%", overflowX: "auto" }}>
          {FILTERS.map(([k, l]) => (
            <button key={k} type="button" role="radio" aria-checked={filter === k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l}{k === "pending" && pending ? ` (${pending})` : ""}</button>
          ))}
        </div>
        {c.agendas.length > 1 && (
          <select className="a-input" aria-label="Agenda" value={agendaId} onChange={(e) => setAgendaId(e.target.value)} style={{ width: "auto", minWidth: 200 }}>
            <option value="">Todas las agendas</option>
            {c.agendas.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select>
        )}
      </div>
      {!byDay.length && <p className="a-cap">{filter === "next" ? "No hay citas próximas." : filter === "pending" ? "No hay citas por confirmar." : filter === "past" ? "No hay citas pasadas en los últimos 45 días." : "No hay citas canceladas."}</p>}
      {byDay.map(([day, items]) => (
        <section key={day} className="a-card stack g3" aria-label={cap(fmtDay(day))}>
          <h2 className="a-h2">{cap(fmtDay(day))}{now != null && day === limaDate(now) ? " · hoy" : ""} <span className="a-cap">({items.length})</span></h2>
          <ul className="ct-list">
            {items.map((a) => {
              const ag = names.get(a.agendaId);
              const past = now != null && Date.parse(a.endsAt) < now;
              const first = a.customer.name.split(" ")[0] ?? "";
              const msg = waMessage(a, ag, { brand: bundle.tenant.name, first, past, locales: localesOf(bundle.tenant).items, host: hostOf(bundle.tenant.domain) });
              const wa = waTo(a.customer.phone, msg.text);
              const k = code(a);
              const isFocus = !!focus && focus === k;
              return (
                <li key={a.id} className={`ct-item ${isFocus ? "focus" : ""}`} ref={isFocus ? focused : undefined}>
                  <div className="ct-time"><b>{fmtTime(limaTime(Date.parse(a.startsAt)))}</b><span className="a-cap">{fmtMinutes(a.minutes)}</span></div>
                  <div className="grow stack g1" style={{ minWidth: 0 }}>
                    <div className="row g2" style={{ flexWrap: "wrap" }}>
                      <b>{a.customer.name}</b>
                      <span className={`st ${ST_CLASS[a.status]}`}>{APPT_STATUS_LABEL[a.status]}{a.status === "cancelled" && a.cancelledBy ? ` (${a.cancelledBy})` : ""}</span>
                      {a.deposit > 0 && (
                        <span className={`st ${a.payStatus === "paid" ? "pagado" : a.payStatus === "refunded" ? "devuelto" : "pend"}`}>
                          {a.payStatus === "paid" ? "Adelanto pagado" : a.payStatus === "refunded" ? "Adelanto devuelto" : `Falta adelanto${a.payMethod === "yape" ? " (Yape)" : a.payMethod === "tarjeta" ? " (tarjeta)" : ""}`} · {formatPrice(a.deposit, bundle.tenant.currency)}
                        </span>
                      )}
                    </div>
                    <span className="a-cap">{[a.typeName, ag ? `${ag.name} · ${MODALITY_LABEL[ag.modality]}` : "", a.product].filter(Boolean).join(" · ")}</span>
                    <span className="a-cap">{[a.customer.phone, a.customer.email].filter(Boolean).join(" · ")}{k ? <> · <Link href={`/admin/pedidos/${k}`}>{k}</Link></> : null}</span>
                    {a.note && <p className="a-cap" style={{ whiteSpace: "pre-wrap", color: "var(--a-text)" }}>«{a.note}»</p>}
                  </div>
                  <div className="row g2 ct-actions">
                    {a.deposit > 0 && a.payStatus === "pending" && (a.status === "pending" || a.status === "confirmed") && (
                      <button className="a-btn primary sm" type="button" disabled={busy === a.id} onClick={() => void markPaid(a)}>Adelanto recibido</button>
                    )}
                    {a.status === "pending" && !past && <button className="a-btn primary sm" type="button" disabled={busy === a.id} onClick={() => void act(a, "confirmed", "Cita confirmada: le avisamos por correo")}>Confirmar</button>}
                    {(a.status === "confirmed" || a.status === "pending") && past && (
                      <>
                        <button className="a-btn sm" type="button" disabled={busy === a.id} onClick={() => void act(a, "done", "Marcada: asistió")}>Asistió</button>
                        <button className="a-btn ghost sm" type="button" disabled={busy === a.id} onClick={() => void act(a, "no_show", "Marcada: no vino")}>No vino</button>
                      </>
                    )}
                    {(a.status === "done" || a.status === "no_show") && <button className="a-btn ghost sm" type="button" disabled={busy === a.id} onClick={() => void act(a, "confirmed", "Cita vuelta a «Confirmada»")}>Deshacer</button>}
                    {wa && <a className="a-btn wa sm" href={wa} target="_blank" rel="noreferrer" title={`Abre WhatsApp con el mensaje listo: ${msg.label.toLowerCase()}`} aria-label={`WhatsApp a ${a.customer.name}: ${msg.label}`}><AIWhatsApp /> {msg.label}</a>}
                    {(a.status === "pending" || a.status === "confirmed") && !past && <button className="a-btn ghost danger sm" type="button" disabled={busy === a.id} onClick={() => void act(a, "cancelled", "Cita cancelada: le avisamos por correo")}>Cancelar</button>}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}

// ─────────── Agendas (dónde se reserva) ───────────

const STEPS = [10, 15, 20, 30, 45, 60, 90, 120];
const BUFFERS = [0, 5, 10, 15, 30, 60];
const NOTICE = [[0, "Sin anticipación"], [1, "1 hora"], [2, "2 horas"], [4, "4 horas"], [12, "12 horas"], [24, "1 día"], [48, "2 días"], [72, "3 días"]] as const;
const AHEAD = [7, 14, 30, 60, 90, 180];
const DURATIONS = [15, 20, 30, 45, 60, 90, 120, 180, 240];

/**
 * Mensaje armado para WhatsApp según el estado de la cita (el equipo lo revisa antes de enviarlo):
 * por confirmar → pedir confirmación; confirmada → recordatorio con dirección o link; cancelada o no vino → link para
 * reservar otra hora; atendida → gracias.
 */
function waMessage(a: Appt, ag: Agenda | undefined, o: { brand: string; first: string; past: boolean; locales: ReturnType<typeof localesOf>["items"]; host: string }): { label: string; text: string } {
  const when = fmtWhen(a.startsAt);
  const what = a.typeName ? ` (${a.typeName})` : "";
  const local = ag?.localId ? o.locales.find((l) => l.id === ag.localId) : undefined;
  const where = ag?.modality === "presencial"
    ? local ? `Te esperamos en ${local.name}: ${fullAddress(local)}.` : ""
    : ag?.modality === "video" ? (ag.videoLink ? `Entras a la videollamada aquí: ${ag.videoLink}` : "Te mandamos el link de la videollamada por aquí.") : "Te llamamos a este número.";
  const book = `https://${o.host}${BOOK_ROUTE}${ag ? `/${ag.id}` : ""}`;
  const hi = `Hola ${o.first}, te escribimos de ${o.brand}.`;
  if (a.status === "cancelled") return { label: "Ofrecer otra hora", text: `${hi} Tu cita del ${when} quedó cancelada. Si quieres otra hora, la eliges aquí: ${book}` };
  if (a.status === "no_show") return { label: "Ofrecer otra hora", text: `${hi} Te esperamos en tu cita del ${when}. ¿Todo bien? Si quieres, eliges otra hora aquí: ${book}` };
  if (a.status === "done") return { label: "Agradecer", text: `${hi} ¡Gracias por venir! Cualquier cosa que necesites, nos escribes por aquí.` };
  if (o.past) return { label: "Escribir", text: `${hi} Te escribimos por tu cita del ${when}.` };
  if (a.status === "pending" && a.deposit > 0 && a.payStatus === "pending") {
    return { label: "Pedir el adelanto", text: `${hi} Separamos tu cita del ${when}${what}. Para confirmarla falta el adelanto de S/ ${a.deposit.toFixed(2)}: puedes pagarlo con Yape y mandarnos la captura por aquí.` };
  }
  if (a.status === "pending") return { label: "Pedir confirmación", text: `${hi} Recibimos tu reserva para el ${when}${what}. ¿Nos confirmas que vienes? ${where}`.trim() };
  return { label: "Recordar", text: `${hi} Te recordamos tu cita: ${when}${what}. ${where}`.trim() };
}

/** Link del calendario (.ics) para ver las citas en Google Calendar, sin conectar la cuenta de Google. */
function CalendarFeed({ host, toast }: { host: string; toast: (m: string) => void }) {
  const [url, setUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const show = async () => {
    setBusy(true);
    setError(null);
    const r = await calendarFeedPath().catch(() => ({ ok: false as const, error: "No se pudo generar el link." }));
    setBusy(false);
    if (r.ok) setUrl(`https://${host}${withBase(r.path)}`);
    else setError(r.error === "Sin acceso." ? "Disponible con la tienda conectada a la base." : r.error);
  };
  return (
    <div className="loc-a-item stack g2" style={{ background: "var(--a-sunken)", padding: 14, borderRadius: 10 }}>
      <div className="row between g3" style={{ flexWrap: "wrap" }}>
        <b>Tus citas en Google Calendar</b>
        <HelpLink title="Ver tus citas en Google Calendar" label="¿Cómo lo agrego?">
          <p>1. Copia el link de tu calendario de citas.</p>
          <p>2. En la computadora, abre <b>calendar.google.com</b> › a la izquierda, junto a «Otros calendarios», toca <b>+</b> › <b>Desde URL</b>.</p>
          <p>3. Pega el link y toca <b>Agregar calendario</b>. Desde ese momento lo ves también en el celular.</p>
          <p>Google lo actualiza solo cada algunas horas: para lo último, mira Admin › Citas o escribe /citas en Telegram. Las citas por confirmar salen como «Por confirmar».</p>
          <p>El link es privado: no lo compartas fuera del equipo, porque muestra los datos de tus clientes.</p>
        </HelpLink>
      </div>
      <p className="a-cap">Suscríbete desde Google Calendar (o el calendario del iPhone) y tus citas aparecen solas, de todas tus agendas.</p>
      {url ? (
        <>
          <code className="a-cap" style={{ wordBreak: "break-all" }}>{url}</code>
          <div className="row g2" style={{ flexWrap: "wrap" }}>
            <button className="a-btn sm" type="button" onClick={() => { void navigator.clipboard?.writeText(url); toast("Link del calendario copiado"); }}>Copiar link</button>
            <a className="a-btn ghost sm" href="https://calendar.google.com/calendar/u/0/r/settings/addbyurl" target="_blank" rel="noreferrer">Abrir Google Calendar</a>
          </div>
        </>
      ) : (
        <div className="row g2"><button className="a-btn sm" type="button" disabled={busy} onClick={() => void show()}>{busy ? "Generando…" : "Mostrar link del calendario"}</button></div>
      )}
      {error && <p className="a-cap" style={{ color: "var(--a-red)" }}>{error}</p>}
    </div>
  );
}

/** Links para Instagram y Google: van a /reservar (con una agenda, directo a su calendario) y marcan la fuente en Analytics. */
const LINK_SOURCES = [
  { key: "instagram", label: "Instagram", utm: "utm_source=instagram&utm_medium=social&utm_campaign=reservas" },
  { key: "google", label: "Google", utm: "utm_source=google&utm_medium=organic&utm_campaign=perfil_empresa_reservas" },
] as const;

function BookingLinks({ host, toast }: { host: string; toast: (m: string) => void }) {
  const base = `https://${host}${BOOK_ROUTE}`;
  const copy = (text: string, what: string) => { void navigator.clipboard?.writeText(text); toast(`Link ${what} copiado`); };
  return (
    <div className="loc-a-item stack g2" style={{ background: "var(--a-sunken)", padding: 14, borderRadius: 10 }}>
      <div className="row between g3" style={{ flexWrap: "wrap" }}>
        <b>Tu link de reservas</b>
        <HelpLink title="¿Dónde pego mi link de reservas?" label="¿Dónde lo pego?">
          <p><b>Instagram:</b> Editar perfil › Enlaces › Agregar enlace externo. Pega el link «para Instagram» y ponle de título «Reserva tu cita».</p>
          <p><b>Google (Perfil de Empresa):</b> busca tu negocio en Google › Editar perfil › Reservas (o «Enlaces de citas») › pega el link «para Google». Así sale el botón «Reservar» en Google y en Maps.</p>
          <p>Cada link lleva una marca para que en Google Analytics veas cuántas reservas llegan de Instagram y cuántas de Google.</p>
        </HelpLink>
      </div>
      <p className="a-cap">Un solo link para todas tus agendas: si tienes una, abre directo su calendario; si tienes varias, el cliente elige.</p>
      <code className="a-cap" style={{ wordBreak: "break-all" }}>{host}{BOOK_ROUTE}</code>
      <div className="row g2" style={{ flexWrap: "wrap" }}>
        <button className="a-btn sm" type="button" onClick={() => copy(base, "")}>Copiar link</button>
        {LINK_SOURCES.map((s) => (
          <button key={s.key} className="a-btn ghost sm" type="button" onClick={() => copy(`${base}?${s.utm}`, `para ${s.label}`)}>Copiar para {s.label}</button>
        ))}
      </div>
    </div>
  );
}

function AgendasEditor({ citas: c, host, toast }: { citas: ReturnType<typeof useCitas>; host: string; toast: (m: string) => void }) {
  const { bundle } = useAdmin();
  const locales = localesOf(bundle.tenant).items;
  const [draft, setDraft] = useState<AgendaDraft | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { usage } = useTenantUsage();
  const max = usage ? usage.plans[usage.plan].agendas : null;
  const count = c.agendas?.length ?? 0;
  const atCap = max != null && count >= max;
  const planName = usage ? PLAN_LABEL[usage.plan] : "";

  if (!c.agendas) return <p className="a-cap">Cargando…</p>;

  const start = (a?: Agenda) => {
    setError(null);
    const appointmentLocal = locales.find((l) => l.mode !== "hours" && !(c.agendas ?? []).some((x) => x.localId === l.id));
    setDraft(a ? { ...a, types: a.types.map((t) => ({ ...t })) } : { ...newAgenda(count, appointmentLocal?.id ?? null), ...(appointmentLocal ? { name: `Citas en ${appointmentLocal.name}`, hours: { ...appointmentLocal.hours } } : {}) });
  };
  const save = async () => {
    if (!draft) return;
    const problems = agendaProblems(draft);
    if (problems.length) return setError(`Falta ${problems.join(", ")}.`);
    if (draft.types.some((t) => !t.name.trim())) return setError("Cada tipo de cita necesita un nombre.");
    if (draft.modality === "video" && draft.videoLink.trim() && !/^https:\/\/\S+$/.test(draft.videoLink.trim())) return setError("El link de la videollamada debe empezar con https://");
    if (!draft.id && atCap) return setError(`Tu plan ${planName} permite ${max} ${max === 1 ? "agenda" : "agendas"}. Cambia de plan en Ajustes › Suscripción.`);
    setSaving(true);
    const e = await c.saveAgenda(draft);
    setSaving(false);
    if (e) return setError(e);
    setDraft(null);
    toast(draft.id ? "Agenda guardada" : "Agenda creada: ya se puede reservar");
  };
  const remove = async (a: Agenda) => {
    if (!window.confirm(`¿Borrar la agenda «${a.name}»?`)) return;
    const e = await c.deleteAgenda(a.id);
    if (e) return setError(e);
    setDraft(null);
    toast("Agenda borrada");
  };

  if (draft) return <AgendaForm draft={draft} setDraft={setDraft} locales={locales} saving={saving} error={error} onSave={() => void save()} onCancel={() => { setDraft(null); setError(null); }} onRemove={draft.id ? () => void remove(draft as Agenda) : undefined} />;

  return (
    <section className="a-card stack g4" aria-labelledby="ct-ag">
      <div className="row between g3" style={{ flexWrap: "wrap" }}>
        <h2 className="a-h2" id="ct-ag">Agendas ({count})</h2>
        <button className="a-btn primary" type="button" onClick={() => start()} disabled={atCap}><AIPlus size="sm" /> Nueva agenda</button>
      </div>
      {max != null && (
        <p className="a-cap">
          Tu plan {planName} permite hasta {max} {max === 1 ? "agenda" : "agendas"}{atCap ? ". Para agregar más, " : "."}
          {atCap && <><Link href="/admin/ajustes#suscripcion">cambia de plan</Link>.</>}
        </p>
      )}
      {(c.agendas ?? []).some((a) => a.active && !agendaProblems(a).length) && <BookingLinks host={host} toast={toast} />}
      {count > 0 && <CalendarFeed host={host} toast={toast} />}
      {!count && <p className="a-cap">Una agenda es tu horario de citas, con sus tipos de cita (por ejemplo «Asesoría, 45 min»). Puede ser en un local de Tiendas físicas o virtual.</p>}
      {(c.agendas ?? []).map((a) => {
        const problems = agendaProblems(a);
        const local = a.localId ? locales.find((l) => l.id === a.localId) : undefined;
        const url = `${host}${BOOK_ROUTE}/${a.id}`;
        return (
          <div key={a.id} className="loc-a-item stack g2">
            <div className="row between g3" style={{ flexWrap: "wrap" }}>
              <div className="grow" style={{ minWidth: 0 }}>
                <b>{a.name || "Agenda sin nombre"}</b>
                <p className="a-cap">{MODALITY_LABEL[a.modality]}{local ? ` · ${local.name}` : ""} · {a.types.map((t) => `${t.name} (${fmtMinutes(t.minutes)})`).join(", ")}</p>
                {problems.length > 0 && <p className="a-cap" style={{ color: "var(--a-red)" }}>Falta {problems.join(", ")}: no se puede reservar.</p>}
              </div>
              <span className={`st ${a.active && !problems.length ? "pagado" : "cancelado"}`}>{a.active ? (problems.length ? "Incompleta" : a.autoConfirm ? "Activa" : "Activa · confirmas tú") : "Apagada"}</span>
              <button className="a-btn sm" type="button" onClick={() => start(a)}>Editar</button>
            </div>
            {a.active && !problems.length && (
              <div className="row g2" style={{ flexWrap: "wrap" }}>
                <code className="a-cap" style={{ wordBreak: "break-all" }}>{url}</code>
                <button className="a-btn ghost sm" type="button" onClick={() => { void navigator.clipboard?.writeText(`https://${url}`); toast("Link copiado"); }}>Copiar link</button>
                <a className="a-btn ghost sm" href={withBase(`${BOOK_ROUTE}/${a.id}`)} target="_blank" rel="noreferrer">Ver en la tienda</a>
              </div>
            )}
          </div>
        );
      })}
    </section>
  );
}

function AgendaForm({ draft: d, setDraft, locales, saving, error, onSave, onCancel, onRemove }: {
  draft: AgendaDraft;
  setDraft: (d: AgendaDraft) => void;
  locales: ReturnType<typeof localesOf>["items"];
  saving: boolean;
  error: string | null;
  onSave: () => void;
  onCancel: () => void;
  onRemove?: () => void;
}) {
  const edit = (p: Partial<AgendaDraft>) => setDraft({ ...d, ...p });
  const setType = (i: number, p: Partial<AgendaType>) => edit({ types: d.types.map((t, j) => (j === i ? { ...t, ...p } : t)) });
  const addType = () => {
    let id = "cita";
    for (let n = 2; d.types.some((t) => t.id === id); n++) id = `cita-${n}`;
    edit({ types: [...d.types, { id, name: "", minutes: 30 }] });
  };
  return (
    <section className="a-card stack g5" aria-labelledby="ag-form">
      <div className="row between g3">
        <h2 className="a-h2" id="ag-form">{d.id ? `Editar «${d.name || "agenda"}»` : "Nueva agenda"}</h2>
        <button className="a-btn ghost sm" type="button" onClick={onCancel}>Volver</button>
      </div>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Datos</legend>
        <div className="a-field">
          <label htmlFor="ag-name">Nombre (lo ve el cliente)</label>
          <input id="ag-name" className="a-input" maxLength={80} placeholder="Ej.: Asesoría de imagen" value={d.name} onChange={(e) => edit({ name: e.target.value })} />
        </div>
        <div className="a-field">
          <label htmlFor="ag-desc">Descripción (opcional)</label>
          <textarea id="ag-desc" className="a-textarea" maxLength={500} placeholder="Qué pasa en la cita, qué traer…" value={d.description} onChange={(e) => edit({ description: e.target.value })} />
        </div>
        <b>Dónde</b>
        <div className="a-seg" role="radiogroup" aria-label="Dónde es la cita" style={{ alignSelf: "flex-start", maxWidth: "100%", overflowX: "auto" }}>
          {(Object.keys(MODALITY_LABEL) as Modality[]).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={d.modality === m} className={d.modality === m ? "on" : ""} onClick={() => edit({ modality: m, ...(m === "presencial" && !d.localId && locales[0] ? { localId: locales[0].id } : {}) })}>{MODALITY_LABEL[m]}</button>
          ))}
        </div>
        {d.modality === "presencial" && (locales.length ? (
          <div className="a-field">
            <label htmlFor="ag-local">Local</label>
            <select id="ag-local" className="a-input" value={d.localId ?? ""} onChange={(e) => edit({ localId: e.target.value || null })}>
              {!d.localId && <option value="">Elige un local</option>}
              {locales.map((l) => <option key={l.id} value={l.id}>{l.name || l.id}</option>)}
            </select>
            <p className="a-cap">En la página del local, «Reservar cita» abre esta agenda.</p>
          </div>
        ) : (
          <p className="a-cap">Primero agrega tu local en <Link href="/admin/locales">Tiendas físicas</Link>.</p>
        ))}
        {d.modality === "video" && (
          <div className="a-field">
            <div className="row between g2">
              <label htmlFor="ag-video">Link fijo de la videollamada</label>
              <HelpLink title="Link de videollamada">
                <p>Pega el link de una sala fija de Google Meet o Zoom (la misma para todas las citas). El cliente lo recibe solo cuando su cita está confirmada: en el correo y en la página de su cita.</p>
                <p>En Google Meet: crea una reunión «para más tarde» y copia su link. En Zoom: usa tu «ID de reunión personal».</p>
              </HelpLink>
            </div>
            <input id="ag-video" className="a-input" inputMode="url" spellCheck={false} placeholder="https://meet.google.com/abc-defg-hij" value={d.videoLink} onChange={(e) => edit({ videoLink: e.target.value })} />
          </div>
        )}
        {d.modality === "llamada" && <p className="a-cap">Llamas tú al cliente al celular que deja al reservar.</p>}
      </fieldset>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Tipos de cita</legend>
        {d.types.map((t, i) => (
          <div key={i} className="ct-type">
            <div className="a-field grow">
              <label htmlFor={`ag-t${i}-name`}>Nombre</label>
              <input id={`ag-t${i}-name`} className="a-input" maxLength={60} placeholder="Ej.: Primera asesoría" value={t.name} onChange={(e) => setType(i, { name: e.target.value })} />
            </div>
            <div className="a-field">
              <label htmlFor={`ag-t${i}-min`}>Duración</label>
              <select id={`ag-t${i}-min`} className="a-input" value={t.minutes} onChange={(e) => setType(i, { minutes: Number(e.target.value) })}>
                {[...new Set([...DURATIONS, t.minutes])].sort((x, y) => x - y).map((m) => <option key={m} value={m}>{fmtMinutes(m)}</option>)}
              </select>
            </div>
            <div className="a-field">
              <label htmlFor={`ag-t${i}-price`}>Precio (opcional)</label>
              <div className="a-prefix"><span>S/</span><input id={`ag-t${i}-price`} inputMode="decimal" value={t.price ?? ""} onChange={(e) => { const n = Number(e.target.value.replace(",", ".")); setType(i, { price: e.target.value && Number.isFinite(n) && n > 0 ? n : undefined }); }} /></div>
            </div>
            <div className="a-field">
              <label htmlFor={`ag-t${i}-dep`}>Adelanto (opcional)</label>
              <div className="a-prefix"><span>S/</span><input id={`ag-t${i}-dep`} inputMode="decimal" value={t.deposit ?? ""} onChange={(e) => { const n = Number(e.target.value.replace(",", ".")); setType(i, { deposit: e.target.value && Number.isFinite(n) && n > 0 ? n : undefined }); }} /></div>
            </div>
            {d.types.length > 1 && <button className="a-btn ghost sm danger" type="button" style={{ alignSelf: "flex-end" }} aria-label={`Quitar ${t.name || `tipo ${i + 1}`}`} onClick={() => edit({ types: d.types.filter((_, j) => j !== i) })}><AITrash size="sm" /></button>}
          </div>
        ))}
        {d.types.length < 8 && <button className="a-btn ghost sm" type="button" style={{ alignSelf: "flex-start" }} onClick={addType}><AIPlus size="sm" /> Otro tipo de cita</button>}
        <p className="a-cap">El precio solo se muestra como referencia. Si pones un <b>adelanto</b>, el cliente lo paga para separar la hora (con tarjeta si tienes Culqi activo, o con Yape) y la cita se confirma al recibirlo. Con tarjeta, si no paga en 30 minutos la hora se libera sola; con Yape, tú marcas «Adelanto recibido».</p>
      </fieldset>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Horario de citas</legend>
        <WeekHoursEditor hours={d.hours} onChange={(hours) => edit({ hours })} defaultRange={{ from: "09:00", to: "18:00" }} />
        <b style={{ marginTop: 8 }}>Días sin citas</b>
        <ClosuresEditor closures={d.closures} onChange={(closures) => edit({ closures })} />
      </fieldset>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Reglas</legend>
        <div className="a-grid2">
          <Pick id="ag-step" label="Las citas empiezan cada" value={d.slotStep} options={STEPS.map((m) => [m, fmtMinutes(m)])} onChange={(v) => edit({ slotStep: v })} />
          <Pick id="ag-buf" label="Descanso entre citas" value={d.bufferMin} options={BUFFERS.map((m) => [m, m ? fmtMinutes(m) : "Sin descanso"])} onChange={(v) => edit({ bufferMin: v })} />
          <Pick id="ag-notice" label="Reservar con anticipación de" value={d.noticeHours} options={NOTICE.map(([v, l]) => [v, l])} onChange={(v) => edit({ noticeHours: v })} />
          <Pick id="ag-ahead" label="Se puede reservar hasta" value={d.daysAhead} options={AHEAD.map((v) => [v, `${v} días adelante`])} onChange={(v) => edit({ daysAhead: v })} />
        </div>
        <div className="row between g3"><div><b>Confirmar automáticamente</b><p className="a-cap">Apagado: la cita llega «Por confirmar» y la confirmas tú aquí.</p></div><Switch on={d.autoConfirm} onChange={(v) => edit({ autoConfirm: v })} label="Confirmar automáticamente" /></div>
        <div className="row between g3"><div><b>Agenda activa</b><p className="a-cap">Apagada, nadie puede reservar (las citas ya tomadas siguen).</p></div><Switch on={d.active} onChange={(v) => edit({ active: v })} label="Agenda activa" /></div>
      </fieldset>

      {error && <div className="a-banner warn" role="alert"><span>{error}</span></div>}
      <div className="row between g2" style={{ flexWrap: "wrap" }}>
        <div className="row g2">
          <button className="a-btn primary" type="button" disabled={saving} onClick={onSave}>{saving ? "Guardando…" : d.id ? "Guardar" : "Crear agenda"}</button>
          <button className="a-btn ghost" type="button" disabled={saving} onClick={onCancel}>Cancelar</button>
        </div>
        {onRemove && <button className="a-btn ghost sm" type="button" style={{ color: "var(--a-red)" }} onClick={onRemove}><AITrash size="sm" /> Borrar agenda</button>}
      </div>
    </section>
  );
}

function Pick({ id, label, value, options, onChange }: { id: string; label: string; value: number; options: readonly (readonly [number, string])[]; onChange: (v: number) => void }) {
  const opts = options.some(([v]) => v === value) ? options : [...options, [value, String(value)] as const];
  return (
    <div className="a-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} className="a-input" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {opts.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </div>
  );
}
