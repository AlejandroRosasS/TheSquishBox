import type { Storefront } from "./types";

/**
 * Envíos y cambios de la marca (Admin › Ajustes › Entregas y cambios). Son la fuente de:
 * - los datos que Google lee de cada producto (shippingDetails y hasMerchantReturnPolicy del JSON-LD),
 * - las variables {deliveryDaysMin}, {deliveryDaysMax} y {returnDays} de las páginas Entregas y Cambios.
 * Días de preparación y de traslado en días hábiles; días de cambio en días calendario.
 */
export type Policies = {
  handlingDaysMin: number;
  handlingDaysMax: number;
  transitDaysMin: number;
  transitDaysMax: number;
  /** Código ISO 3166-2 (sin el país) de la zona de entrega, ej. "LMA" = Lima Metropolitana. Vacío = todo el país.
   *  Google solo lo acepta en EE. UU., Australia y Japón: en otros países no se envía en el JSON-LD. */
  shipRegion: string;
  /** false = la marca no acepta cambios ni devoluciones. */
  returnsAccepted: boolean;
  /** true = solo cambia productos con fallas o equivocados (no por arrepentimiento). Así lo dice la plantilla de Cambios. */
  returnsOnlyDefects: boolean;
  returnDays: number;
  /** true = el cliente paga el envío del cambio (por defecto y por arrepentimiento). false = el cambio es gratis. */
  customerPaysReturnShipping: boolean;
  /** Tarifa fija que cobra la marca por el envío del cambio (si el cliente paga). 0 = el cliente lo envía por su cuenta. */
  returnShippingFee: number;
  /** true = si el producto llegó con fallas o equivocado, el cambio es gratis aunque en otros casos lo pague el cliente. */
  defectReturnsFree: boolean;
  /**
   * Costo de envío que se le informa a Google (una sola tarifa para todo el país: Merchant Center no admite zonas en Perú).
   * 0 = automático: la tarifa MÁS ALTA de los distritos activos con precio fijo. Google pide no informar menos de lo que se
   * cobra en el checkout (si no es exacto, sobreestimar). No cambia lo que cobra la tienda.
   */
  googleShippingRate: number;
  /**
   * Anticipación mínima (días calendario desde hoy) para la fecha que elige el cliente en el checkout.
   * 0 = puede pedir para el mismo día. Para marcas que no hacen same day delivery.
   */
  deliveryLeadDays: number;
  /** Igual, para la fecha de recojo. */
  pickupLeadDays: number;
};

export const DEFAULT_POLICIES: Policies = {
  handlingDaysMin: 0,
  handlingDaysMax: 1,
  transitDaysMin: 1,
  transitDaysMax: 2,
  shipRegion: "",
  returnsAccepted: true,
  returnsOnlyDefects: true,
  returnDays: 7,
  customerPaysReturnShipping: true,
  returnShippingFee: 0,
  defectReturnsFree: false,
  googleShippingRate: 0,
  deliveryLeadDays: 0,
  pickupLeadDays: 0,
};

const days = (v: unknown, fallback: number) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? ""));
  return Number.isFinite(n) && n >= 0 ? Math.min(Math.round(n), 365) : fallback;
};

const money = (v: unknown) => {
  const n = typeof v === "number" ? v : parseFloat(String(v ?? "").replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : 0;
};

/** Lo guardado (puede venir incompleto o con números escritos a mano) → valores válidos y ordenados (mín ≤ máx). */
export function policiesOf(sf: Pick<Storefront, "policies">): Policies {
  const r = { ...DEFAULT_POLICIES, ...(sf.policies ?? {}) };
  const hMin = days(r.handlingDaysMin, DEFAULT_POLICIES.handlingDaysMin);
  const tMin = days(r.transitDaysMin, DEFAULT_POLICIES.transitDaysMin);
  return {
    handlingDaysMin: hMin,
    handlingDaysMax: Math.max(hMin, days(r.handlingDaysMax, DEFAULT_POLICIES.handlingDaysMax)),
    transitDaysMin: tMin,
    transitDaysMax: Math.max(tMin, days(r.transitDaysMax, DEFAULT_POLICIES.transitDaysMax)),
    shipRegion: typeof r.shipRegion === "string" ? r.shipRegion.trim().toUpperCase() : "",
    returnsAccepted: r.returnsAccepted !== false,
    returnsOnlyDefects: r.returnsOnlyDefects !== false,
    returnDays: days(r.returnDays, DEFAULT_POLICIES.returnDays),
    customerPaysReturnShipping: r.customerPaysReturnShipping !== false,
    returnShippingFee: money(r.returnShippingFee),
    defectReturnsFree: r.defectReturnsFree === true,
    googleShippingRate: money(r.googleShippingRate),
    deliveryLeadDays: Math.min(days(r.deliveryLeadDays, 0), 60),
    pickupLeadDays: Math.min(days(r.pickupLeadDays, 0), 60),
  };
}

/**
 * Quién paga un cambio, en los tres valores que acepta Google:
 * free = sin costo; customer = el cliente lo gestiona y paga; fixed = la marca cobra una tarifa fija (returnShippingFee).
 */
export type ReturnFeeKind = "free" | "customer" | "fixed";

export function returnFeesOf(p: Policies): { remorse: ReturnFeeKind; defect: ReturnFeeKind } {
  const remorse: ReturnFeeKind = !p.customerPaysReturnShipping ? "free" : p.returnShippingFee > 0 ? "fixed" : "customer";
  return { remorse, defect: p.defectReturnsFree ? "free" : remorse };
}

/** Variables para los textos legales: {deliveryDaysMin}, {deliveryDaysMax}, {returnDays}. */
export function policyVars(p: Policies): Record<string, string> {
  return {
    deliveryDaysMin: String(Math.max(1, p.handlingDaysMin + p.transitDaysMin)),
    deliveryDaysMax: String(Math.max(1, p.handlingDaysMax + p.transitDaysMax)),
    returnDays: String(p.returnDays),
  };
}

/** AAAA-MM-DD + n días calendario (sin líos de zona horaria: se calcula al mediodía UTC). */
export function addDaysIso(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return day;
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** «lunes 21 de diciembre» para los mensajes del checkout. */
export function longDay(day: string): string {
  const d = new Date(`${day}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? day : d.toLocaleDateString("es-PE", { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).replace(",", "");
}
