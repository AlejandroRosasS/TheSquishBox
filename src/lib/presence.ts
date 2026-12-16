/**
 * Presencia comercial de la marca (Shopin › Ficha › Presencia comercial, se guarda en el doc «tenant»).
 * Decide qué datos estructurados se generan, qué pasos pide la lista de lanzamiento y qué revisa el puntaje SEO.
 * Sin dependencias de servidor.
 *
 * Tres direcciones distintas, cada una en su lugar:
 * - Dirección fiscal (razón social y RUC): Admin › Ajustes › Contacto y empresa. Va en los textos legales.
 * - Dirección pública de atención: Admin › Tiendas físicas (locales). Solo si la marca recibe clientes.
 * - Zonas de cobertura: aquí (ciudad o país) más los distritos de Admin › Ajustes › Tarifas de delivery.
 */
import type { Tenant } from "./types";
import { publicLocales } from "./locales";

export type PresenceMode = "online" | "physical" | "showroom" | "home" | "hybrid";
export type CoverageKind = "districts" | "city" | "country";

export type Presence = {
  mode: PresenceMode;
  /** País objetivo (ISO de 2 letras). */
  country: string;
  /** Ciudad objetivo (la que va en los títulos y en las zonas). */
  city: string;
  /** Hasta dónde llega: distritos de delivery, toda la ciudad o todo el país. */
  coverage: CoverageKind;
  /** Zonas extra que no son distritos de delivery (por ejemplo «Lima Metropolitana», «Callao»). */
  areas: string[];
  /** false = todavía no se eligió en Shopin (se deduce de los locales). */
  set: boolean;
};

export const PRESENCE_MODES: { id: PresenceMode; label: string; help: string }[] = [
  { id: "online", label: "Tienda exclusivamente online", help: "Vende por la web y entrega por delivery o envío. No recibe clientes." },
  { id: "physical", label: "Tienda física abierta al público", help: "Tiene local con horario; la web es su vitrina." },
  { id: "showroom", label: "Showroom o atención previa cita", help: "Recibe clientes solo con cita." },
  { id: "home", label: "Atención en domicilio del cliente", help: "Va a la casa u oficina del cliente (servicios, instalaciones)." },
  { id: "hybrid", label: "Tienda online y física", help: "Vende por la web y además tiene local." },
];

export const COVERAGE_LABEL: Record<CoverageKind, string> = {
  districts: "Solo los distritos de delivery",
  city: "Toda la ciudad",
  country: "Todo el país",
};

export const MODE_LABEL: Record<PresenceMode, string> = Object.fromEntries(PRESENCE_MODES.map((m) => [m.id, m.label])) as Record<PresenceMode, string>;

const isMode = (v: unknown): v is PresenceMode => PRESENCE_MODES.some((m) => m.id === v);
const isCoverage = (v: unknown): v is CoverageKind => v === "districts" || v === "city" || v === "country";
const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");

/** ¿La marca recibe clientes en un lugar propio? */
export const hasVenue = (m: PresenceMode) => m === "physical" || m === "showroom" || m === "hybrid";
/** ¿La marca vende por la web? */
export const sellsOnline = (m: PresenceMode) => m === "online" || m === "hybrid" || m === "home";

/** Presencia guardada o, si nunca se eligió, la que se deduce: con locales publicados = online y física. */
export function presenceOf(tenant: Pick<Tenant, "presence" | "locales" | "city" | "locale">): Presence {
  const raw = (tenant.presence ?? {}) as Partial<Presence>;
  const country = (str(raw.country) || tenant.locale.split("-")[1] || "PE").toUpperCase().slice(0, 2);
  const set = isMode(raw.mode);
  const mode: PresenceMode = set ? (raw.mode as PresenceMode) : publicLocales(tenant).length ? "hybrid" : "online";
  return {
    mode,
    country,
    city: str(raw.city) || str(tenant.city),
    coverage: isCoverage(raw.coverage) ? raw.coverage : "districts",
    areas: Array.isArray(raw.areas) ? [...new Set(raw.areas.map(str).filter(Boolean))].slice(0, 30) : [],
    set,
  };
}

/** Limpia lo que llega del formulario de Shopin (null = inválido). */
export function cleanPresence(raw: unknown): Omit<Presence, "set"> | null {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  if (!isMode(r.mode) || !isCoverage(r.coverage)) return null;
  const country = str(r.country).toUpperCase();
  if (!/^[A-Z]{2}$/.test(country)) return null;
  const city = str(r.city).slice(0, 80);
  const areas = (Array.isArray(r.areas) ? r.areas : typeof r.areas === "string" ? r.areas.split(/[\n,]/) : [])
    .map(str)
    .filter((a) => a.length > 0 && a.length <= 80);
  return { mode: r.mode, country, city, coverage: r.coverage, areas: [...new Set(areas)].slice(0, 30) };
}

/** Distritos activos de delivery (los que ve la tienda). */
export const deliveryDistricts = (rates: Record<string, number | null> | undefined) => Object.keys(rates ?? {}).filter((d) => d.trim());

/** Zonas que atiende la marca, en palabras (para Shopin y el puntaje). */
export function coverageText(p: Presence, districts: string[]): string {
  const extra = p.areas.length ? ` + ${p.areas.join(", ")}` : "";
  if (p.coverage === "country") return `Todo el país (${p.country})${extra}`;
  if (p.coverage === "city") return `${p.city || "La ciudad"}${extra}`;
  return districts.length ? `${districts.length} ${districts.length === 1 ? "distrito" : "distritos"}${p.city ? ` de ${p.city}` : ""}${extra}` : `Sin distritos de delivery activos${extra}`;
}

/** areaServed de schema.org: país, ciudad o cada distrito (dentro de la ciudad), más las zonas extra. */
export function areaServedLd(p: Presence, districts: string[]): unknown {
  const country = { "@type": "Country", name: p.country };
  const city = p.city ? { "@type": "City", name: p.city, containedInPlace: country } : null;
  const extra = p.areas.map((name) => ({ "@type": "AdministrativeArea", name, ...(city ? { containedInPlace: city } : { containedInPlace: country }) }));
  if (p.coverage === "country") return extra.length ? [country, ...extra] : country;
  if (p.coverage === "city" || !districts.length) {
    const base = city ?? country;
    return extra.length ? [base, ...extra] : base;
  }
  return [...districts.map((name) => ({ "@type": "AdministrativeArea", name, ...(city ? { containedInPlace: city } : { containedInPlace: country }) })), ...extra];
}
