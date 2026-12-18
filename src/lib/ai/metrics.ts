/**
 * Números del negocio que se calculan sin IA (gratis, para todos los planes): sell-through, margen, ticket promedio,
 * ventas por periodo, clientes y meta de reseñas. La IA parte de estos números para interpretarlos.
 * Sin dependencias de servidor: lo usan el servidor (herramientas de «Pregúntale a tu negocio») y el navegador.
 */

export type BizVariant = { key: string; label: string; price: number; stock: number | null; cost: number | null };
export type BizProduct = { id: string; name: string; line: string; status: string; variants: BizVariant[] };
export type BizLine = { product: string; variant: string; name: string; qty: number; price: number; cost: number | null; campaign: string | null };
/** Una venta: pedido de la web (store/party) o venta registrada a mano (Instagram, ferias, otros). */
export type BizSale = {
  ref: string;
  day: string;
  channel: string;
  kind: "store" | "party" | "manual";
  status: string;
  total: number;
  delivery: number;
  lines: BizLine[];
  /** Solo el nombre de pila: nunca el celular ni el correo. */
  customer: string | null;
  /** Clave interna para reconocer al mismo cliente (no es su celular). */
  custKey: string | null;
  district: string | null;
};
export type BizReview = { id: string; rating: number; body: string; product: string; status: string; day: string; replied: boolean };
export type BizSnapshot = {
  today: string;
  products: BizProduct[];
  lines: { id: string; name: string }[];
  sales: BizSale[];
  reviews: BizReview[];
  traffic: { day: string; visits: number }[];
  /** Pedidos entregados en los últimos 60 días sin reseña ni pedido de reseña. */
  reviewable: { ref: string; day: string; customer: string | null; products: string[] }[];
  appointments: { day: string; status: string; type: string }[];
  /** Clientes con permiso de promociones (para «¿a quién le escribo?»). */
  consented: number;
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const pct = (a: number, b: number) => (b > 0 ? Math.round((a / b) * 1000) / 10 : null);

/** AAAA-MM-DD + n días. */
export function addDays(day: string, n: number): string {
  const d = new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

const inRange = (day: string, from: string, to: string) => day >= from && day <= to;
const lineRev = (l: BizLine) => l.price * l.qty;

/** Costo de una línea: el que quedó guardado en la venta o el costo actual del producto. */
function lineCost(snap: BizSnapshot, l: BizLine): number | null {
  if (l.cost != null) return l.cost * l.qty;
  const v = snap.products.find((p) => p.id === l.product)?.variants.find((x) => x.key === l.variant || x.label === l.variant);
  return v?.cost != null ? v.cost * l.qty : null;
}

export type ProductStat = {
  id: string;
  name: string;
  line: string;
  units30: number;
  units90: number;
  revenue90: number;
  /** Margen bruto (ingresos − costo de productos) en 90 días; null si no hay costos cargados. */
  margin90: number | null;
  marginPct: number | null;
  /** Unidades en stock (todas las opciones); null = vende sin contar stock. */
  stock: number | null;
  /** Vendido ÷ (vendido + stock), en %. null si no cuenta stock. */
  sellThrough30: number | null;
  sellThrough90: number | null;
  /** Días que alcanza el stock al ritmo de los últimos 30 días. */
  daysLeft: number | null;
  price: number | null;
  status: string;
};

/** Sell-through, margen y stock por producto (sin IA). */
export function productStats(snap: BizSnapshot): ProductStat[] {
  const from30 = addDays(snap.today, -29);
  const from90 = addDays(snap.today, -89);
  return snap.products
    .filter((p) => p.status !== "draft")
    .map((p) => {
      let u30 = 0, u90 = 0, rev = 0, cost = 0, costKnown = true;
      for (const s of snap.sales) {
        if (s.day < from90) continue;
        for (const l of s.lines) {
          if (l.product !== p.id) continue;
          u90 += l.qty;
          rev += lineRev(l);
          const c = lineCost(snap, l);
          if (c == null) costKnown = false;
          else cost += c;
          if (s.day >= from30) u30 += l.qty;
        }
      }
      const tracked = p.variants.some((v) => v.stock != null);
      const stock = tracked ? p.variants.reduce((a, v) => a + Math.max(0, v.stock ?? 0), 0) : null;
      const prices = p.variants.map((v) => v.price).filter((n) => n > 0);
      const margin = u90 && costKnown ? r2(rev - cost) : null;
      return {
        id: p.id,
        name: p.name,
        line: snap.lines.find((l) => l.id === p.line)?.name ?? p.line,
        units30: u30,
        units90: u90,
        revenue90: r2(rev),
        margin90: margin,
        marginPct: margin != null ? pct(margin, rev) : null,
        stock,
        sellThrough30: stock != null && u30 + stock > 0 ? pct(u30, u30 + stock) : null,
        sellThrough90: stock != null && u90 + stock > 0 ? pct(u90, u90 + stock) : null,
        daysLeft: stock != null && u30 > 0 ? Math.round(stock / (u30 / 30)) : null,
        price: prices.length ? Math.min(...prices) : null,
        status: p.status,
      };
    });
}

export type PeriodTotals = { from: string; to: string; orders: number; units: number; revenue: number; margin: number | null; ticket: number | null; byChannel: Record<string, number> };

/** Totales de un periodo (ingresos de productos, sin delivery). */
export function periodTotals(snap: BizSnapshot, from: string, to: string): PeriodTotals {
  const list = snap.sales.filter((s) => inRange(s.day, from, to));
  let units = 0, rev = 0, cost = 0, costKnown = true;
  const byChannel: Record<string, number> = {};
  for (const s of list) {
    for (const l of s.lines) {
      units += l.qty;
      rev += lineRev(l);
      byChannel[s.channel] = r2((byChannel[s.channel] ?? 0) + lineRev(l));
      const c = lineCost(snap, l);
      if (c == null) costKnown = false;
      else cost += c;
    }
  }
  return { from, to, orders: list.length, units, revenue: r2(rev), margin: costKnown && rev ? r2(rev - cost) : null, ticket: list.length ? r2(rev / list.length) : null, byChannel };
}

/** Ventas agrupadas por día, semana (lunes) o mes. */
export function salesSeries(snap: BizSnapshot, from: string, to: string, by: "day" | "week" | "month"): { period: string; orders: number; revenue: number; units: number }[] {
  const key = (day: string) => {
    if (by === "day") return day;
    if (by === "month") return day.slice(0, 7);
    const d = new Date(`${day}T12:00:00Z`);
    return addDays(day, -((d.getUTCDay() + 6) % 7));
  };
  const m = new Map<string, { period: string; orders: number; revenue: number; units: number }>();
  for (const s of snap.sales) {
    if (!inRange(s.day, from, to)) continue;
    const k = key(s.day);
    const row = m.get(k) ?? { period: k, orders: 0, revenue: 0, units: 0 };
    row.orders += 1;
    for (const l of s.lines) {
      row.revenue = r2(row.revenue + lineRev(l));
      row.units += l.qty;
    }
    m.set(k, row);
  }
  return [...m.values()].sort((a, b) => a.period.localeCompare(b.period));
}

export type CustomerStat = { customer: string; district: string | null; orders: number; spent: number; first: string; last: string; daysSince: number; products: string[] };

/** Clientes reconocidos (mismo celular o nombre), con nombre de pila, distrito y compras. */
export function customerStats(snap: BizSnapshot): CustomerStat[] {
  const m = new Map<string, CustomerStat>();
  for (const s of snap.sales) {
    if (!s.custKey) continue;
    const c = m.get(s.custKey) ?? { customer: s.customer ?? "Cliente", district: s.district, orders: 0, spent: 0, first: s.day, last: s.day, daysSince: 0, products: [] };
    c.orders += 1;
    c.spent = r2(c.spent + s.lines.reduce((a, l) => a + lineRev(l), 0));
    if (s.day < c.first) c.first = s.day;
    if (s.day > c.last) {
      c.last = s.day;
      c.district = s.district ?? c.district;
    }
    for (const l of s.lines) if (!c.products.includes(l.name)) c.products.push(l.name);
    m.set(s.custKey, c);
  }
  const t = Date.parse(`${snap.today}T12:00:00Z`);
  return [...m.values()].map((c) => ({ ...c, daysSince: Math.round((t - Date.parse(`${c.last}T12:00:00Z`)) / 86_400_000), products: c.products.slice(0, 8) }));
}

export type ReviewGoal = {
  count: number;
  average: number | null;
  /** Meta de promedio (la siguiente décima redonda, mínimo 4.5, máximo 4.9). */
  target: number;
  /** Reseñas de 5 estrellas que faltan para llegar a la meta. */
  needed: number;
  /** Entregados sin reseña en los últimos 60 días (a quién pedírsela). */
  pending: number;
  /** % de pedidos entregados que dejan reseña. */
  rate: number | null;
};

/** Cuántas reseñas de 5 estrellas faltan para subir el promedio (solo las publicadas cuentan en la tienda y Google). */
export function reviewGoal(snap: BizSnapshot): ReviewGoal {
  const pub = snap.reviews.filter((r) => r.status === "approved");
  const n = pub.length;
  const sum = pub.reduce((a, r) => a + r.rating, 0);
  const avg = n ? sum / n : null;
  const target = avg == null ? 4.8 : Math.min(4.9, Math.max(4.5, Math.floor(avg * 10 + 1e-9) / 10 + 0.1));
  // (sum + 5x) / (n + x) >= target  →  x >= (target·n − sum) / (5 − target)
  const need = avg == null ? 5 : Math.max(0, Math.ceil((target * n - sum) / (5 - target) - 1e-9));
  const delivered = snap.sales.filter((s) => s.kind !== "manual" && s.status === "delivered").length;
  return { count: n, average: avg == null ? null : Math.round(avg * 100) / 100, target: Math.round(target * 10) / 10, needed: need, pending: snap.reviewable.length, rate: delivered ? Math.min(100, pct(snap.reviews.length, delivered) ?? 0) : null };
}

/** Lo que se muestra gratis en Ventas y Reseñas. */
export type FreeNumbers = { today: string; products: ProductStat[]; month: PeriodTotals; prevMonth: PeriodTotals; reviews: ReviewGoal; hasCosts: boolean };

export function freeNumbers(snap: BizSnapshot): FreeNumbers {
  const t = snap.today;
  const from30 = addDays(t, -29);
  return {
    today: t,
    products: productStats(snap).sort((a, b) => b.units90 - a.units90 || a.name.localeCompare(b.name)),
    month: periodTotals(snap, from30, t),
    prevMonth: periodTotals(snap, addDays(from30, -30), addDays(from30, -1)),
    reviews: reviewGoal(snap),
    hasCosts: snap.products.some((p) => p.variants.some((v) => v.cost != null && v.cost > 0)),
  };
}
