import type { Storefront } from "./types";

/**
 * Días en que la marca se toma un respiro (Admin › Ajustes › Delivery › Días sin atención o sin entregas).
 * - closed: no atiende. La tienda no recibe pedidos ese día y tampoco se puede elegir para delivery ni recojo.
 * - noShipping: vende, pero ese día no hay delivery ni recojo (ej. las dueñas están de viaje).
 * - noDelivery: vende y hay recojo, pero ese día no hay delivery (ej. están en una feria).
 * Se guarda en storefront.checkout.blockedDays (publicado y borrador). Fechas AAAA-MM-DD, hora de Lima, ambos extremos incluidos.
 */
export type BlockKind = "closed" | "noShipping" | "noDelivery";
export type BlockedDay = { id: string; from: string; to: string; kind: BlockKind; /** Motivo opcional que ve el cliente (ej. «Estamos en una feria»). */ note: string };
export type ShipMode = "delivery" | "pickup";

export const BLOCK_KINDS: { id: BlockKind; label: string; help: string }[] = [
  { id: "closed", label: "No atendemos", help: "No se reciben pedidos ese día y tampoco hay delivery ni recojo." },
  { id: "noShipping", label: "Sin delivery ni recojo", help: "Se puede comprar, pero nadie puede elegir ese día para recibir o recoger." },
  { id: "noDelivery", label: "Sin delivery", help: "Se puede comprar y recoger, pero no hay delivery ese día." },
];

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const KINDS = new Set<BlockKind>(["closed", "noShipping", "noDelivery"]);

/** Lo guardado → lista válida (fechas reales, desde ≤ hasta), ordenada por fecha. */
export function blockedDaysOf(sf: Pick<Storefront, "checkout">): BlockedDay[] {
  const raw: unknown = sf.checkout.blockedDays;
  if (!Array.isArray(raw)) return [];
  const out: BlockedDay[] = [];
  for (const r of raw as Partial<BlockedDay>[]) {
    if (!r || typeof r.from !== "string" || !ISO.test(r.from)) continue;
    const to = typeof r.to === "string" && ISO.test(r.to) ? r.to : r.from;
    const [from, until] = to < r.from ? [to, r.from] : [r.from, to];
    out.push({ id: String(r.id ?? `${from}-${until}`), from, to: until, kind: KINDS.has(r.kind as BlockKind) ? (r.kind as BlockKind) : "closed", note: typeof r.note === "string" ? r.note.trim().slice(0, 80) : "" });
  }
  return out.sort((a, b) => a.from.localeCompare(b.from));
}

/** Hoy en Lima (AAAA-MM-DD), sin importar la zona horaria del celular. */
export function limaToday(now = new Date()): string {
  return now.toLocaleDateString("en-CA", { timeZone: "America/Lima" });
}

/** Día siguiente (AAAA-MM-DD), calculado al mediodía UTC. Sin importar policies.ts para poder probarlo con node --test. */
const dayAfter = (day: string) => {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

const covers = (b: BlockedDay, day: string) => b.from <= day && day <= b.to;

/** ¿Ese día la tienda no recibe pedidos? */
export function closedOnDay(list: BlockedDay[], day: string): BlockedDay | null {
  return list.find((b) => b.kind === "closed" && covers(b, day)) ?? null;
}

/** ¿Ese día no se puede elegir para delivery (o recojo)? */
export function blocksShipping(b: BlockedDay, mode: ShipMode): boolean {
  return b.kind !== "noDelivery" || mode === "delivery";
}

export function shippingBlockOn(list: BlockedDay[], day: string, mode: ShipMode): BlockedDay | null {
  return list.find((b) => covers(b, day) && blocksShipping(b, mode)) ?? null;
}

/** Primer día desde `from` (incluido) que no está bloqueado para ese tipo de entrega. */
export function nextShippingDay(list: BlockedDay[], from: string, mode: ShipMode): string {
  let d = from;
  for (let i = 0; i < 400; i++) {
    const b = shippingBlockOn(list, d, mode);
    if (!b) return d;
    d = dayAfter(b.to);
  }
  return d;
}

/** Primer día desde `from` en que la tienda vuelve a recibir pedidos. */
export function nextOpenDay(list: BlockedDay[], from: string): string {
  let d = from;
  for (let i = 0; i < 400; i++) {
    const b = closedOnDay(list, d);
    if (!b) return d;
    d = dayAfter(b.to);
  }
  return d;
}

/** Bloqueos que todavía no terminan y afectan a ese tipo de entrega. */
export function upcomingBlocks(list: BlockedDay[], today: string, mode: ShipMode): BlockedDay[] {
  return list.filter((b) => b.to >= today && blocksShipping(b, mode));
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const parts = (iso: string) => {
  const [y, m, d] = iso.split("-").map(Number);
  return { y, m: MONTHS[m - 1] ?? "", d };
};

/** «25 de diciembre», «del 24 al 27 de diciembre», «del 30 de diciembre al 2 de enero». */
export function rangeLabel(b: Pick<BlockedDay, "from" | "to">): string {
  const a = parts(b.from);
  const z = parts(b.to);
  if (b.from === b.to) return `${a.d} de ${a.m}`;
  if (a.y === z.y && a.m === z.m) return `del ${a.d} al ${z.d} de ${z.m}`;
  return `del ${a.d} de ${a.m} al ${z.d} de ${z.m}`;
}
