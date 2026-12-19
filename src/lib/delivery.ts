/**
 * Tarifas de delivery por distrito (Admin › Ajustes › Tarifas de delivery).
 *
 * Cada distrito puede tener:
 * - «Precio fijo»: la tienda muestra y cobra ese monto.
 * - «A coordinar» (delivery con previa coordinación): la tienda muestra «A coordinar», el total va sin delivery
 *   y el costo se acuerda por WhatsApp. En `deliveryRates` se guarda como `null`.
 * - Inactivo: no aparece en la tienda.
 *
 * El admin guarda la lista completa en site_docs kind 'settings' (`deliveryZones`, solo la ve el equipo) y de ahí
 * salen las tarifas que leen la tienda (`storefront.checkout.deliveryRates`) y el pedido (`settings.deliveryRates`).
 */

export type DeliveryMode = "fixed" | "coordinate";
export type DeliveryZone = {
  name: string; mode: DeliveryMode; fee: string; cost: string; on: boolean;
  /** Courier que usa la marca para esa zona (ej. «Olva»). */ courier?: string;
  /** Días de entrega de esa zona, como lo escribe la marca: «2» o «3 a 5». Vacío = la anticipación general. */ days?: string;
};

/** Días mínimo y máximo de una zona (desde la compra). */
export type ZoneDays = { min: number; max: number };

/** «2» → 2 a 2; «3 a 5», «3-5», «3 – 5» → 3 a 5. Vacío o raro = null (usa la anticipación general). Tope 60. */
export function parseZoneDays(text: string | undefined): ZoneDays | null {
  const nums = (text ?? "").match(/\d+/g)?.slice(0, 2).map((n) => Math.min(60, parseInt(n, 10)));
  if (!nums?.length) return null;
  const [a, b = a] = nums;
  return { min: Math.min(a, b), max: Math.max(a, b) };
}

/** Días por zona que lee el checkout: solo las zonas activas que los tienen. */
export function zoneDaysFrom(zones: DeliveryZone[]): Record<string, ZoneDays> {
  const out: Record<string, ZoneDays> = {};
  for (const z of zones) {
    const d = parseZoneDays(z.days);
    if (z.on && z.name.trim() && d) out[z.name.trim()] = d;
  }
  return out;
}

const daysText = (d: ZoneDays | undefined) => (!d ? "" : d.min === d.max ? String(d.min) : `${d.min} a ${d.max}`);

const num = (v: string) => {
  const n = parseFloat(v.replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null;
};

const isZone = (z: unknown): z is DeliveryZone =>
  !!z && typeof z === "object" && typeof (z as DeliveryZone).name === "string" && ((z as DeliveryZone).mode === "fixed" || (z as DeliveryZone).mode === "coordinate");

/** Lista del admin: la guardada o, si aún no hay, la que sale de las tarifas publicadas (`null` = a coordinar). */
export function zonesFrom(saved: unknown, rates: Record<string, number | null>, costs: Record<string, number> = {}, couriers: Record<string, string> = {}, zoneDays: Record<string, ZoneDays> = {}): DeliveryZone[] {
  if (Array.isArray(saved) && saved.length && saved.every(isZone)) {
    return saved.map((z) => ({ name: z.name, mode: z.mode, fee: String(z.fee ?? ""), cost: String(z.cost ?? ""), on: z.on !== false, courier: typeof z.courier === "string" ? z.courier : "", days: typeof z.days === "string" ? z.days : daysText(zoneDays[z.name]) }));
  }
  return Object.entries(rates).map(([name, fee]) => ({
    courier: couriers[name] ?? "",
    days: daysText(zoneDays[name]),
    name,
    mode: fee === null ? "coordinate" : "fixed",
    fee: fee === null ? "" : String(fee),
    cost: costs[name] !== undefined ? String(costs[name]) : "",
    on: true,
  }));
}

/** Tarifas que ve la tienda: solo los distritos activos; los «a coordinar» van como `null`. */
export function ratesFrom(zones: DeliveryZone[]): Record<string, number | null> {
  const out: Record<string, number | null> = {};
  for (const z of zones) {
    if (!z.on || !z.name.trim()) continue;
    out[z.name.trim()] = z.mode === "coordinate" ? null : num(z.fee);
  }
  return out;
}

/** Courier de cada distrito activo que lo tenga (lo muestra el checkout). */
export function couriersFrom(zones: DeliveryZone[]): Record<string, string> {
  const out: Record<string, string> = {};
  for (const z of zones) if (z.on && z.name.trim() && z.courier?.trim()) out[z.name.trim()] = z.courier.trim();
  return out;
}

/** Problemas que impiden guardar (precio fijo sin monto, nombres repetidos, ninguno activo). */
export function zoneErrors(zones: DeliveryZone[]): string[] {
  const errs: string[] = [];
  const missing = zones.filter((z) => z.on && z.mode === "fixed" && num(z.fee) === null).map((z) => z.name);
  if (missing.length) errs.push(`Falta el cobro de ${missing.join(", ")} (o márcalos «A coordinar»).`);
  const seen = new Set<string>();
  for (const z of zones) {
    const k = z.name.trim().toLowerCase();
    if (seen.has(k)) errs.push(`«${z.name}» está repetido.`);
    seen.add(k);
  }
  if (!zones.some((z) => z.on)) errs.push("Deja al menos un distrito activo para que la tienda pueda ofrecer delivery.");
  return errs;
}

/** Costos promedio (solo para márgenes del admin). */
export function costsFrom(zones: DeliveryZone[]): Record<string, number> {
  const out: Record<string, number> = {};
  for (const z of zones) {
    const c = num(z.cost);
    if (c !== null) out[z.name.trim()] = c;
  }
  return out;
}
