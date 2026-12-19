"use server";

import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { currentMember } from "@/lib/instagram/auth";
import { changeCard, changePlan, quotePlan, saveReceipt, type ChangeResult, type QuoteView } from "@/lib/billing/server";
import type { ReceiptData } from "@/lib/invoicing/rules";
import type { Payer } from "@/lib/billing/culqi";
import { PLAN_IDS, type PlanId } from "@/lib/plans";
import { headers } from "next/headers";
import { signPayLink } from "@/lib/billing/payLink";

/**
 * Autoservicio de planes (Admin › Ajustes › Suscripción y pop-up de videos). Solo dueños de la marca:
 * el cobro va a la cuenta Culqi de la plataforma; el monto sale siempre del servidor.
 */

async function owner(): Promise<{ userId: string; tenantId: string } | string> {
  const me = await currentMember();
  if (!me) return "Inicia sesión con una cuenta del equipo.";
  if (!serviceConfigured()) return "Falta configurar la base en el servidor.";
  const { data } = await serviceClient().from("tenant_members").select("role").eq("tenant_id", me.tenantId).eq("user_id", me.userId).maybeSingle();
  // «reviewer»: perfil oculto para que la pasarela revise el cobro de planes (ver src/lib/team/roles.ts).
  if (data?.role !== "owner" && data?.role !== "reviewer") return "Solo el dueño de la tienda puede cambiar el plan o la tarjeta.";
  return { userId: me.userId, tenantId: me.tenantId };
}

const isPlan = (p: string): p is PlanId => (PLAN_IDS as readonly string[]).includes(p);

export async function quotePlanAction(plan: string): Promise<{ ok: true; quote: QuoteView; publicKey: string } | { ok: false; message: string }> {
  const o = await owner();
  if (typeof o === "string") return { ok: false, message: o };
  if (!isPlan(plan)) return { ok: false, message: "Plan inválido." };
  return quotePlan(o.tenantId, plan);
}

export type PayInput = { token?: string; auth3DS?: Record<string, unknown>; payer?: Payer; receipt?: Partial<ReceiptData> };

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

export async function changePlanAction(plan: string, input: PayInput): Promise<ChangeResult> {
  const o = await owner();
  if (typeof o === "string") return { ok: false, message: o };
  if (!isPlan(plan)) return { ok: false, message: "Plan inválido." };
  return changePlan({ ...clean(input), tenantId: o.tenantId, userId: o.userId, plan });
}

export async function changeCardAction(input: PayInput): Promise<ChangeResult> {
  const o = await owner();
  if (typeof o === "string") return { ok: false, message: o };
  return changeCard({ ...clean(input), tenantId: o.tenantId, userId: o.userId });
}

/** Solo guarda los datos del comprobante (boleta o factura) para los próximos cobros. */
export async function saveReceiptAction(receipt: Partial<ReceiptData>): Promise<{ ok: true } | { ok: false; message: string }> {
  const o = await owner();
  if (typeof o === "string") return { ok: false, message: o };
  const err = await saveReceipt(serviceClient(), o.tenantId, o.userId, cleanReceipt(receipt) ?? {});
  return err ? { ok: false, message: err } : { ok: true };
}

/**
 * Enlace a la página de pago de Shopin. El panel de la marca nunca abre Culqi: el plan lo cobra Prep4Sales
 * y se paga en www.prep4sales.com/shopin/pagar (la URL afiliada a Culqi; SHOPIN_PAY_URL la cambia). Ver src/lib/billing/payLink.ts.
 * `back`: a dónde volver al terminar; tiene que ser una página de este mismo sitio.
 */
export async function payLinkAction(plan: string | null, back: string): Promise<{ ok: true; url: string } | { ok: false; message: string }> {
  const o = await owner();
  if (typeof o === "string") return { ok: false, message: o };
  if (plan !== null && !isPlan(plan)) return { ok: false, message: "Plan inválido." };
  const origin = (await headers()).get("origin") ?? "";
  let backUrl: URL;
  try {
    backUrl = new URL(back);
  } catch {
    return { ok: false, message: "No se pudo armar el enlace de pago." };
  }
  if (backUrl.protocol !== "https:" || !origin || backUrl.origin !== origin) return { ok: false, message: "No se pudo armar el enlace de pago." };
  const t = signPayLink({ tenantId: o.tenantId, userId: o.userId, plan, back: backUrl.toString() });
  const pay = process.env.SHOPIN_PAY_URL?.trim() || "https://www.prep4sales.com/shopin/pagar";
  return { ok: true, url: `${pay}?t=${encodeURIComponent(t)}` };
}
