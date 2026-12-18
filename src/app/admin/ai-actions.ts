"use server";

import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { currentMember } from "@/lib/instagram/auth";
import { isRole, type Role } from "@/lib/team/roles";
import { AI_PACK_IDS, type AiPackId, type AiProfileData, type SeoTextAdvice } from "@/lib/ai/config";
import { aiConfig, aiState, aiStatus, draftProduct, suggestCategories, adviseSeoText, type CategorySuggestion, type SeoTarget, draftReport, editProfile, runEvaluation, saveAnswers, setItemStatus, type AiState } from "@/lib/ai/server";
import { buyAgent, buyDiagnosis, changePack, exitAnnual, setCancel, setOverage } from "@/lib/ai/billing";

/**
 * Admin › SEO › Asesor IA. Usar el asesor: Dueño o Administrador. Contratar, cambiar, cancelar: solo el Dueño
 * (son cobros a la tarjeta de la marca).
 */

type Res = { ok: boolean; message: string };
type Me = { userId: string; tenantId: string; slug: string; role: Role };

async function me(): Promise<Me | string> {
  const m = await currentMember();
  if (!m) return "Inicia sesión con una cuenta del equipo.";
  if (!serviceConfigured()) return "Falta configurar la base en el servidor.";
  const { data } = await serviceClient().from("tenant_members").select("role").eq("tenant_id", m.tenantId).eq("user_id", m.userId).maybeSingle();
  const role = isRole(data?.role) ? data.role : "staff";
  return { ...m, role };
}

async function manager(): Promise<Me | string> {
  const m = await me();
  if (typeof m === "string") return m;
  return m.role === "staff" ? "El Asesor IA lo usan el Dueño y los Administradores." : m;
}

async function owner(): Promise<Me | string> {
  const m = await me();
  if (typeof m === "string") return m;
  return m.role === "owner" ? m : "Solo el Dueño de la tienda puede contratar, cambiar o cancelar el Asesor IA.";
}

const isPack = (v: unknown): v is AiPackId => AI_PACK_IDS.includes(v as AiPackId);

export async function aiStateAction(): Promise<{ ok: true; state: AiState; role: Role } | { ok: false; message: string }> {
  const m = await me();
  if (typeof m === "string") return { ok: false, message: m };
  return { ok: true, state: await aiState(m.tenantId), role: m.role };
}

export async function aiBuyAction(pack: string, mode: string): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  if (!isPack(pack) || (mode !== "monthly" && mode !== "annual")) return { ok: false, message: "Elige un pack y una modalidad." };
  return buyAgent(m.tenantId, m.userId, pack, mode);
}

/** Diagnóstico de tienda (pago único, cualquier plan). Solo dueños. */
export async function aiDiagnosisAction(): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  return buyDiagnosis(m.tenantId, m.userId);
}

export async function aiChangePackAction(pack: string): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  if (!isPack(pack)) return { ok: false, message: "Elige un pack." };
  return changePack(m.tenantId, pack);
}

export async function aiCancelAction(value: boolean): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  return setCancel(m.tenantId, value === true);
}

export async function aiExitAction(): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  return exitAnnual(m.tenantId);
}

export async function aiOverageAction(mode: string, cap: number): Promise<Res> {
  const m = await owner();
  if (typeof m === "string") return { ok: false, message: m };
  if (mode !== "pause" && mode !== "continue") return { ok: false, message: "Opción inválida." };
  return setOverage(m.tenantId, mode, Number(cap));
}

export async function aiEvaluateAction(): Promise<Res> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  return runEvaluation({ tenantId: m.tenantId, slug: m.slug, userId: m.userId });
}

export async function aiAnswersAction(answers: Record<string, string>): Promise<Res> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  if (!answers || typeof answers !== "object") return { ok: false, message: "Respuestas inválidas." };
  return saveAnswers({ tenantId: m.tenantId, slug: m.slug, userId: m.userId }, answers);
}

export async function aiProfileAction(profile: AiProfileData): Promise<Res> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  if (!profile || typeof profile !== "object") return { ok: false, message: "Perfil inválido." };
  return editProfile(m.tenantId, profile);
}

export async function aiProductAction(productId: string): Promise<Res> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  if (typeof productId !== "string" || !productId || productId.length > 200) return { ok: false, message: "Producto inválido." };
  return draftProduct({ tenantId: m.tenantId, slug: m.slug, userId: m.userId }, productId);
}

export async function aiReportAction(): Promise<Res> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  return draftReport({ tenantId: m.tenantId, slug: m.slug, userId: m.userId });
}

export async function aiItemAction(id: number, status: string): Promise<Res> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  if (!Number.isInteger(id) || (status !== "applied" && status !== "discarded")) return { ok: false, message: "Inválido." };
  return setItemStatus(m.tenantId, id, status);
}

/** Admin › SEO › Google Shopping: el asesor elige las categorías (borrador; no guarda). */
export async function aiCategoryAction(): Promise<{ ok: boolean; message: string; data?: CategorySuggestion; needsPack?: boolean }> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  const db = serviceClient();
  const { ready, status } = await aiStatus(db, m.tenantId, await aiConfig(db));
  if (!ready || !status.active) return { ok: false, message: "Esto lo hace el Asesor IA.", needsPack: true };
  return suggestCategories({ tenantId: m.tenantId, slug: m.slug, userId: m.userId });
}

/** Admin › SEO › Ajustes: consejo del asesor para el título y la descripción de una página (no guarda). */
export async function aiSeoTextAction(target: SeoTarget, current: { title: string; description: string }): Promise<{ ok: boolean; message: string; data?: SeoTextAdvice; needsPack?: boolean }> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  const db = serviceClient();
  const { ready, status } = await aiStatus(db, m.tenantId, await aiConfig(db));
  if (!ready || !status.active) return { ok: false, message: "Esto lo hace el Asesor IA.", needsPack: true };
  const ok = target?.kind === "home" || (target?.kind === "page" && typeof target.key === "string") || (target?.kind === "product" && typeof target.id === "string");
  if (!ok) return { ok: false, message: "Página no válida." };
  const s = (v: unknown) => String(v ?? "").slice(0, 400);
  return adviseSeoText({ tenantId: m.tenantId, slug: m.slug, userId: m.userId }, target, { title: s(current?.title), description: s(current?.description) });
}
