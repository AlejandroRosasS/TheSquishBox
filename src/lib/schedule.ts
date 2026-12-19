import type { Storefront } from "./types";

/**
 * Cuándo entrega la marca (Admin › Ajustes › Entregas y cambios). Se guarda en storefront.checkout.schedule.
 * - days: lunes a domingo (índice 0 = lunes). Un día apagado no se puede elegir en el checkout.
 * - slots: franjas que el cliente elige (opcional: sin franjas, la hora se coordina por WhatsApp).
 * - cutoff: hora de corte «HH:MM» (hora de Lima). Una compra después de esa hora cuenta desde el día siguiente.
 * Sin nada guardado: todos los días, sin franjas, sin hora de corte (lo de siempre).
 */
export type Slot = { from: string; to: string };
export type ShipSchedule = { on: boolean; days: boolean[]; slots: Slot[] };
export type Schedule = { delivery: ShipSchedule; pickup: ShipSchedule; cutoff: string };
export type ShipMode = "delivery" | "pickup";

export const WEEKDAYS = [
  { short: "L", name: "Lunes", abbr: "Lun" },
  { short: "M", name: "Martes", abbr: "Mar" },
  { short: "X", name: "Miércoles", abbr: "Mié" },
  { short: "J", name: "Jueves", abbr: "Jue" },
  { short: "V", name: "Viernes", abbr: "Vie" },
  { short: "S", name: "Sábado", abbr: "Sáb" },
  { short: "D", name: "Domingo", abbr: "Dom" },
] as const;

const ALL = [true, true, true, true, true, true, true];
export const DEFAULT_SCHEDULE: Schedule = {
  delivery: { on: true, days: ALL, slots: [] },
  pickup: { on: true, days: ALL, slots: [] },
  cutoff: "",
};

const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

function shipOf(raw: unknown, fallback: ShipSchedule): ShipSchedule {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<ShipSchedule>;
  const days = Array.isArray(r.days) && r.days.length === 7 ? r.days.map((d) => d !== false) : fallback.days;
  const slots = Array.isArray(r.slots)
    ? r.slots.filter((x): x is Slot => !!x && HHMM.test(String(x.from)) && HHMM.test(String(x.to)) && x.from < x.to).slice(0, 6)
    : [];
  return { on: r.on !== false, days, slots: [...slots].sort((a, b) => a.from.localeCompare(b.from)) };
}

/** Lo guardado (puede venir incompleto) → horario válido. */
export function scheduleOf(sf: Pick<Storefront, "checkout">): Schedule {
  const r = (sf.checkout.schedule ?? {}) as Partial<Schedule>;
  return {
    delivery: shipOf(r.delivery, DEFAULT_SCHEDULE.delivery),
    pickup: shipOf(r.pickup, DEFAULT_SCHEDULE.pickup),
    cutoff: typeof r.cutoff === "string" && HHMM.test(r.cutoff) ? r.cutoff : "",
  };
}

/** 0 = lunes … 6 = domingo, de una fecha AAAA-MM-DD. */
export function weekdayOf(day: string): number {
  const d = new Date(`${day}T12:00:00Z`);
  return (d.getUTCDay() + 6) % 7;
}

/** «14:30» → «2:30 p. m.»; «10:00» → «10 a. m.». */
export function timeLabel(hhmm: string): string {
  const [h, m] = hhmm.split(":").map(Number);
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "a. m." : "p. m."}`;
}

export const slotLabel = (s: Slot) => `${timeLabel(s.from)} – ${timeLabel(s.to)}`;

/** «Lun a sáb», «Todos los días», «Lun, mié y vie», «Ningún día». */
export function daysLabel(days: boolean[]): string {
  const on = days.map((d, i) => (d ? i : -1)).filter((i) => i >= 0);
  if (on.length === 7) return "Todos los días";
  if (!on.length) return "Ningún día";
  const consecutive = on.every((d, i) => i === 0 || d === on[i - 1] + 1);
  const ab = (i: number) => WEEKDAYS[i].abbr;
  if (consecutive && on.length > 2) return `${ab(on[0])} a ${ab(on[on.length - 1]).toLowerCase()}`;
  const names = on.map((i, k) => (k === 0 ? ab(i) : ab(i).toLowerCase()));
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} y ${names[names.length - 1]}`;
}

/** Hora actual en Lima, «HH:MM». */
export function limaTime(now = new Date()): string {
  return now.toLocaleTimeString("en-GB", { timeZone: "America/Lima", hour: "2-digit", minute: "2-digit", hour12: false });
}
