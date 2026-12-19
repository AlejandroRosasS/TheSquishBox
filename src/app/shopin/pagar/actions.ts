"use server";

import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { readPayLink, type PayIntent } from "@/lib/billing/payLink";
import { changeCard, changePlan, quotePlan, type ChangeResult, type QuoteView } from "@/lib/billing/server";
import type { ReceiptData } from "@/lib/invoicing/rules";
import type { PayInput } from "@/app/admin/plan-actions";
import type { PlanId } from "@/lib/plans";

/**
 * Acciones de la página de pago de Shopin (/shopin/pagar). No piden sesión: la autoriza el enlace firmado
 * que el panel de la marca pidió para un dueño (o el Revisor) de esa marca. Se vuelve a comprobar que
 * esa persona siga siendo dueña y que el pedido sea el mismo del enlace (mismo plan o solo tarjeta).
 */

async function intent(token: string): Promise<PayIntent | string> {
  const i = readPayLink(token);
  if (!i) return "El enlace de pago venció. Vuelve a tu panel y dale «Pagar» de nuevo.";
  if (!serviceConfigured()) return "Falta configurar la base en el servidor.";
  const { data } = await serviceClient().from("tenant_members").select("role").eq("tenant_id", i.tenantId).eq("user_id", i.userId).maybeSingle();
  if (data?.role !== "owner" && data?.role !== "reviewer") return "Solo el dueño de la tienda puede cambiar el plan o la tarjeta.";
  return i;
}

const clean = (i: PayInput): PayInput => ({
  token: typeof i.token === "string" ? i.token : undefined,
  auth3DS: i.auth3DS && typeof i.auth3DS === "object" ? i.auth3DS : undefined,
  payer: i.payer
    ? {
        email: String(i.payer.email ?? "").trim().slice(0, 120),
        firstName: String(i.payer.firstName ?? "").trim(),
        lastName: String(i.payer.lastName ?? "").trim(),
        phone: String(i.payer.phone ?? ""),
        address: String(i.payer.address ?? ""),
      }
    : undefined,
  receipt: cleanReceipt(i.receipt),
});

function cleanReceipt(r: unknown): Partial<ReceiptData> | undefined {
  if (!r || typeof r !== "object") return undefined;
  const o = r as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" ? v : "");
  return { type: o.type === "factura" ? "factura" : "boleta", docType: str(o.docType), doc: str(o.doc), name: str(o.name), address: str(o.address) };
}

export async function payQuoteAction(token: string, plan: PlanId): Promise<{ ok: true; quote: QuoteView; publicKey: string } | { ok: false; message: string }> {
  const i = await intent(token);
  if (typeof i === "string") return { ok: false, message: i };
  // Cambio de tarjeta: se cotiza con el plan Pro solo para obtener la llave pública (no cobra).
  if (i.plan !== null && i.plan !== plan) return { ok: false, message: "El enlace es para otro plan." };
  return quotePlan(i.tenantId, plan);
}

export async function payPlanAction(token: string, plan: PlanId, input: PayInput): Promise<ChangeResult> {
  const i = await intent(token);
  if (typeof i === "string") return { ok: false, message: i };
  if (i.plan !== plan) return { ok: false, message: "El enlace es para otro plan." };
  return changePlan({ ...clean(input), tenantId: i.tenantId, userId: i.userId, plan });
}

export async function payCardAction(token: string, input: PayInput): Promise<ChangeResult> {
  const i = await intent(token);
  if (typeof i === "string") return { ok: false, message: i };
  if (i.plan !== null) return { ok: false, message: "El enlace es para cambiar de plan, no solo la tarjeta." };
  return changeCard({ ...clean(input), tenantId: i.tenantId, userId: i.userId });
}
