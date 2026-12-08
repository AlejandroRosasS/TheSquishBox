import { DAYS, emptyWeek, fmtTime, type Closure, type DayKey, type TimeRange, type WeekHours } from "./locales";

/**
 * Agendas y citas (módulo estándar, migración 0033). Una agenda es un horario de reservas de la marca:
 * en un local de Admin › Tiendas físicas (presencial) o virtual (videollamada o llamada).
 * Cada agenda tiene tipos de cita (nombre y duración). El cliente reserva en /reservar/<agenda> y solo ve
 * las horas libres; la base revisa de nuevo al guardar (dos personas no pueden tomar la misma hora).
 *
 * Todo en hora de Lima (UTC−5 todo el año).
 */

export const BOOK_ROUTE = "/reservar";
export const APPOINTMENT_ROUTE = "/cita";
/** «¿Ya tienes una cita?»: el cliente escribe su correo y le llegan sus citas (no hay cuentas de cliente). */
export const MY_APPOINTMENTS_ROUTE = "/cita";
export const CITAS_ADMIN_ROUTE = "/admin/citas";

export type Modality = "presencial" | "video" | "llamada";
export const MODALITY_LABEL: Record<Modality, string> = {
  presencial: "En el local",
  video: "Videollamada",
  llamada: "Llamada",
};

export type AgendaType = {
  id: string;
  name: string;
  minutes: number;
  price?: number;
  description?: string;
  /** Adelanto en soles para separar la hora (migración 0034). Sin adelanto = se reserva sin pagar. */
  deposit?: number;
};

/** Lo que ve la tienda (public_agendas): sin el link de videollamada. */
export type PublicAgenda = {
  id: string;
  name: string;
  description: string;
  /** Local de Tiendas físicas (presencial). null = virtual. */
  localId: string | null;
  modality: Modality;
  hours: WeekHours;
  closures: Closure[];
  types: AgendaType[];
  /** Cada cuántos minutos empieza un turno (30 = 9:00, 9:30, 10:00…). */
  slotStep: number;
  /** Minutos libres entre una cita y la siguiente. */
  bufferMin: number;
  /** Con cuántas horas de anticipación se puede reservar. */
  noticeHours: number;
  /** Hasta cuántos días adelante se puede reservar. */
  daysAhead: number;
  /** true = la cita queda confirmada al reservar; false = el equipo la confirma. */
  autoConfirm: boolean;
};

/** Lo que edita el equipo (tabla agendas). */
export type Agenda = PublicAgenda & { videoLink: string; active: boolean; position: number };

export type AppointmentStatus = "pending" | "confirmed" | "cancelled" | "done" | "no_show";
export const APPT_STATUS_LABEL: Record<AppointmentStatus, string> = {
  pending: "Por confirmar",
  confirmed: "Confirmada",
  cancelled: "Cancelada",
  done: "Asistió",
  no_show: "No vino",
};

// ─────────── lectura segura ───────────

const str = (v: unknown) => (typeof v === "string" ? v : "");
const int = (v: unknown, d: number, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};
const time = (v: unknown) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : "");

function readWeek(v: unknown): WeekHours {
  const raw = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const week = emptyWeek();
  for (const { key } of DAYS) {
    const list = Array.isArray(raw[key]) ? (raw[key] as unknown[]) : [];
    week[key] = list
      .map((r) => (r && typeof r === "object" ? { from: time((r as TimeRange).from), to: time((r as TimeRange).to) } : null))
      .filter((r): r is TimeRange => !!r && !!r.from && !!r.to && r.from < r.to)
      .slice(0, 2);
  }
  return week;
}

export function readTypes(v: unknown): AgendaType[] {
  if (!Array.isArray(v)) return [];
  const seen = new Set<string>();
  return v
    .map((t): AgendaType | null => {
      if (!t || typeof t !== "object") return null;
      const r = t as Record<string, unknown>;
      const id = str(r.id).trim();
      const name = str(r.name).trim();
      const minutes = int(r.minutes, 0, 5, 480);
      if (!id || !name || !minutes || seen.has(id)) return null;
      seen.add(id);
      const price = Number(r.price);
      const deposit = Math.round(Number(r.deposit) * 100) / 100;
      return {
        id, name, minutes,
        ...(r.price != null && r.price !== "" && Number.isFinite(price) && price >= 0 ? { price } : {}),
        ...(Number.isFinite(deposit) && deposit > 0 ? { deposit } : {}),
        ...(str(r.description).trim() ? { description: str(r.description).trim() } : {}),
      };
    })
    .filter((t): t is AgendaType => !!t);
}

