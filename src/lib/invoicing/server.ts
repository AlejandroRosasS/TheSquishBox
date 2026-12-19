import type { SupabaseClient } from "@supabase/supabase-js";
import { sendTeamEmail } from "@/lib/team/email";
import { SHOPIN_NAME } from "@/lib/shopin/mode";
import { money } from "@/lib/billing/currency";
import { noticeRetryDue, type ReceiptType } from "./rules";

/**
 * Comprobantes de los planes (fase 1: emisión manual en SUNAT SOL). Solo servidor (clave secreta).
 *
 * · confirmPaid(): TODAS las vías que confirman un cobro (respuesta de Culqi, webhook, revisión en Shopin)
 *   pasan por billing_charge_paid() en la base: un chr_ = una fila pagada = un comprobante.
 * · El correo al contador sale después; si falla, el comprobante queda igual y el aviso se reintenta
 *   (cron de avisos de Shopin, cada 15 min, o el botón «Reenviar aviso»).
 */

export type InvoicingSettings = { issuerRuc: string; issuerName: string; accountantEmails: string[]; autoSeries: Partial<Record<ReceiptType, string>> };

export function invoicingFrom(raw: unknown): InvoicingSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const auto = (r.autoSeries && typeof r.autoSeries === "object" ? r.autoSeries : {}) as Record<string, unknown>;
  return {
    issuerRuc: typeof r.issuerRuc === "string" ? r.issuerRuc : "",
    issuerName: typeof r.issuerName === "string" ? r.issuerName : "",
    accountantEmails: Array.isArray(r.accountantEmails) ? r.accountantEmails.filter((x): x is string => typeof x === "string") : [],
    autoSeries: { factura: typeof auto.factura === "string" ? auto.factura : "", boleta: typeof auto.boleta === "string" ? auto.boleta : "" },
  };
}

export async function invoicingSettings(db: SupabaseClient): Promise<InvoicingSettings> {
  const { data } = await db.from("platform_settings").select("value").eq("key", "invoicing").maybeSingle();
  return invoicingFrom(data?.value);
}

/** Dirección pública de Shopin para los links de los correos. */
export const shopinBase = () => (process.env.SHOPIN_URL?.trim() || "https://shopin.prep4sales.com").replace(/\/+$/, "");

export type Paid = {
  transitioned: boolean;
  invoice_id: number;
  invoice_new: boolean;
  /** null en cobros de otros productos del hub (Qoti, …): ahí manda account_id. */
  tenant_id: string | null;
  product?: string;
  account_id?: number | null;
  kind: "start" | "upgrade" | "renewal" | "service";
  /** pro | deluxe en Shopin; null en los servicios adicionales; en otros productos, el id de plan que mande el producto. */
  plan: string | null;
  /** Solo servicios adicionales (migración 0043). */
  service_order_id?: number | null;
  period_start: string;
  period_end: string;
  amount: number;
  /** PEN o USD (0056); antes de la migración no viene y es PEN. */
  currency?: string;
  live: boolean;
};

/**
 * Marca pagado el intento `attempt` con el cobro `chargeId` de Culqi y deja su comprobante pendiente.
 * Idempotente: repetirlo (o que llegue a la vez por dos vías) no crea nada nuevo.
 */
export async function confirmPaid(db: SupabaseClient, attempt: number, chargeId: string, amount: number, actor: string | null = null, note: string | null = null, currency?: string): Promise<Paid> {
  // La moneda solo viaja si se sabe (cobros del hub y webhook): la base la compara con la del intento (0056).
  const args = { p_attempt: attempt, p_charge_id: chargeId, p_amount: amount, p_actor: actor, p_note: note, ...(currency ? { p_currency: currency } : {}) };
  const { data, error } = await db.rpc("billing_charge_paid", args);
  if (error || !data) throw new Error(`billing_charge_paid: ${error?.message ?? "sin respuesta"}`);
  const p = data as Paid;
  if (p.invoice_new) {
    // El correo nunca frena el cobro: si falla, queda para reintentar.
    await sendInvoiceNotice(db, p.invoice_id).catch((e) => console.error("[comprobantes] aviso", p.invoice_id, e instanceof Error ? e.message : e));
  }
  return p;
}

type InvoiceRow = {
  id: number;
  tenant_id: string | null;
  product: string;
  live: boolean;
  currency: string;
  doc_type: ReceiptType;
  customer: { docType?: string; doc?: string; name?: string; address?: string; email?: string };
  description: string;
  amount: number;
  base: number;
  igv: number;
  paid_at: string;
  charge_id: string;
};

/** Para quién va el aviso: el contador (cobros reales) o los dueños de Shopin (cobros de prueba). */
async function recipients(db: SupabaseClient, live: boolean): Promise<string[]> {
  if (live) return (await invoicingSettings(db)).accountantEmails;
  const { data } = await db.from("platform_admins").select("user_id").eq("role", "owner");
  const out: string[] = [];
  for (const a of (data ?? []) as { user_id: string }[]) {
    const { data: u } = await db.auth.admin.getUserById(a.user_id);
    if (u.user?.email) out.push(u.user.email.toLowerCase());
  }
  return out;
}

