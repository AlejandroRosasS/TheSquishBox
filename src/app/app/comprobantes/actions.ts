"use server";

import { audit, shopinAccess } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { checkNumber, checkSeries, parseEmails, validRuc, type ReceiptType } from "@/lib/invoicing/rules";
import { invoicingSettings, sendInvoiceNotice } from "@/lib/invoicing/server";
import { settleCharge, voidAttempt } from "@/lib/billing/server";

/**
 * Shopin › Comprobantes (fase 1: emisión manual en SUNAT SOL). Dueños de Shopin y contador.
 * Toda reserva y todo registro pasan por funciones de la base que cambian el estado en un solo paso.
 */

type Result = { ok: true } | { ok: false; message: string };

async function who(ownerOnly = false): Promise<{ ok: true; userId: string; role: string } | { ok: false; message: string }> {
  const a = await shopinAccess({ accountant: true });
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  if (a.role === "support") return { ok: false, message: "Soporte no maneja comprobantes." };
  if (ownerOnly && a.role !== "owner") return { ok: false, message: "Solo un dueño de Shopin puede hacer esto." };
  return { ok: true, userId: a.userId, role: a.role };
}

const missing = (m: string) => (/billing_invoice|invoic/.test(m) ? "Falta correr la migración 0035 en Supabase." : m);

/** «Tomar para emitir en SOL»: solo una persona (o proceso) consigue la reserva. */
export async function claimInvoice(id: number): Promise<Result> {
  const w = await who();
  if (!w.ok) return w;
  const { data, error } = await serviceClient().rpc("billing_invoice_claim", { p_id: id, p_actor: w.userId, p_channel: "sol" });
  if (error) return { ok: false, message: missing(error.message) };
  if (data !== true) return { ok: false, message: "No se pudo reservar: alguien más ya lo tomó o ya no está pendiente. NO lo emitas en SOL." };
  return { ok: true };
}

/** Registra lo que emitió el contador en SOL. Solo si el caso está reservado para SOL. */
export async function issueInvoice(id: number, raw: { type: string; series: string; number: string; issuedOn: string }): Promise<Result> {
  const w = await who();
  if (!w.ok) return w;
  const db = serviceClient();
  const s = await invoicingSettings(db);
  if (!validRuc(s.issuerRuc)) return { ok: false, message: "Primero un dueño de Shopin debe guardar el RUC emisor en Comprobantes › Ajustes." };
  const type: ReceiptType = raw.type === "factura" ? "factura" : "boleta";
  const series = checkSeries(type, raw.series, s.autoSeries);
  if (!series.ok) return series;
  const number = checkNumber(raw.number);
  if (!number) return { ok: false, message: "El correlativo es un número de 1 a 8 dígitos." };
  if (!/^\d{4}-\d{2}-\d{2}$/.test(raw.issuedOn)) return { ok: false, message: "Elige la fecha de emisión." };
  const { data: inv } = await db.from("billing_invoices").select("doc_type, customer").eq("id", id).maybeSingle();
  if (type === "factura" && inv && !/^\d{11}$/.test(String((inv.customer as { doc?: string })?.doc ?? ""))) {
    return { ok: false, message: "Este cliente no dejó RUC: corresponde boleta." };
  }
  const { data, error } = await db.rpc("billing_invoice_issue", {
    p_id: id,
    p_actor: w.userId,
    p_issuer_ruc: s.issuerRuc,
    p_type: type,
    p_series: series.series,
    p_number: number,
    p_issued_on: raw.issuedOn,
  });
  if (error) return { ok: false, message: missing(error.message) };
  if (data === "duplicate_number") return { ok: false, message: `${series.series}-${number} ya está registrado en otro comprobante. Revisa el número en SOL.` };
  if (data !== "ok") return { ok: false, message: "Este comprobante no está reservado para SOL. Tómalo primero (o revisa si otra persona lo tomó)." };
  return { ok: true };
}