function readClosures(v: unknown): Closure[] {
  return Array.isArray(v)
    ? (v as unknown[])
        .map((c) => (c && typeof c === "object" ? { date: str((c as Closure).date), note: str((c as Closure).note) } : null))
        .filter((c): c is Closure => !!c && /^\d{4}-\d{2}-\d{2}$/.test(c.date))
    : [];
}

const modality = (v: unknown): Modality => (v === "video" || v === "llamada" ? v : "presencial");

/** Una agenda de public_agendas (camelCase) o de la tabla (snake_case). */
export function readAgenda(v: unknown): Agenda | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const id = str(r.id);
  if (!id) return null;
  const pick = (camel: string, snake: string) => (r[camel] !== undefined ? r[camel] : r[snake]);
  return {
    id,
    name: str(r.name),
    description: str(r.description),
    localId: str(pick("localId", "local_id")) || null,
    modality: modality(r.modality),
    hours: readWeek(r.hours),
    closures: readClosures(r.closures),
    types: readTypes(r.types),
    slotStep: int(pick("slotStep", "slot_step"), 30, 5, 240),
    bufferMin: int(pick("bufferMin", "buffer_min"), 0, 0, 120),
    noticeHours: int(pick("noticeHours", "notice_hours"), 12, 0, 336),
    daysAhead: int(pick("daysAhead", "days_ahead"), 60, 1, 365),
    autoConfirm: pick("autoConfirm", "auto_confirm") !== false,
    videoLink: str(pick("videoLink", "video_link")),
    active: r.active !== false,
    position: int(r.position, 0, -1e6, 1e6),
  };
}

export function readAgendas(v: unknown): PublicAgenda[] {
  if (!Array.isArray(v)) return [];
  return v
    .map(readAgenda)
    .filter((a): a is Agenda => !!a && a.types.length > 0)
    .map((a): PublicAgenda => ({
      id: a.id, name: a.name, description: a.description, localId: a.localId, modality: a.modality, hours: a.hours, closures: a.closures,
      types: a.types, slotStep: a.slotStep, bufferMin: a.bufferMin, noticeHours: a.noticeHours, daysAhead: a.daysAhead, autoConfirm: a.autoConfirm,
    }));
}

export function newAgenda(position: number, localId: string | null): Omit<Agenda, "id"> {
  const hours = emptyWeek();
  for (const d of ["mon", "tue", "wed", "thu", "fri"] as DayKey[]) hours[d] = [{ from: "09:00", to: "18:00" }];
  return {
    name: "",
    description: "",
    localId,
    modality: localId ? "presencial" : "video",
    hours,
    closures: [],
    types: [{ id: "cita", name: "Cita", minutes: 30 }],
    slotStep: 30,
    bufferMin: 0,
    noticeHours: 12,
    daysAhead: 60,
    autoConfirm: true,
    videoLink: "",
    active: true,
    position,
  };
}

/** Qué falta para poder reservar (vacío = lista). */
export function agendaProblems(a: Pick<Agenda, "name" | "types" | "hours" | "modality" | "localId">): string[] {
  const out: string[] = [];
  if (!a.name.trim()) out.push("el nombre");
  if (!a.types.length) out.push("al menos un tipo de cita");
  if (!DAYS.some((d) => a.hours[d.key].length)) out.push("el horario");
  if (a.modality === "presencial" && !a.localId) out.push("el local");
  return out;
}

export const bookPath = (a: Pick<PublicAgenda, "id">, typeId?: string) => `${BOOK_ROUTE}/${a.id}${typeId ? `?tipo=${encodeURIComponent(typeId)}` : ""}`;

/** Agenda de un local (la primera activa que lo usa). */
export const agendaForLocal = (agendas: PublicAgenda[] | undefined, localId: string) => (agendas ?? []).find((a) => a.localId === localId);

// ─────────── turnos libres (hora de Lima) ───────────

const LIMA_OFFSET = 5 * 3600 * 1000;
const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
const toHHMM = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

/** «2026-12-15» + «10:30» (Lima) → milisegundos UTC. */
export const limaMs = (date: string, hhmm: string) => Date.parse(`${date}T${hhmm}:00-05:00`);
/** Fecha de Lima (AAAA-MM-DD) de un instante. */
export const limaDate = (ms: number) => new Date(ms - LIMA_OFFSET).toISOString().slice(0, 10);
/** Hora de Lima (HH:MM) de un instante. */
export const limaTime = (ms: number) => new Date(ms - LIMA_OFFSET).toISOString().slice(11, 16);
export const addDays = (date: string, n: number) => new Date(Date.parse(`${date}T12:00:00Z`) + n * 86400000).toISOString().slice(0, 10);
export const dayKeyOf = (date: string): DayKey => (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as DayKey[])[new Date(`${date}T12:00:00Z`).getUTCDay()];