/**
 * Manda (o reintenta) el correo al contador de un comprobante. Solo un envío a la vez por comprobante
 * (billing_invoice_notice_claim). No toca el estado del comprobante ni la reserva.
 */
export async function sendInvoiceNotice(db: SupabaseClient, invoiceId: number, force = false): Promise<{ ok: true } | { ok: false; message: string }> {
  if (force) await db.from("billing_invoices").update({ notice_status: "failed" }).eq("id", invoiceId).eq("notice_status", "sent");
  const { data: attempt, error: claimErr } = await db.rpc("billing_invoice_notice_claim", { p_id: invoiceId });
  if (claimErr) return { ok: false, message: claimErr.message };
  if (attempt == null) return { ok: false, message: "El aviso ya se está enviando o ya se envió." };
  const fail = async (message: string) => {
    await db.from("billing_invoices").update({ notice_status: "failed", notice_error: message.slice(0, 300) }).eq("id", invoiceId);
    return { ok: false as const, message };
  };
  const { data: inv } = await db.from("billing_invoices").select("id, tenant_id, product, live, currency, doc_type, customer, description, amount, base, igv, paid_at, charge_id").eq("id", invoiceId).maybeSingle();
  if (!inv) return fail("No existe el comprobante.");
  const r = inv as InvoiceRow;
  const to = await recipients(db, r.live);
  if (!to.length) return fail(r.live ? "Falta el correo del contador en Shopin › Comprobantes." : "No hay dueños de Shopin con correo.");
  // Marca de Shopin por su tenant; cliente de otro producto por la foto del receptor.
  const { data: t } = r.tenant_id
    ? await db.from("tenants").select("name").eq("id", r.tenant_id).maybeSingle()
    : { data: { name: [r.customer?.name || "cliente", r.product === "shopin" ? "" : `(${r.product})`].filter(Boolean).join(" ") } };
  const test = r.live ? "" : "PRUEBA (no emitir) · ";
  const subject = `${test}Comprobante por emitir: ${r.doc_type === "factura" ? "Factura" : "Boleta"} ${money(Number(r.amount), r.currency)} · ${t?.name ?? "marca"}`;
  const lines = [
    r.live ? `${r.product === "shopin" ? "Shopin" : `El hub de cobros (${r.product})`} confirmó un cobro de suscripción y falta emitir su comprobante en SUNAT SOL.` : "Es un cobro en MODO PRUEBA de Culqi: NO lo emitas en SOL.",
    `${r.doc_type === "factura" ? "Factura" : "Boleta"} por ${money(Number(r.amount), r.currency)} (IGV incluido) · ${t?.name ?? "marca"}. Los datos del cliente están en Shopin.`,
    "Antes de entrar a SOL, abre el caso y toca «Tomar para emitir en SOL». Si Shopin no te da la reserva, no lo emitas: alguien más ya lo está emitiendo.",
  ];
  let ok = true;
  let lastErr = "";
  for (const email of to) {
    const m = await sendTeamEmail(
      { to: email, brand: SHOPIN_NAME, subject, lines, button: "Abrir el comprobante en Shopin", url: `${shopinBase()}/app/comprobantes/${r.id}`, foot: "Los datos completos están en Shopin (pide entrar con tu cuenta y tu código de verificación)." },
      // Una llave por intento: si Resend recibió el correo pero no alcanzamos a leer la respuesta, no lo duplica.
      `invoice-${r.id}-${attempt}-${email}`,
    );
    if (!m.ok) {
      ok = false;
      lastErr = m.error;
    }
  }
  if (!ok) return fail(lastErr || "No se pudo enviar.");
  await db.from("billing_invoices").update({ notice_status: "sent", notice_error: null }).eq("id", invoiceId);
  await db.from("billing_invoice_events").insert({ invoice_id: invoiceId, action: "notice_sent", detail: { to, attempt } });
  return { ok: true };
}

/** Reintento automático de avisos que fallaron (cron de avisos de Shopin). */
export async function retryInvoiceNotices(db: SupabaseClient, now = Date.now()): Promise<{ sent: number; failed: number }> {
  const { data, error } = await db
    .from("billing_invoices")
    .select("id, notice_status, notice_attempts, notice_at")
    .in("notice_status", ["pending", "failed", "sending"])
    .lt("notice_attempts", 12)
    .order("id")
    .limit(20);
  if (error) return { sent: 0, failed: 0 }; // sin migración 0035 todavía
  let sent = 0;
  let failed = 0;
  for (const r of (data ?? []) as { id: number; notice_status: string; notice_attempts: number; notice_at: string | null }[]) {
    if (r.notice_status === "sending" && r.notice_at && now - Date.parse(r.notice_at) < 10 * 60_000) continue;
    if (r.notice_status === "failed" && !noticeRetryDue(r.notice_attempts, r.notice_at, now)) continue;
    const m = await sendInvoiceNotice(db, r.id);
    if (m.ok) sent++;
    else failed++;
  }
  return { sent, failed };
}