/** Devuelve a «Pendiente» un caso tomado para SOL. Exige confirmar en SOL que NO se emitió. */
export async function releaseInvoice(id: number, reason: string, checkedSol: boolean): Promise<Result> {
  const w = await who();
  if (!w.ok) return w;
  if (!checkedSol) return { ok: false, message: "Primero revisa en SOL que este comprobante no se emitió." };
  const r = reason.trim().slice(0, 300);
  if (r.length < 5) return { ok: false, message: "Escribe el motivo." };
  const { data, error } = await serviceClient().rpc("billing_invoice_release", { p_id: id, p_actor: w.userId, p_reason: r });
  if (error) return { ok: false, message: missing(error.message) };
  if (data !== true) return { ok: false, message: "Este caso ya no está en emisión manual." };
  return { ok: true };
}

/** «No se emite» (cobro de prueba o caso especial). Solo dueños y solo desde pendiente. */
export async function skipInvoice(id: number, reason: string): Promise<Result> {
  const w = await who(true);
  if (!w.ok) return w;
  const r = reason.trim().slice(0, 300);
  if (r.length < 5) return { ok: false, message: "Escribe el motivo." };
  const { data, error } = await serviceClient().rpc("billing_invoice_skip", { p_id: id, p_actor: w.userId, p_reason: r });
  if (error) return { ok: false, message: missing(error.message) };
  if (data !== true) return { ok: false, message: "Solo se puede marcar «no se emite» mientras está pendiente." };
  return { ok: true };
}

/** Reenvía el correo al contador (no toca el comprobante ni la reserva). */
export async function resendNotice(id: number): Promise<Result> {
  const w = await who();
  if (!w.ok) return w;
  return sendInvoiceNotice(serviceClient(), id, true);
}

/** Ajustes: RUC y razón social del emisor, correos del contador. Solo dueños. */
export async function saveInvoicing(raw: { issuerRuc: string; issuerName: string; accountantEmails: string }): Promise<Result> {
  const w = await who(true);
  if (!w.ok) return w;
  const ruc = raw.issuerRuc.replace(/\D/g, "");
  if (ruc && !validRuc(ruc)) return { ok: false, message: "El RUC emisor no es válido." };
  const emails = parseEmails(raw.accountantEmails);
  if (typeof emails === "string") return { ok: false, message: emails };
  const db = serviceClient();
  const prev = await invoicingSettings(db);
  const value = { ...prev, issuerRuc: ruc, issuerName: raw.issuerName.trim().slice(0, 150), accountantEmails: emails };
  const { error } = await db.from("platform_settings").upsert({ key: "invoicing", value, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: missing(error.message) };
  await audit(w.userId, "invoicing.saved", null, { issuerRuc: ruc, accountantEmails: emails.length });
  return { ok: true };
}

/** Shopin › Cobros: un cobro «por confirmar» que SÍ se hizo (con su chr_ de CulqiPanel). */
export async function settleAttempt(chargeId: string): Promise<Result> {
  const w = await who(true);
  if (!w.ok) return w;
  const r = await settleCharge(serviceClient(), chargeId, w.userId, "Confirmado a mano en Shopin › Cobros");
  if (!r.ok) return r;
  await audit(w.userId, "billing.settled", r.paid.tenant_id, { chargeId: chargeId.trim() });
  return { ok: true };
}

/** Shopin › Cobros: un cobro «por confirmar» que NO se hizo (revisado en CulqiPanel). */
export async function voidChargeAttempt(attempt: number, note: string, checkedCulqi: boolean): Promise<Result> {
  const w = await who(true);
  if (!w.ok) return w;
  if (!checkedCulqi) return { ok: false, message: "Primero revisa en CulqiPanel que este cobro no existe." };
  if (note.trim().length < 5) return { ok: false, message: "Escribe qué revisaste." };
  const r = await voidAttempt(serviceClient(), attempt, w.userId, note.trim());
  if (r.ok) await audit(w.userId, "billing.voided", null, { attempt });
  return r;
}
