import type { Tenant } from "./types";
import { toPath } from "./customPages";

/**
 * Locales (tiendas físicas) de la marca. Módulo estándar: cualquier marca lo prende en
 * Admin › Tiendas físicas. Se guarda en el documento publicado de la marca (`tenant.locales`),
 * el mismo que lee la tienda, así que no necesita tablas propias.
 *
 * - /locales: con un solo local muestra su ficha; con dos o más, tarjetas.
 * - /locales/<local>: ficha de cada local (solo con dos o más; con uno redirige a /locales).
 * - Apagado o sin locales visibles: 404, fuera del menú y del sitemap.
 */

export const LOCALES_ROUTE = "/locales";
export const LOCALES_ADMIN_ROUTE = "/admin/locales";

export type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
export const DAYS: { key: DayKey; label: string; short: string }[] = [
  { key: "mon", label: "Lunes", short: "Lun" },
  { key: "tue", label: "Martes", short: "Mar" },
  { key: "wed", label: "Miércoles", short: "Mié" },
  { key: "thu", label: "Jueves", short: "Jue" },
  { key: "fri", label: "Viernes", short: "Vie" },
  { key: "sat", label: "Sábado", short: "Sáb" },
  { key: "sun", label: "Domingo", short: "Dom" },
];
/** Código schema.org de cada día (para Google). */
const SCHEMA_DAY: Record<DayKey, string> = {
  mon: "Monday", tue: "Tuesday", wed: "Wednesday", thu: "Thursday", fri: "Friday", sat: "Saturday", sun: "Sunday",
};

/** Turno "HH:MM"–"HH:MM" (hora de Lima). */
export type TimeRange = { from: string; to: string };
export type WeekHours = Record<DayKey, TimeRange[]>;

/**
 * hours = horario fijo (se atiende sin cita).
 * appointment = solo con cita (el horario es el de las citas).
 * both = horario fijo y además se puede reservar cita.
 */
export type LocalMode = "hours" | "appointment" | "both";
export const MODE_LABEL: Record<LocalMode, string> = {
  hours: "Horario fijo",
  appointment: "Solo con cita",
  both: "Horario fijo + citas",
};

export type Closure = { date: string; note: string };

export type Local = {
  /** Dirección de la ficha (/locales/<id>). */
  id: string;
  name: string;
  address: string;
  /** «Frente al parque…». */
  reference?: string;
  district: string;
  city: string;
  phone?: string;
  whatsapp?: string;
  /** Link de su ficha de Google Maps (opcional): se usa para «Cómo llegar» y las reseñas. */
  mapsUrl?: string;
  /** Place ID de su ficha de Google Maps (lo elige la marca en «Revisar mi ficha de Google»). */
  placeId?: string;
  lat?: number;
  lng?: number;
  /** La primera es la principal. */
  photos: string[];
  mode: LocalMode;
  hours: WeekHours;
  /** Feriados y cierres especiales (AAAA-MM-DD). */
  closures: Closure[];
  /** Nota corta visible en la ficha («Toca el timbre del 2.º piso»). */
  note?: string;
  pickup?: boolean;
  parking?: boolean;
  accessible?: boolean;
  /** false = se prepara sin mostrarla en la tienda. */
  visible: boolean;
};

export type LocalesConfig = {
  enabled: boolean;
  /** Nombre del link del menú («Locales», «Visítanos», «Showroom»). */
  label: string;
  eyebrow: string;
  title: string;
  lead: string;
  items: Local[];
};

export const emptyWeek = (): WeekHours => ({ mon: [], tue: [], wed: [], thu: [], fri: [], sat: [], sun: [] });

export function defaultLocales(): LocalesConfig {
  return {
    enabled: false,
    label: "Locales",
    eyebrow: "Visítanos",
    title: "Nuestros locales",
    lead: "Ven a conocer nuestros productos en persona.",
    items: [],
  };
}

