import type { PlaceDetails, PlacePeriod } from "./shopin/places";
import { DAYS, MODE_LABEL, fmtRanges, type DayKey, type Local, type TimeRange, type WeekHours, emptyWeek } from "./locales";

/**
 * Revisión de la ficha de Google Maps de un local: compara lo que Google muestra (Places, ficha pública) con lo que
 * la marca tiene en Admin › Tiendas físicas. No cambia nada en Google: dice qué corregir y dónde.
 * Puro (sin red): sirve en el navegador y en el servidor.
 */

export type CheckState = "ok" | "diff" | "missing" | "info";
export type GbpCheck = { key: string; label: string; state: CheckState; web?: string; google?: string; fix?: string };

const GOOGLE_DAY: DayKey[] = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
const hhmm = (p: { hour: number; minute: number }) => `${String(p.hour).padStart(2, "0")}:${String(p.minute ?? 0).padStart(2, "0")}`;

/** Horario de Google → semana del admin. Abierto 24 h = 00:00–23:59; un turno que pasa la medianoche se corta en 23:59. */
export function weekFromPeriods(periods: PlacePeriod[]): WeekHours {
  const week = emptyWeek();
  // Abierto siempre (24/7): Google manda un solo tramo que abre el domingo a las 00:00 y no cierra.
  if (periods.length === 1 && !periods[0].close) {
    for (const d of DAYS) week[d.key] = [{ from: "00:00", to: "23:59" }];
    return week;
  }
  for (const p of periods) {
    const day = GOOGLE_DAY[p.open?.day ?? -1];
    if (!day) continue;
    if (!p.close) {
      // Sin cierre = abierto todo el día (Google lo manda así para 24 h).
      week[day].push({ from: "00:00", to: "23:59" });
      continue;
    }
    const from = hhmm(p.open);
    const to = p.close.day === p.open.day ? hhmm(p.close) : "23:59";
    if (from < to || to === "00:00") week[day].push({ from, to: to === "00:00" ? "23:59" : to });
  }
  for (const d of DAYS) week[d.key].sort((a, b) => a.from.localeCompare(b.from));
  return week;
}

const sameRanges = (a: TimeRange[], b: TimeRange[]) => a.length === b.length && a.every((r, i) => r.from === b[i].from && r.to === b[i].to);

