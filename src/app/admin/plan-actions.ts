"use server";

import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { currentMember } from "@/lib/instagram/auth";
import { changeCard, changePlan, quotePlan, type ChangeResult, type QuoteView } from "@/lib/billing/server";
import type { Payer } from "@/lib/billing/culqi";
import { PLAN_IDS, type PlanId } from "@/lib/plans";

/**
 * Autoservicio de planes (Admin › Ajustes › Suscripción y pop-up de videos). Solo dueños de la marca:
 * el cobro va a la cuenta Culqi de la plataforma; el monto sale siempre del servidor.
 */

async function owner(): Promise<{ userId: string; tenantId: string } | string> {
  const me = await currentMember();
  if (!me) return "Inicia sesión con una cuenta del equipo.";
  if (!serviceConfigured()) return "Falta configurar la base en el servidor.";
  const { data } = await serviceClient().from("tenant_members").select("role").eq("tenant_id", me.tenantId).eq("user_id", me.userId).maybeSingle();
  if (data?.role !== "owner") return "Solo el dueño de la tienda puede cambiar el plan o la tarjeta.";
  return { userId: me.userId, tenantId: me.tenantId };
}

const isPlan = (p: string): p is PlanId => (PLAN_IDS as readonly string[]).includes(p);

export async function quotePlanAction(plan: string): Promise<{ ok: true; quote: QuoteView; publicKey: string } | { ok: false; message: string }> {
  const o = await owner();
  if (typeof o === "string") return { ok: false, message: o };
  if (!isPlan(plan)) return { ok: false, message: "Plan inválido." };
  return quotePlan(o.tenantId, plan);
}

export type PayInput = { token?: string; auth3DS?: Record<string, unknown>; payer?: Payer; ruc?: string; businessName?: string };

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
  ruc: typeof i.ruc === "string" ? i.ruc : undefined,
  businessName: typeof i.businessName === "string" ? i.businessName : undefined,
});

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