export function newLocal(existing: string[], city = "Lima"): Local {
  const week = emptyWeek();
  for (const d of ["mon", "tue", "wed", "thu", "fri", "sat"] as DayKey[]) week[d] = [{ from: "10:00", to: "19:00" }];
  let id = "local";
  for (let i = 2; existing.includes(id); i++) id = `local-${i}`;
  return { id, name: "", address: "", district: "", city, photos: [], mode: "hours", hours: week, closures: [], visible: true };
}

// ─────────── lectura segura (lo publicado puede venir incompleto) ───────────

const str = (v: unknown) => (typeof v === "string" ? v : "");
const time = (v: unknown) => (typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(v) ? v : "");
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : undefined);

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

function readLocal(v: unknown): Local | null {
  if (!v || typeof v !== "object") return null;
  const r = v as Record<string, unknown>;
  const id = toPath(str(r.id));
  if (!id) return null;
  const mode: LocalMode = r.mode === "appointment" || r.mode === "both" ? r.mode : "hours";
  return {
    id,
    name: str(r.name),
    address: str(r.address),
    reference: str(r.reference) || undefined,
    district: str(r.district),
    city: str(r.city),
    phone: str(r.phone) || undefined,
    whatsapp: str(r.whatsapp) || undefined,
    mapsUrl: str(r.mapsUrl) || undefined,
    placeId: /^[A-Za-z0-9_-]{10,300}$/.test(str(r.placeId)) ? str(r.placeId) : undefined,
    lat: num(r.lat),
    lng: num(r.lng),
    photos: Array.isArray(r.photos) ? (r.photos as unknown[]).filter((s): s is string => typeof s === "string" && !!s) : [],
    mode,
    hours: readWeek(r.hours),
    closures: Array.isArray(r.closures)
      ? (r.closures as unknown[])
          .map((c) => (c && typeof c === "object" ? { date: str((c as Closure).date), note: str((c as Closure).note) } : null))
          .filter((c): c is Closure => !!c && /^\d{4}-\d{2}-\d{2}$/.test(c.date))
      : [],
    note: str(r.note) || undefined,
    pickup: r.pickup === true,
    parking: r.parking === true,
    accessible: r.accessible === true,
    visible: r.visible !== false,
  };
}

/** Configuración publicada (o la de por defecto, apagada). */
export function localesOf(tenant: Pick<Tenant, "locales">): LocalesConfig {
  const raw = tenant.locales as Partial<LocalesConfig> | undefined;
  const d = defaultLocales();
  if (!raw || typeof raw !== "object") return d;
  const seen = new Set<string>();
  const items = (Array.isArray(raw.items) ? raw.items : [])
    .map(readLocal)
    .filter((l): l is Local => !!l && !seen.has(l.id) && !!seen.add(l.id));
  return {
    enabled: raw.enabled === true,
    label: str(raw.label).trim() || d.label,
    eyebrow: str(raw.eyebrow),
    title: str(raw.title).trim() || d.title,
    lead: str(raw.lead),
    items,
  };
}

/** Locales que se ven en la tienda (vacío = módulo apagado o sin locales listos). */
export function publicLocales(tenant: Pick<Tenant, "locales">): Local[] {
  const c = localesOf(tenant);
  if (!c.enabled) return [];
  return c.items.filter((l) => l.visible && l.name.trim() && l.address.trim());
}

export const localPath = (l: Pick<Local, "id">, count: number) => (count > 1 ? `${LOCALES_ROUTE}/${l.id}` : LOCALES_ROUTE);

/** Qué falta para mostrar el local (vacío = listo). */
export function localProblems(l: Local): string[] {
  const out: string[] = [];
  if (!l.name.trim()) out.push("el nombre");
  if (!l.address.trim()) out.push("la dirección");
  if (!DAYS.some((d) => l.hours[d.key].length)) out.push(l.mode === "appointment" ? "el horario de citas" : "el horario");
  return out;
}

// ─────────── horario ───────────