/** Sin tildes, minúsculas, solo letras y números. */
const norm = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
/** Últimos 9 dígitos (celular o fijo de Perú sin el 51). */
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").slice(-9);
const hostOf = (u: string) => {
  try {
    return new URL(u).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

/** Las palabras de la dirección de la web (calle y número) aparecen en la de Google. */
function sameAddress(web: string, google: string): boolean {
  const g = ` ${norm(google)} `;
  const words = norm(web).split(" ").filter((w) => w.length > 1 || /\d/.test(w));
  const numbers = words.filter((w) => /\d/.test(w));
  // El número de la puerta es lo que más importa; sin número, al menos la mayoría de palabras.
  if (numbers.length && !numbers.every((n) => g.includes(` ${n} `))) return false;
  const hits = words.filter((w) => g.includes(` ${w} `) || g.includes(w)).length;
  return words.length > 0 && hits / words.length >= 0.6;
}

const STATUS_LABEL: Record<string, string> = {
  CLOSED_TEMPORARILY: "Cerrado temporalmente",
  CLOSED_PERMANENTLY: "Cerrado permanentemente",
};

/**
 * Compara un local con su ficha de Google.
 * @param storeHost dominio de la tienda (thesquishbox.com) para revisar el sitio web de la ficha.
 */
export function checkLocal(l: Local, g: PlaceDetails, storeHost: string): GbpCheck[] {
  const out: GbpCheck[] = [];
  const where = "En Google Business › Editar perfil";

  if (g.status && g.status !== "OPERATIONAL")
    out.push({ key: "status", label: "Estado", state: "diff", google: STATUS_LABEL[g.status] ?? g.status, web: "Abierto", fix: `${where} › Horario › «Abierto». Si es un error, la ficha puede dejar de salir en búsquedas.` });

  const nameOk = l.name.trim() && norm(g.name).includes(norm(l.name));
  out.push(
    nameOk
      ? { key: "name", label: "Nombre", state: "ok", google: g.name }
      : { key: "name", label: "Nombre", state: "info", web: l.name || "—", google: g.name, fix: "En Google va el nombre real de la marca, sin palabras de relleno (Google penaliza «tienda de regalos barata»). Si difiere a propósito, está bien." },
  );

  const addrOk = !!l.address.trim() && sameAddress(l.address, g.address);
  out.push(
    addrOk
      ? { key: "address", label: "Dirección", state: "ok", google: g.address }
      : { key: "address", label: "Dirección", state: "diff", web: [l.address, l.district, l.city].filter(Boolean).join(", ") || "—", google: g.address || "—", fix: "Tiene que ser la misma en la web y en Google. Corrige la que esté mal: aquí arriba o en Google Business › Editar perfil › Ubicación." },
  );

  const phones = [l.phone, l.whatsapp].map(digits).filter(Boolean);
  if (!g.phone) out.push({ key: "phone", label: "Teléfono", state: "missing", web: l.phone || l.whatsapp || "—", fix: `${where} › Contacto › Teléfono. Pon el mismo que en la web.` });
  else if (phones.length && !phones.includes(digits(g.phone))) out.push({ key: "phone", label: "Teléfono", state: "diff", web: l.phone || l.whatsapp, google: g.phone, fix: "Que coincidan: el cliente llama al que ve en Google." });
  else out.push({ key: "phone", label: "Teléfono", state: phones.length ? "ok" : "info", google: g.phone, ...(phones.length ? {} : { fix: "La web no tiene teléfono del local: puedes ponerlo arriba." }) });

  const site = g.website ? hostOf(g.website) : "";
  const host = storeHost.replace(/^www\./, "").toLowerCase();
  if (!g.website) out.push({ key: "web", label: "Sitio web", state: "missing", fix: `${where} › Contacto › Sitio web: pon la página de este local en tu tienda.` });
  else if (host && site !== host && !site.endsWith(`.${host}`)) out.push({ key: "web", label: "Sitio web", state: "diff", web: host, google: g.website, fix: "La ficha lleva a otra web (a veces Instagram). Pon tu tienda: así Google conecta la ficha con tus productos." });
  else out.push({ key: "web", label: "Sitio web", state: "ok", google: g.website });

  if (!g.periods) {
    out.push({ key: "hours", label: "Horario", state: "missing", web: l.mode === "appointment" ? `${MODE_LABEL.appointment}` : undefined, fix: l.mode === "appointment" ? `${where} › Horario: marca «Sin horario» o pon el de citas, y agrega el link de reservas.` : `${where} › Horario: pon el mismo de la web.` });
  } else if (l.mode === "appointment") {
    out.push({ key: "hours", label: "Horario", state: "info", web: MODE_LABEL.appointment, fix: "Este local atiende solo con cita: en Google pon el horario de citas y, en Reservas, el link de tu página de citas." });
  } else {
    const gw = weekFromPeriods(g.periods);
    const bad = DAYS.filter((d) => !sameRanges(l.hours[d.key], gw[d.key]));
    if (!bad.length) out.push({ key: "hours", label: "Horario", state: "ok", google: "Igual al de la web" });
    else
      for (const d of bad)
        out.push({ key: `hours-${d.key}`, label: `Horario del ${d.label.toLowerCase()}`, state: "diff", web: fmtRanges(l.hours[d.key]), google: fmtRanges(gw[d.key]), fix: `Corrige el que esté mal: arriba, en Atención, o en Google Business › Editar perfil › Horario.` });
  }

  out.push(
    g.photos >= 5
      ? { key: "photos", label: "Fotos en Google", state: "ok", google: g.photos >= 10 ? "10 o más" : String(g.photos) }
      : { key: "photos", label: "Fotos en Google", state: "missing", google: String(g.photos), fix: "Sube fachada, interior, productos y equipo. Las fichas con fotos reciben más visitas; agrega nuevas cada mes." },
  );

  out.push(
    g.reviews >= 10
      ? { key: "reviews", label: "Reseñas", state: "ok", google: `${g.rating?.toFixed(1) ?? "—"} ★ · ${g.reviews} reseñas` }
      : { key: "reviews", label: "Reseñas", state: "info", google: g.reviews ? `${g.rating?.toFixed(1) ?? "—"} ★ · ${g.reviews} ${g.reviews === 1 ? "reseña" : "reseñas"}` : "Sin reseñas", fix: "Pide reseñas a tus clientes desde Admin › Reseñas (link de Google por WhatsApp) y respóndelas todas." },
  );

  return out;
}

export const CHECK_LABEL: Record<CheckState, string> = { ok: "Bien", diff: "No coincide", missing: "Falta", info: "Revisa" };
export const CHECK_ST: Record<CheckState, string> = { ok: "entregado", diff: "error", missing: "pend", info: "nuevo" };
