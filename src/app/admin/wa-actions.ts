"use server";

import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { currentMember } from "@/lib/instagram/auth";
import { isRole, type Role } from "@/lib/team/roles";
import { WA_PACK_IDS, type WaPackId } from "@/lib/whatsapp/config";
import { buyWa, changeWaPack, exitWaAnnual, setWaCancel, setWaOverage, waState, type WaState } from "@/lib/whatsapp/server";

/**
 * Admin › Notificaciones › WhatsApp: paquetes de avisos. Ver: todo el equipo. Contratar, cambiar, cancelar: solo el
 * Dueño (son cobros a la tarjeta de la marca).
 */

type Res = { ok: boolean; message: string };
type Me = { userId: string; tenantId: string; role: Role };

async function me(): Promise<Me | string> {
  const m = await currentMember();
  if (!m) return "Inicia sesión con una cuenta del equipo.";
  if (!serviceConfigured()) return "Falta configurar la base en el servidor.";
  const { data } = await serviceClient().from("tenant_members").select("role").eq("tenant_id", m.tenantId).eq("user_id", m.userId).maybeSingle();
  return { userId: m.userId, tenantId: m.tenantId, role: isRole(data?.role) ? data.role : "staff" };
}

async function owner(): Promise<Me | string> {
  const m = await me();
  if (typeof m === "string") return m;
  return m.role === "owner" ? m : "Solo el Dueño de la tienda puede contratar, cambiar o cancelar los avisos por WhatsApp.";
}

const isPack = (v: unknown): v is WaPackId => WA_PACK_IDS.includes(v as WaPackId);

export async function waStateAction(): Promise<{ ok: true; state: WaState; role: Role } | { ok: false; message: string }> {
  const m = await me();
  if (typeof m === "string") return { ok: false, message: m };
  return { ok: true, state: await waState(m.tenantId), role: m.role };
}

export async function waBuyAction(pack: string, mode: string): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  if (!isPack(pack) || (mode !== "monthly" && mode !== "annual")) return { ok: false, message: "Elige un paquete y una modalidad." };
  return buyWa(m.tenantId, m.userId, pack, mode);
}

export async function waChangePackAction(pack: string): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  if (!isPack(pack)) return { ok: false, message: "Elige un paquete." };
  return changeWaPack(m.tenantId, pack);
}

export async function waCancelAction(value: boolean): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  return setWaCancel(m.tenantId, value === true);
}

export async function waExitAction(): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  return exitWaAnnual(m.tenantId);
}

export async function waOverageAction(mode: string, cap: number): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  if (mode !== "pause" && mode !== "continue") return { ok: false, message: "Opción inválida." };
  return setWaOverage(m.tenantId, mode, Number(cap));
}