/** «09:00» → «9 a. m.»; «18:30» → «6:30 p. m.». */
export function fmtTime(t: string): string {
  const [h, m] = t.split(":").map(Number);
  const suffix = h < 12 ? "a. m." : "p. m.";
  const h12 = h % 12 === 0 ? 12 : h % 12;
  return `${h12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${suffix}`;
}

export const fmtRanges = (r: TimeRange[]) => (r.length ? r.map((x) => `${fmtTime(x.from)} – ${fmtTime(x.to)}`).join(" y ") : "Cerrado");

/** Días seguidos con el mismo horario, juntos: «Lunes a sábado · 9 a. m. – 6 p. m.». */
export function groupedHours(week: WeekHours): { days: string; hours: string }[] {
  const out: { from: number; to: number; text: string }[] = [];
  DAYS.forEach((d, i) => {
    const text = fmtRanges(week[d.key]);
    const last = out[out.length - 1];
    if (last && last.text === text && last.to === i - 1) last.to = i;
    else out.push({ from: i, to: i, text });
  });
  return out.map((g) => ({
    days: g.from === g.to ? DAYS[g.from].label : g.to === g.from + 1 ? `${DAYS[g.from].label} y ${DAYS[g.to].label.toLowerCase()}` : `${DAYS[g.from].label} a ${DAYS[g.to].label.toLowerCase()}`,
    hours: g.text,
  }));
}

/** Fecha y hora de Lima (Perú no cambia de hora: siempre UTC−5). */
export function limaNow(now: Date = new Date()): { date: string; day: DayKey; time: string } {
  const lima = new Date(now.getTime() - 5 * 3600 * 1000);
  const date = lima.toISOString().slice(0, 10);
  const day = (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as DayKey[])[lima.getUTCDay()];
  const time = lima.toISOString().slice(11, 16);
  return { date, day, time };
}

export type OpenState =
  | { kind: "open"; until: string }
  | { kind: "closed"; next: { day: string; time: string } | null; note?: string };

/** ¿Está abierto ahora? Considera feriados y cierres especiales. */
export function openState(l: Pick<Local, "hours" | "closures">, now: Date = new Date()): OpenState {
  const { date, day, time } = limaNow(now);
  const closure = l.closures.find((c) => c.date === date);
  const idx = DAYS.findIndex((d) => d.key === day);
  if (!closure) {
    const cur = l.hours[day].find((r) => r.from <= time && time < r.to);
    if (cur) return { kind: "open", until: cur.to };
    const later = l.hours[day].find((r) => r.from > time);
    if (later) return { kind: "closed", next: { day: "hoy", time: later.from } };
  }
  for (let i = 1; i <= 7; i++) {
    const d = DAYS[(idx + i) % 7];
    const dt = new Date(Date.parse(`${date}T12:00:00Z`) + i * 86400000).toISOString().slice(0, 10);
    if (l.closures.some((c) => c.date === dt)) continue;
    const first = l.hours[d.key][0];
    if (first) return { kind: "closed", next: { day: i === 1 ? "mañana" : `el ${d.label.toLowerCase()}`, time: first.from }, note: closure?.note };
  }
  return { kind: "closed", next: null, note: closure?.note };
}

/** Cierres de hoy en adelante, ordenados. */
export function upcomingClosures(l: Pick<Local, "closures">, now: Date = new Date()): Closure[] {
  const today = limaNow(now).date;
  return l.closures.filter((c) => c.date >= today).sort((a, b) => a.date.localeCompare(b.date));
}

/** «25 de diciembre». */
export function fmtDate(iso: string): string {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("es-PE", { day: "numeric", month: "long", timeZone: "UTC" });
}

// ─────────── recojo de pedidos web ───────────

/** Locales donde el cliente puede recoger su pedido (los que tienen «Recojo» prendido). */
export const pickupLocales = (tenant: Pick<Tenant, "locales">): Local[] => publicLocales(tenant).filter((l) => l.pickup);

/** Lo que se guarda en el pedido (delivery.local): queda fijo aunque después cambie el local. */
export type PickupLocal = { id: string; name: string; address: string };
export const pickupSnapshot = (l: Local): PickupLocal => ({ id: l.id, name: l.name.trim(), address: fullAddress(l) });

