/**
 * Cuentas del cobro de planes (sin dependencias: se prueban con node --test).
 * Fechas 'AAAA-MM-DD' en hora de Lima. Montos en soles con IGV incluido.
 */

/** Mismo día del mes siguiente (31 de enero → 28/29 de febrero). */
export function addMonth(ymd: string): string {
  const [y, m, d] = ymd.split("-").map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  const last = new Date(Date.UTC(ny, nm, 0)).getUTCDate();
  return `${ny}-${String(nm).padStart(2, "0")}-${String(Math.min(d, last)).padStart(2, "0")}`;
}

export function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);

export const round2 = (n: number) => Math.round(n * 100) / 100;

/** Culqi no cobra menos de S/ 3.00: una diferencia menor no se cobra (se regala). */
export const MIN_CHARGE = 3;

export type Quote = {
  /** Cuánto se cobra hoy (0 = nada). */
  amount: number;
  /** Periodo que cubre el cobro de hoy. */
  periodStart: string;
  periodEnd: string;
  /** start = alta (sin periodo pagado vigente), upgrade = subir con periodo vigente, downgrade = baja al fin del periodo. */
  kind: "start" | "upgrade" | "downgrade";
};

/**
 * Cuánto cobrar al cambiar de plan hoy.
 * · Sin periodo pagado vigente (Free, o venció): se cobra el mes completo del plan nuevo desde hoy.
 * · Subir con periodo vigente: solo la diferencia por los días que faltan; el periodo no cambia.
 * · Bajar: no se cobra; el cambio se aplica cuando termina el periodo pagado.
 */
export function quoteChange(o: { today: string; fromPrice: number; toPrice: number; paidUntil: string | null }): Quote {
  const active = o.paidUntil != null && o.paidUntil > o.today && o.fromPrice > 0;
  if (!active) return { amount: round2(o.toPrice), periodStart: o.today, periodEnd: addMonth(o.today), kind: "start" };
  const paidUntil = o.paidUntil as string;
  if (o.toPrice <= o.fromPrice) return { amount: 0, periodStart: paidUntil, periodEnd: paidUntil, kind: "downgrade" };
  // Largo del periodo actual: el mes que termina en paidUntil.
  const [y, m, d] = paidUntil.split("-").map(Number);
  const prevStart = m === 1 ? `${y - 1}-12-${String(d).padStart(2, "0")}` : `${y}-${String(m - 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const total = Math.max(1, daysBetween(prevStart, paidUntil));
  const left = Math.min(total, Math.max(0, daysBetween(o.today, paidUntil)));
  const diff = round2(((o.toPrice - o.fromPrice) * left) / total);
  return { amount: diff < MIN_CHARGE ? 0 : diff, periodStart: o.today, periodEnd: paidUntil, kind: "upgrade" };
}

/** ¿Toca intentar el cobro hoy estando en gracia? (día 0 y los días de reintento contados desde el inicio de la gracia). */
export function retryToday(o: { today: string; graceStart: string; retryDays: number[] }): boolean {
  const n = daysBetween(o.graceStart, o.today);
  return n === 0 || o.retryDays.includes(n);
}

/** Fin del periodo de un servicio adicional que empieza en `start`: pago único = mismo día; mensual = +1 mes; anual = +12 meses. */
export function servicePeriodEnd(start: string, billing: "once" | "monthly" | "yearly"): string {
  if (billing === "once") return start;
  let d = addMonth(start);
  if (billing === "yearly") for (let i = 1; i < 12; i++) d = addMonth(d);
  return d;
}
