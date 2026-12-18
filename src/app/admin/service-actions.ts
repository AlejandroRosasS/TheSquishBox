"use server";

import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { currentMember } from "@/lib/instagram/auth";
import { requestService, setNoRenew } from "@/lib/shopin/services";

/** Servicios adicionales desde Admin › Ajustes › Suscripción. Solo dueños de la marca (pueden generar cobros). */

async function owner(): Promise<{ userId: string; tenantId: string } | string> {
  const me = await currentMember();
  if (!me) return "Inicia sesión con una cuenta del equipo.";
  if (!serviceConfigured()) return "Falta configurar la base en el servidor.";
  const { data } = await serviceClient().from("tenant_members").select("role").eq("tenant_id", me.tenantId).eq("user_id", me.userId).maybeSingle();
  if (data?.role !== "owner") return "Solo el dueño de la tienda puede pedir servicios.";
  return { userId: me.userId, tenantId: me.tenantId };
}

export async function requestServiceAction(serviceId: string, note: string, optionId: string | null = null): Promise<{ ok: boolean; message: string }> {
  const o = await owner();
  if (typeof o === "string") return { ok: false, message: o };
  if (typeof serviceId !== "string" || !/^[0-9a-f-]{36}$/i.test(serviceId)) return { ok: false, message: "Servicio inválido." };
  return requestService(o.tenantId, o.userId, serviceId, typeof note === "string" ? note : "", typeof optionId === "string" ? optionId : null);
}

export async function noRenewAction(orderId: number, value: boolean): Promise<{ ok: boolean; message: string }> {
  const o = await owner();
  if (typeof o === "string") return { ok: false, message: o };
  if (!Number.isInteger(orderId)) return { ok: false, message: "Servicio inválido." };
  return setNoRenew(o.tenantId, orderId, value === true);
}