/** ¿El local cierra ese día (AAAA-MM-DD)? Devuelve el motivo, o null si atiende. */
export function closedOn(l: Pick<Local, "hours" | "closures">, iso: string): string | null {
  const closure = l.closures.find((c) => c.date === iso);
  if (closure) return closure.note.trim() ? `cerrado: ${closure.note.trim()}` : "cerrado ese día";
  const [y, m, d] = iso.split("-").map(Number);
  if (!y || !m || !d) return null;
  const day = (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as DayKey[])[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  if (l.hours[day].length) return null;
  const name = DAYS.find((x) => x.key === day)!.label.toLowerCase();
  return `no atiende los ${name.endsWith("o") ? `${name}s` : name}`;
}

// ─────────── mapas ───────────

export const fullAddress = (l: Pick<Local, "address" | "district" | "city">) =>
  [l.address, l.district, l.city].map((s) => s.trim()).filter(Boolean).join(", ");

const hasCoords = (l: Pick<Local, "lat" | "lng">) => l.lat !== undefined && l.lng !== undefined;

/** Dónde se busca el local en el mapa: coordenadas si las hay; si no, la dirección. */
const mapQuery = (l: Local) => (hasCoords(l) ? `${l.lat},${l.lng}` : `${fullAddress(l)}, Perú`);

/** «Cómo llegar» en Google Maps (abre la app en el celular con la ruta). Sin llave ni costo. */
export function directionsUrl(l: Local): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(mapQuery(l))}`;
}

export function wazeUrl(l: Local): string {
  return hasCoords(l) ? `https://waze.com/ul?ll=${l.lat},${l.lng}&navigate=yes` : `https://waze.com/ul?q=${encodeURIComponent(fullAddress(l))}&navigate=yes`;
}

/** Mapa incrustado (Maps Embed API: gratis, pide una llave de la plataforma). Sin llave, no hay mapa. */
export function embedUrl(l: Local, key: string | undefined): string | null {
  if (!key) return null;
  return `https://www.google.com/maps/embed/v1/place?key=${encodeURIComponent(key)}&q=${encodeURIComponent(mapQuery(l))}&language=es&region=PE&zoom=16`;
}

/** Lee latitud y longitud de un link largo de Google Maps (…/@-12.1,-77.0,17z o …!3d-12.1!4d-77.0). */
export function coordsFromMapsUrl(url: string): { lat: number; lng: number } | null {
  const pick = (a: string, b: string) => {
    const lat = Number(a);
    const lng = Number(b);
    return Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
  };
  const d = url.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/);
  if (d) return pick(d[1], d[2]);
  const at = url.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (at) return pick(at[1], at[2]);
  const q = url.match(/[?&](?:q|query|ll|destination)=(-?\d+(?:\.\d+)?)(?:,|%2C)(-?\d+(?:\.\d+)?)/i);
  if (q) return pick(q[1], q[2]);
  return null;
}

// ─────────── Google (schema.org) ───────────

/** Horario para schema.org: un bloque por turno con los días que lo comparten. */
export function openingHoursLd(week: WeekHours): Record<string, unknown>[] {
  const byRange = new Map<string, string[]>();
  for (const d of DAYS) for (const r of week[d.key]) {
    const k = `${r.from}-${r.to}`;
    byRange.set(k, [...(byRange.get(k) ?? []), SCHEMA_DAY[d.key]]);
  }
  return [...byRange].map(([k, days]) => {
    const [opens, closes] = k.split("-");
    return { "@type": "OpeningHoursSpecification", dayOfWeek: days, opens, closes };
  });
}

/** Cierres especiales: Google los entiende como «abre y cierra a las 00:00» ese día. */
export function closuresLd(closures: Closure[]): Record<string, unknown>[] {
  return closures.map((c) => ({ "@type": "OpeningHoursSpecification", validFrom: c.date, validThrough: c.date, opens: "00:00", closes: "00:00" }));
}
