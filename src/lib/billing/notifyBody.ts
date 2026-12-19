/** Cuerpo del aviso del hub a un producto (ver notify.ts). Sin dependencias: se prueba solo. */
export type ProductEvent = { event: "charge.paid" | "charge.void"; attempt: number; chargeId?: string; invoiceId?: number | null };

export function notificationBody(product: string, e: ProductEvent, row: Record<string, unknown>, externalId: string | null) {
  return {
    event: e.event,
    product,
    externalId,
    attempt: e.attempt,
    status: e.event === "charge.paid" ? "paid" : "void",
    kind: row.kind ?? null,
    plan: row.plan ?? null,
    amount: Number(row.amount),
    currency: (row.currency as string | undefined) ?? "PEN",
    periodStart: row.period_start ?? null,
    periodEnd: row.period_end ?? null,
    live: Boolean(row.live),
    chargeId: e.chargeId ?? null,
    invoiceId: e.invoiceId ?? null,
    at: new Date().toISOString(),
  };
}
