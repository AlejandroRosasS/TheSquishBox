/**
 * Monedas del hub de cobros. Sin dependencias de Next ni de la base (se prueba sola).
 *
 * · Soles siempre. Dólares solo si el ajuste «billing_hub» de Shopin › Cobros los prende, y eso se hace recién
 *   cuando Culqi habilita dólares en la cuenta de la empresa: el hub nunca cobra en una moneda que no declaró.
 * · Shopin (sus planes y servicios) cobra solo en soles.
 */

export const CURRENCIES = ["PEN", "USD"] as const;
export type Currency = (typeof CURRENCIES)[number];

/** Mínimo que acepta Culqi por cargo. PEN: S/ 3.00. USD: US$ 1.00, POR CONFIRMAR con Culqi al habilitar dólares. */
export const MIN_CHARGE: Record<Currency, number> = { PEN: 3, USD: 1 };

export const isCurrency = (v: unknown): v is Currency => typeof v === "string" && (CURRENCIES as readonly string[]).includes(v);

/** Monto con su moneda: «S/ 19.90» o «US$ 49.00» (en Perú «$» a secas es ambiguo). */
export function money(amount: number, currency: string | null | undefined = "PEN"): string {
  const n = Number(amount).toFixed(2);
  return currency === "USD" ? `US$ ${n}` : `S/ ${n}`;
}

/** Monedas que el hub cobra de verdad, desde platform_settings «billing_hub». Soles siempre, primero. */
export function hubCurrencies(raw: unknown): Currency[] {
  const r = (raw && typeof raw === "object" ? raw : {}) as { currencies?: unknown };
  const list = Array.isArray(r.currencies) ? r.currencies.filter(isCurrency) : [];
  return CURRENCIES.filter((c) => c === "PEN" || list.includes(c));
}

/**
 * Moneda de un pedido de cobro. Sin el campo: soles (como antes). Una moneda que el hub no cobra es un error:
 * nunca se cae a soles con el número de otra moneda.
 */
export function chargeCurrency(raw: unknown, enabled: readonly Currency[]): Currency | string {
  if (raw === undefined || raw === null || raw === "") return "PEN";
  if (!isCurrency(raw)) return "currency debe ser PEN o USD.";
  if (!enabled.includes(raw)) return `El hub todavía no cobra en ${raw}. Monedas habilitadas: ${enabled.join(", ")}.`;
  return raw;
}
