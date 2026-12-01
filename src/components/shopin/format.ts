import { formatPrice } from "@/lib/format";
import type { BrandStatus } from "@/lib/shopin/data";

/** Fechas y montos de Shopin, siempre en hora de Lima. */
const TZ = "America/Lima";

export const money = (n: number) => formatPrice(n);

export function date(iso: string | null, withTime = false): string {
  if (!iso) return "—";
  const d = new Date(iso.length === 10 ? `${iso}T12:00:00-05:00` : iso);
  return d.toLocaleString("es-PE", { timeZone: TZ, day: "numeric", month: "short", year: "numeric", ...(withTime ? { hour: "numeric", minute: "2-digit" } : {}) });
}

/** «hace 3 h», «hace 2 días». */
export function ago(iso: string | null, now: number): string {
  if (!iso) return "nunca";
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 60) return `hace ${min} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}

export const STATUS_CLASS: Record<BrandStatus, string> = { pilot: "piloto", active: "activa", suspended: "suspendida", closed: "baja" };

/** Hora del servidor al armar la página (Shopin siempre se arma por pedido, nunca en caché). */
export const serverNow = () => Date.now();

/** «12.3» visitas por día. */
export const perDay = (n: number, days: number) => (n / days).toLocaleString("es-PE", { maximumFractionDigits: 1 });

/** Pedidos por cada 100 visitas: «2.5 %». Sin visitas, «—». */
export const conversion = (orders: number, sessions: number) =>
  sessions > 0 ? `${((orders / sessions) * 100).toLocaleString("es-PE", { maximumFractionDigits: 1 })} %` : "—";
