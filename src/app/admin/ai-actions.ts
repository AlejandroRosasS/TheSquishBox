"use server";

import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { currentMember } from "@/lib/instagram/auth";
import { isRole, type Role } from "@/lib/team/roles";
import { AI_PACK_IDS, type AiPackId, type AiProfileData, type FixAdvice, type KeywordIdea, type LocalAdvice, type SeoTextAdvice, type TextSuggestion } from "@/lib/ai/config";
import {
  aiConfig,
  aiState,
  aiStatus,
  draftProduct,
  suggestCategories,
  adviseSeoText,
  adviseFix,
  suggestKeywords,
  draftTexts,
  reviewPhoto,
  adviseLocal,
  type CategorySuggestion,
  type SeoTarget,
  type FixInput,
  type TextField,
  type PhotoReview,
  draftReport,
  editProfile,
  runEvaluation,
  saveAnswers,
  setItemStatus,
  type AiState,
} from "@/lib/ai/server";
import { askBusiness, businessNumbers, customerMessage, explainSales, pushAdvice, recentChats, replyReview, reviewPlan, whoToWrite, type AskScreen, type ChatItem } from "@/lib/ai/biz";
import type { FreeNumbers } from "@/lib/ai/metrics";
import type { AiTip, AskAnswer, CustomerMessage, GeoCheck, MentionsPlan, PostRead, ProductDraft, PushAdvice, ReviewPlan, ReviewReply, SalesInsight, WritePick } from "@/lib/ai/config";
import { buyAgent, buyDiagnosis, changePack, exitAnnual, setCancel, setOverage } from "@/lib/ai/billing";
import { TIP_KINDS, geoCheck, mentionsPlan, readPost, runTip, type TipInput, type TipKind } from "@/lib/ai/extra";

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

/** Respuesta de los botones IA del admin: sin pack activo, `needsPack` abre la ventana para comprarlo. */
type AiRes<T> = { ok: boolean; message: string; data?: T; needsPack?: boolean };

/** Dueño o Administrador con pack activo. */
async function withPack(): Promise<Me | AiRes<never>> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  const db = serviceClient();
  const { ready, status } = await aiStatus(db, m.tenantId, await aiConfig(db));
  if (!ready || !status.active) return { ok: false, message: "Esto lo hace el Asesor IA.", needsPack: true };
  return m;
}
const ctxOf = (m: Me) => ({ tenantId: m.tenantId, slug: m.slug, userId: m.userId });
const txt = (v: unknown, n: number) => String(v ?? "").slice(0, n);

/** Admin › SEO › Qué mejorar: cómo resolver una recomendación (unida al diagnóstico). */
export async function aiFixAction(reco: FixInput): Promise<AiRes<FixAdvice>> {
  const m = await withPack();
  if ("ok" in m) return m;
  if (!reco || typeof reco !== "object" || !reco.title) return { ok: false, message: "Recomendación inválida." };
  return adviseFix(ctxOf(m), { tag: txt(reco.tag, 60), level: txt(reco.level, 10), title: txt(reco.title, 200), fact: txt(reco.fact, 600), why: txt(reco.why, 600), action: txt(reco.action, 600), edit: reco.edit ? txt(reco.edit, 200) : undefined });
}

/** Admin › SEO › Palabras clave: el asesor recomienda búsquedas para seguir. */
export async function aiKeywordsAction(): Promise<AiRes<KeywordIdea[]>> {
  const m = await withPack();
  if ("ok" in m) return m;
  return suggestKeywords(ctxOf(m));
}

/** Admin › Textos: cambios propuestos para los textos de una sección. */
export async function aiTextsAction(section: { title: string; where: string }, fields: TextField[]): Promise<AiRes<TextSuggestion[]>> {
  const m = await withPack();
  if ("ok" in m) return m;
  if (!Array.isArray(fields) || !fields.length) return { ok: false, message: "Esta sección no tiene textos para mejorar." };
  const clean = fields.slice(0, 60).filter((f) => f && typeof f.path === "string").map((f) => ({ path: txt(f.path, 120), label: txt(f.label, 120), value: txt(f.value, 1500) }));
  return draftTexts(ctxOf(m), { title: txt(section?.title, 80), where: txt(section?.where, 200) }, clean);
}

/** Admin › Fotos: revisión de una foto con la vista de Claude. */
export async function aiPhotoAction(src: string, info: { use: string; width: number | null; height: number | null }): Promise<AiRes<PhotoReview>> {
  const m = await withPack();
  if ("ok" in m) return m;
  if (typeof src !== "string" || src.length > 500) return { ok: false, message: "Foto inválida." };
  const n = (v: unknown) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v)) : null);
  return reviewPhoto(ctxOf(m), src, { use: txt(info?.use, 300), width: n(info?.width), height: n(info?.height) });
}

/** Admin › Tiendas físicas: consejos para la ficha de Google Business del local. */
export async function aiLocalAction(local: Record<string, unknown>): Promise<AiRes<LocalAdvice>> {
  const m = await withPack();
  if ("ok" in m) return m;
  if (!local || typeof local !== "object") return { ok: false, message: "Local inválido." };
  return adviseLocal(ctxOf(m), local);
}