export type Busy = { start: number; end: number };

/** Horas (HH:MM) libres de un día para un tipo de cita. */
export function freeSlots(a: PublicAgenda, minutes: number, date: string, busy: Busy[], now: number = Date.now()): string[] {
  if (a.closures.some((c) => c.date === date)) return [];
  const earliest = now + a.noticeHours * 3600000;
  const latest = now + a.daysAhead * 86400000;
  const gap = a.bufferMin * 60000;
  const out: string[] = [];
  for (const r of a.hours[dayKeyOf(date)]) {
    const f = toMin(r.from);
    const e = toMin(r.to);
    for (let t = f; t + minutes <= e; t += a.slotStep) {
      const start = limaMs(date, toHHMM(t));
      const end = start + minutes * 60000;
      if (start < earliest || start > latest) continue;
      if (busy.some((b) => b.start < end + gap && b.end + gap > start)) continue;
      out.push(toHHMM(t));
    }
  }
  return out;
}

/** Días que se pueden mostrar en el calendario (desde hoy hasta daysAhead). */
export function bookableRange(a: PublicAgenda, now: number = Date.now()): { first: string; last: string } {
  return { first: limaDate(now + a.noticeHours * 3600000), last: limaDate(now + a.daysAhead * 86400000) };
}

/** ¿Atiende ese día? (sin mirar lo ocupado). */
export const opensOn = (a: PublicAgenda, date: string) => !a.closures.some((c) => c.date === date) && a.hours[dayKeyOf(date)].length > 0;

// ─────────── textos ───────────

/** «lunes 15 de diciembre». */
export function fmtDay(date: string): string {
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("es-PE", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).replace(",", "");
}

/** «lunes 15 de diciembre, 10:30 a. m.». */
export function fmtWhen(iso: string | number): string {
  const ms = typeof iso === "number" ? iso : Date.parse(iso);
  return `${fmtDay(limaDate(ms))}, ${fmtTime(limaTime(ms))}`;
}

export const fmtMinutes = (m: number) => (m < 60 ? `${m} min` : m % 60 ? `${Math.floor(m / 60)} h ${m % 60} min` : `${m / 60} h`);

export { fmtTime };

// ─────────── calendario (.ics) ───────────

const icsDate = (ms: number) => new Date(ms).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Archivo .ics para guardar la cita en el calendario del celular. */
/** Calendario con varias citas (suscripción desde Google Calendar u otro). */
export function icsCalendar(name: string, events: { uid: string; start: string; end: string; title: string; location?: string; description?: string; url?: string; tentative?: boolean }[]): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tienda//Citas//ES",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${icsText(name)}`,
    "X-WR-TIMEZONE:America/Lima",
    "REFRESH-INTERVAL;VALUE=DURATION:PT1H",
    "X-PUBLISHED-TTL:PT1H",
  ];
  const now = icsDate(Date.now());
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${now}`,
      `DTSTART:${icsDate(Date.parse(e.start))}`,
      `DTEND:${icsDate(Date.parse(e.end))}`,
      `SUMMARY:${icsText(e.title)}`,
      `STATUS:${e.tentative ? "TENTATIVE" : "CONFIRMED"}`,
      ...(e.location ? [`LOCATION:${icsText(e.location)}`] : []),
      ...(e.description ? [`DESCRIPTION:${icsText(e.description)}`] : []),
      ...(e.url ? [`URL:${e.url}`] : []),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

export function icsFile(p: { uid: string; start: string; end: string; title: string; location?: string; description?: string; url?: string }): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Tienda//Citas//ES",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${p.uid}`,
    `DTSTAMP:${icsDate(Date.now())}`,
    `DTSTART:${icsDate(Date.parse(p.start))}`,
    `DTEND:${icsDate(Date.parse(p.end))}`,
    `SUMMARY:${icsText(p.title)}`,
    ...(p.location ? [`LOCATION:${icsText(p.location)}`] : []),
    ...(p.description ? [`DESCRIPTION:${icsText(p.description)}`] : []),
    ...(p.url ? [`URL:${p.url}`] : []),
    "BEGIN:VALARM",
    "TRIGGER:-PT2H",
    "ACTION:DISPLAY",
    `DESCRIPTION:${icsText(p.title)}`,
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.join("\r\n") + "\r\n";
}