// ─────────── Fase A: el negocio habla ───────────

/** Números gratis de Ventas y Reseñas (sin IA, todos los planes). */
export async function businessNumbersAction(): Promise<{ ok: true; data: FreeNumbers } | { ok: false; message: string }> {
  const m = await me();
  if (typeof m === "string") return { ok: false, message: m };
  try {
    return { ok: true, data: await businessNumbers(m.tenantId) };
  } catch {
    return { ok: false, message: "No pudimos calcular los números ahora." };
  }
}

/** «Pregúntale a tu negocio». */
export async function aiAskAction(question: string, history: { q: string; a: string }[], screen: AskScreen | null): Promise<AiRes<AskAnswer & { credits: number; id: number | null }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  const q = txt(question, 600).trim();
  if (q.length < 3) return { ok: false, message: "Escribe tu pregunta." };
  const h = Array.isArray(history) ? history.slice(-4).map((x) => ({ q: txt(x?.q, 600), a: txt(x?.a, 2000) })).filter((x) => x.q && x.a) : [];
  const s = screen && typeof screen.path === "string" ? { path: txt(screen.path, 120), title: txt(screen.title, 80) } : null;
  return askBusiness(ctxOf(m), q, h, s);
}

/** Preguntas guardadas (sin costo). */
export async function aiChatsAction(): Promise<{ ok: true; data: ChatItem[] } | { ok: false; message: string }> {
  const m = await manager();
  if (typeof m === "string") return { ok: false, message: m };
  return { ok: true, data: await recentChats(m.tenantId) };
}

export async function aiSalesAction(): Promise<AiRes<SalesInsight & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  return explainSales(ctxOf(m));
}

export async function aiPushAction(): Promise<AiRes<PushAdvice & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  return pushAdvice(ctxOf(m));
}

export async function aiReviewPlanAction(): Promise<AiRes<ReviewPlan & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  return reviewPlan(ctxOf(m));
}

const UUID = /^[0-9a-f-]{36}$/i;

export async function aiMessageAction(orderId: string): Promise<AiRes<CustomerMessage & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  if (typeof orderId !== "string" || !UUID.test(orderId)) return { ok: false, message: "Pedido inválido." };
  return customerMessage(ctxOf(m), orderId);
}

export async function aiReplyAction(reviewId: string): Promise<AiRes<ReviewReply & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  if (typeof reviewId !== "string" || !UUID.test(reviewId)) return { ok: false, message: "Reseña inválida." };
  return replyReview(ctxOf(m), reviewId);
}

/** ¿Se muestran los botones IA? Con el asesor apagado en Shopin y sin pack, no hay nada que vender. */
export async function aiVisibleAction(): Promise<{ show: boolean; active: boolean }> {
  const m = await manager();
  if (typeof m === "string") return { show: false, active: false };
  const db = serviceClient();
  const cfg = await aiConfig(db);
  const { ready, status } = await aiStatus(db, m.tenantId, cfg);
  return { show: ready && (cfg.enabled || status.active), active: ready && status.active };
}

/** Clientes › «¿A quién le escribo esta semana?». */
export async function aiWhoToWriteAction(): Promise<AiRes<{ headline: string; picks: WritePick[]; credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  return whoToWrite(ctxOf(m));
}

/** Productos › editor: «✦ Escribir la ficha» (descripción, títulos para Google y preguntas frecuentes). */
export async function aiFichaAction(productId: string): Promise<AiRes<ProductDraft & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  if (typeof productId !== "string" || !productId || productId.length > 200) return { ok: false, message: "Producto inválido." };
  const r = await draftProduct(ctxOf(m), productId);
  return r.ok ? { ok: true, message: r.message, data: r.data } : r;
}

/** Instagram › Convertir en producto: «✦ Leer el post con IA». */
export async function aiPostAction(caption: string, img: string): Promise<AiRes<PostRead & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  return readPost(ctxOf(m), txt(caption, 4000), txt(img, 1000));
}

/** Consejos rápidos de cada menú (un solo formato). */
export async function aiTipAction(kind: TipKind, input: TipInput = {}): Promise<AiRes<AiTip & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  if (!TIP_KINDS.includes(kind)) return { ok: false, message: "Consejo inválido." };
  const clean: TipInput = { ref: input?.ref ? txt(input.ref, 200) : undefined, text: input?.text ? txt(input.text, 2000) : undefined, data: input?.data };
  if (clean.data !== undefined && JSON.stringify(clean.data).length > 60_000) return { ok: false, message: "Demasiados datos para un consejo." };
  return runTip(ctxOf(m), kind, clean);
}

/** SEO › Qué mejorar: «¿Qué dice ChatGPT de mi tienda?» (búsqueda web). */
export async function aiGeoAction(): Promise<AiRes<GeoCheck & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  return geoCheck(ctxOf(m));
}

/** SEO › Enlaces: «Dónde conseguir menciones» (búsqueda web). */
export async function aiMentionsAction(): Promise<AiRes<MentionsPlan & { credits: number }>> {
  const m = await withPack();
  if ("ok" in m) return m;
  return mentionsPlan(ctxOf(m));
}
