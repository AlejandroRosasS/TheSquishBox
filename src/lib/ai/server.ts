import { DEMO_AI_MSG, inDemo } from "@/lib/demo";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { loadBundleFromDb } from "@/lib/db/bundle";
import type { TenantBundle } from "@/tenants";
import { visibleProducts } from "@/lib/catalog";
import { coverageText, deliveryDistricts, presenceOf } from "@/lib/presence";
import { seoAudit } from "@/lib/seo/audit";
import { reportFrom, type SeoReport } from "@/lib/seo/report";
import { plainText } from "@/lib/format";
import { SEO_LIMITS, linePath, productPath } from "@/lib/seo";
import { normPhrase } from "@/lib/seo/report";
import { SUPABASE_URL } from "@/lib/db/env";
import { parseTaxonomy, taxonomyUrl, type TaxonomyEntry } from "@/lib/googleTaxonomy";
import { todayLima } from "@/lib/news";
import { claudeJson, type ClaudeJson } from "./claude";
import {
  aiConfigFrom,
  creditsFor,
  creditsLeft,
  diagnosisPending,
  overageAllowance,
  type AiActionId,
  type AiConfig,
  type AiDiagnosis,
  type AiEvaluation,
  type AiItem,
  type AiMode,
  type AiPackId,
  type AiProfileData,
  type AiProfileRow,
  type AiStatus,
  type AiTask,
  type ProductDraft,
  type ReportDraft,
  type SeoTextAdvice,
  type FixAdvice,
  type KeywordIdea,
  type TextSuggestion,
  type PhotoAdvice,
  type LocalAdvice,
} from "./config";
import { SCHEMAS, SYSTEM } from "./prompts";
import { maturityForAi, maturityFrom, type DayRow, type Maturity, type MaturityConfig } from "./maturity";

/**
 * Asesor IA de SEO y GEO (migración 0046). Solo servidor.
 * Estado de la suscripción, créditos, contexto de la marca y las acciones (bienvenida, textos de productos, informe).
 */

type Result<T = undefined> = { ok: true; message: string; data?: T } | { ok: false; message: string };

export const MISSING_0046 = "Falta correr la migración 0046_ai_agent.sql en Supabase.";
const missing = (m: string) => (/ai_|code/.test(m) ? MISSING_0046 : m);

export async function aiConfig(db: SupabaseClient = serviceClient()): Promise<AiConfig> {
  const { data } = await db.from("platform_settings").select("value").eq("key", "ai_agent").maybeSingle();
  return aiConfigFrom(data?.value);
}

/** Id del servicio «Asesor IA» en platform_services (code = 'ai_agent'). null = falta la migración. */
export async function agentServiceId(db: SupabaseClient): Promise<string | null> {
  const { data, error } = await db.from("platform_services").select("id").eq("code", "ai_agent").maybeSingle();
  return error ? null : ((data?.id as string) ?? null);
}

/** Id del servicio «Diagnóstico de tienda» (code = 'ai_diagnosis', migración 0047). null = falta la migración. */
export async function diagnosisServiceId(db: SupabaseClient): Promise<string | null> {
  const { data, error } = await db.from("platform_services").select("id").eq("code", "ai_diagnosis").maybeSingle();
  return error ? null : ((data?.id as string) ?? null);
}

type OrderJoin = {
  id: number;
  price: number;
  status: string;
  pay_method: string | null;
  paid_until: string | null;
  cancel_at_end: boolean;
  included: boolean;
  ai_subscriptions: { pack: AiPackId; mode: AiMode; credits: number; period_start: string; commitment_end: string | null; overage_mode: "pause" | "continue"; overage_cap: number } | null;
};

const EMPTY: AiStatus = {
  active: false,
  orderId: null,
  pack: null,
  mode: null,
  price: 0,
  credits: 0,
  used: 0,
  overageCredits: 0,
  overageMode: "pause",
  overageCap: 0,
  periodStart: null,
  paidUntil: null,
  commitmentEnd: null,
  cancelAtEnd: false,
  included: false,
  paused: false,
};

/** Créditos que descuentan desde `since` (AAAA-MM-DD, hora de Lima). */
export async function usedSince(db: SupabaseClient, tenantId: string, since: string): Promise<number> {
  const { data } = await db.from("ai_usage").select("credits").eq("tenant_id", tenantId).eq("billable", true).gte("created_at", `${since}T05:00:00Z`);
  return (data ?? []).reduce((a, r) => a + Number(r.credits ?? 0), 0);
}

/** Suscripción abierta de la marca (en curso o en pausa) con sus créditos del mes. */
export async function aiStatus(db: SupabaseClient, tenantId: string, cfg: AiConfig): Promise<{ ready: boolean; status: AiStatus }> {
  const sid = await agentServiceId(db);
  if (!sid) return { ready: false, status: EMPTY };
  const { data, error } = await db
    .from("service_orders")
    .select("id, price, status, pay_method, paid_until, cancel_at_end, included, ai_subscriptions(pack, mode, credits, period_start, commitment_end, overage_mode, overage_cap)")
    .eq("tenant_id", tenantId)
    .eq("service_id", sid)
    .in("status", ["active", "paused"])
    .maybeSingle();
  if (error) return { ready: false, status: EMPTY };
  const o = data as unknown as OrderJoin | null;
  const s = o?.ai_subscriptions ?? null;
  if (!o || !s) return { ready: true, status: EMPTY };
  const used = await usedSince(db, tenantId, s.period_start);
  const overageCap = Number(s.overage_cap ?? 0);
  return {
    ready: true,
    status: {
      active: o.status === "active",
      paused: o.status === "paused",
      orderId: o.id,
      pack: s.pack,
      mode: s.mode,
      price: Number(o.price),
      credits: s.credits,
      used,
      overageMode: s.overage_mode,
      overageCap,
      overageCredits: o.included ? 0 : overageAllowance(cfg, s.overage_mode, overageCap),
      periodStart: s.period_start,
      paidUntil: o.paid_until,
      commitmentEnd: s.commitment_end,
      cancelAtEnd: o.cancel_at_end,
      included: o.included,
    },
  };
}

export async function recordUsage(db: SupabaseClient, tenantId: string, userId: string | null, action: AiActionId, model: string, r: ClaudeJson<unknown>, billable: boolean): Promise<number> {
  if (!r.usage) return 0;
  const credits = creditsFor(r.costUsd ?? 0);
  await db.from("ai_usage").insert({
    tenant_id: tenantId,
    action,
    model,
    input_tokens: r.usage.input,
    output_tokens: r.usage.output,
    cache_read_tokens: r.usage.cacheRead,
    cache_write_tokens: r.usage.cacheWrite,
    web_searches: r.usage.webSearches,
    cost_usd: r.costUsd ?? 0,
    credits,
    billable,
    user_id: userId,
  });
  return credits;
}

// ─────────── Contexto de la marca ───────────

const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Todo lo que el asesor sabe de la marca, en JSON estable (mismo orden siempre, para aprovechar la caché). */
export function brandContext(bundle: TenantBundle, report: SeoReport | null, profile: AiProfileData | null, maturity: Maturity | null = null): string {
  const { tenant, catalog, seo, storefront } = bundle;
  const presence = presenceOf(tenant);
  const districts = deliveryDistricts(storefront.checkout?.deliveryRates);
  const audit = seoAudit(bundle, report ? report.google?.status === "ok" : null, null);
  const products = visibleProducts(catalog).map((p) => {
    const prices = p.variants.map((v) => v.price).filter((n) => n > 0);
    const o = seo.products[p.id] ?? {};
    return {
      id: p.id,
      nombre: p.name,
      linea: catalog.lines.find((l) => l.id === p.line)?.name ?? p.line,
      precio: prices.length ? `S/ ${Math.min(...prices).toFixed(2)}${prices.length > 1 && Math.max(...prices) !== Math.min(...prices) ? ` a S/ ${Math.max(...prices).toFixed(2)}` : ""}` : null,
      opciones: p.variants.length > 1 ? p.variants.map((v) => v.label) : undefined,
      agotado: p.status === "sold_out" || undefined,
      descripcion: cut(plainText(p.description), 600),
      seoTitulo: o.title || undefined,
      seoDescripcion: o.description || undefined,
    };
  });
  const ctx = {
    marca: {
      nombre: tenant.name,
      lema: tenant.tagline,
      dominio: tenant.domain,
      instagram: tenant.instagram,
      ciudad: tenant.city,
      presencia: presence.mode,
      cobertura: coverageText(presence, districts),
      distritosDelivery: districts.slice(0, 40),
    },
    seoGeneral: { tituloSitio: seo.siteTitle, descripcion: seo.description, indexada: seo.indexing },
    lineas: catalog.lines.map((l) => l.name),
    productos: products.slice(0, 80),
    puntajeSeo: {
      puntaje: audit.score,
      pendientes: audit.checks.filter((c) => c.ratio < 1).map((c) => ({ tema: c.title, dato: c.fact, nivel: c.level })),
    },
    google: report && report.google?.status === "ok"
      ? {
          periodo: `${report.from} a ${report.to} (comparado con ${report.prev_from} a ${report.prev_to})`,
          clics: report.totals.clicks,
          clicsAntes: report.totals.prev_clicks,
          impresiones: report.totals.impressions,
          impresionesAntes: report.totals.prev_impressions,
          posicion: report.totals.position,
          posicionAntes: report.totals.prev_position,
          busquedasConMarca: report.brand.impressions,
          busquedasSinMarca: report.brand.generic_impressions,
          busquedas: report.queries.slice(0, 30).map((q) => ({ q: q.query, clics: q.clicks, imp: q.impressions, pos: q.position, impAntes: q.prev_impressions })),
          paginas: report.pages.slice(0, 15).map((p) => ({ url: p.page, clics: p.clicks, imp: p.impressions, pos: p.position })),
          palabrasObjetivo: report.keywords.filter((k) => k.active).slice(0, 30).map((k) => ({ frase: k.phrase, imp: k.impressions, pos: k.position })),
        }
      : { estado: "Search Console todavía no está conectado o no tiene datos." },
    madurez: maturityForAi(maturity),
    perfil: profile ?? undefined,
  };
  return `Datos de la tienda (JSON):\n${JSON.stringify(ctx)}`;
}

async function loadContext(db: SupabaseClient, slug: string, profile: AiProfileData | null, tenantId: string): Promise<{ bundle: TenantBundle; context: string } | null> {
  const b = await loadBundleFromDb(slug);
  if (!b) return null;
  const bundle: TenantBundle = { ...b, seo: { ...b.seo, pages: b.seo?.pages ?? {}, products: b.seo?.products ?? {} } };
  const { data } = await db.rpc("seo_report", { tenant_slug: slug, n_days: 28 });
  const report = reportFrom(data);
  const maturity = await loadMaturity(db, tenantId, (await aiConfig(db)).maturity, report);
  return { bundle, context: brandContext(bundle, report, profile, maturity) };
}

/** % de impresiones con el nombre de la marca (solo si la marca tiene su grupo de palabras de marca). */
const brandShareOf = (r: SeoReport | null) => {
  if (!r || r.google?.status !== "ok" || !r.brand?.has_brand_group) return null;
  const total = r.brand.impressions + r.brand.generic_impressions;
  return total > 0 ? (r.brand.impressions / total) * 100 : null;
};

/** Etapa de la tienda en Google con los totales diarios de Search Console (todo el historial). */
export async function loadMaturity(db: SupabaseClient, tenantId: string, cfg: MaturityConfig, report: SeoReport | null): Promise<Maturity | null> {
  const { data } = await db.from("seo_daily").select("day, clicks, impressions, position").eq("tenant_id", tenantId).order("day").limit(5000);
  const rows: DayRow[] = (data ?? []).map((r) => ({ day: String(r.day), clicks: Number(r.clicks ?? 0), impressions: Number(r.impressions ?? 0), position: r.position == null ? null : Number(r.position) }));
  return maturityFrom(rows, cfg, todayLima(), brandShareOf(report));
}

// ─────────── Perfil e ítems ───────────

export async function loadProfile(db: SupabaseClient, tenantId: string): Promise<AiProfileFull> {
  // select * para que siga funcionando aunque falte la migración 0047 (columnas del diagnóstico).
  const { data } = await db.from("ai_profiles").select("*").eq("tenant_id", tenantId).maybeSingle();
  return {
    status: (data?.status as AiProfileRow["status"]) ?? "none",
    evaluation: (data?.evaluation as AiEvaluation | null) ?? null,
    answers: (data?.answers as Record<string, string>) ?? {},
    profile: (data?.profile as AiProfileData | null) ?? null,
    plan: Array.isArray(data?.plan) ? (data!.plan as AiTask[]) : [],
    evaluatedAt: (data?.evaluated_at as string | null) ?? null,
    freeUsed: data?.free_used === true,
    diagnosis: { paidAt: (data?.diagnosis_paid_at as string | null) ?? null, price: data?.diagnosis_price == null ? null : Number(data.diagnosis_price), credited: data?.diagnosis_credited === true },
  };
}

export async function loadItems(db: SupabaseClient, tenantId: string): Promise<AiItem[]> {
  const { data } = await db.from("ai_items").select("id, kind, target, status, created_at, credits, content").eq("tenant_id", tenantId).neq("status", "discarded").order("created_at", { ascending: false }).limit(60);
  return (data ?? []).map((r) => ({ id: r.id as number, kind: r.kind as AiItem["kind"], target: (r.target as string) ?? null, status: r.status as AiItem["status"], createdAt: r.created_at as string, credits: Number(r.credits ?? 0), content: r.content as AiItem["content"] }));
}

export type AiProfileFull = AiProfileRow & { freeUsed: boolean; diagnosis: AiDiagnosis };

export type AiState = { ready: boolean; config: AiConfig; status: AiStatus; profile: AiProfileFull; items: AiItem[]; hasKey: boolean; hasCard: boolean; maturity: Maturity | null };

export async function aiState(tenantId: string): Promise<AiState> {
  const db = serviceClient();
  const config = await aiConfig(db);
  const { ready, status } = await aiStatus(db, tenantId, config);
  const [profile, items, key, card] = ready
    ? await Promise.all([
        loadProfile(db, tenantId),
        loadItems(db, tenantId),
        db.from("platform_secrets").select("key").eq("key", "anthropic").maybeSingle(),
        db.from("billing_profiles").select("card_id").eq("tenant_id", tenantId).maybeSingle(),
      ])
    : [await Promise.resolve({ status: "none", evaluation: null, answers: {}, profile: null, plan: [], evaluatedAt: null, freeUsed: false, diagnosis: { paidAt: null, price: null, credited: false } } as AiProfileFull), [] as AiItem[], { data: null }, { data: null }];
  return { ready, config, status, profile, items, hasKey: Boolean(key.data), hasCard: Boolean((card.data as { card_id?: string } | null)?.card_id), maturity: ready ? await stateMaturity(db, tenantId, config) : null };
}

async function stateMaturity(db: SupabaseClient, tenantId: string, config: AiConfig): Promise<Maturity | null> {
  const { data: t } = await db.from("tenants").select("slug").eq("id", tenantId).maybeSingle();
  const { data } = t?.slug ? await db.rpc("seo_report", { tenant_slug: t.slug, n_days: 28 }) : { data: null };
  return loadMaturity(db, tenantId, config.maturity, reportFrom(data)).catch(() => null);
}

// ─────────── Acciones ───────────

export type Ctx = { tenantId: string; slug: string; userId: string | null };

/** Revisa que haya suscripción activa y créditos para la acción (las gratis solo necesitan la suscripción). */
export async function gate(db: SupabaseClient, c: Ctx, action: AiActionId, free: boolean, diagnosis = false): Promise<{ ok: true; cfg: AiConfig } | { ok: false; message: string }> {
  // Marca en demo: sin llamadas reales a Claude (cuestan a la empresa).
  if (await inDemo(db, c.tenantId)) return { ok: false, message: DEMO_AI_MSG };
  const cfg = await aiConfig(db);
  const { ready, status } = await aiStatus(db, c.tenantId, cfg);
  if (!ready) return { ok: false, message: MISSING_0046 };
  // Diagnóstico pagado (pago único): habilita la bienvenida sin pack.
  if (diagnosis) return { ok: true, cfg };
  if (!status.active) return { ok: false, message: status.paused ? "Tu Asesor IA está en pausa por un cobro pendiente. Revisa tu tarjeta en Ajustes › Suscripción." : "Primero contrata un pack del Asesor IA." };
  if (!free && creditsLeft(status) < cfg.estimate[action]) {
    return {
      ok: false,
      message: status.overageMode === "continue" ? "Llegaste al tope de exceso de este mes. Sube el tope o espera al próximo mes." : "Se acabaron tus créditos de este mes. Puedes activar «Seguir con exceso» o subir de pack.",
    };
  }
  return { ok: true, cfg };
}

/** Bienvenida, paso 1: evaluación completa + preguntas para el dueño. Gratis la primera vez. */
export async function runEvaluation(c: Ctx): Promise<Result> {
  const db = serviceClient();
  const prof = await loadProfile(db, c.tenantId);
  const cfg0 = await aiConfig(db);
  // Diagnóstico comprado y todavía sin evaluar (primera vez o actualización): la evaluación ya está pagada.
  const diag = diagnosisPending(prof);
  const free = (cfg0.freeOnboarding && !prof.freeUsed) || diag;
  const g = await gate(db, c, "evaluate", free, diag);
  if (!g.ok) return g;
  const ctx = await loadContext(db, c.slug, null, c.tenantId);
  if (!ctx) return { ok: false, message: "No encontramos la tienda en la base." };
  const model = g.cfg.models.evaluate;
  const r = await claudeJson<AiEvaluation>({ model, system: SYSTEM.evaluate, context: ctx.context, task: "Haz la evaluación inicial de esta tienda.", schema: SCHEMAS.evaluate, effort: "high", maxTokens: 32000 });
  await recordUsage(db, c.tenantId, c.userId, "evaluate", model, r, !free);
  if (!r.ok) return r;
  const evaluation: AiEvaluation = { ...r.data, score: Math.max(0, Math.min(100, Math.round(r.data.score))), questions: r.data.questions.slice(0, 10).map((q, i) => ({ ...q, id: q.id || `q${i + 1}` })) };
  const answers = Object.fromEntries(evaluation.questions.map((q) => [q.id, q.suggested]));
  const { error } = await db.from("ai_profiles").upsert({ tenant_id: c.tenantId, status: "questions", evaluation, answers, evaluated_at: new Date().toISOString(), updated_at: new Date().toISOString(), ...(free ? { free_used: true } : {}) });
  if (error) return { ok: false, message: missing(error.message) };
  return { ok: true, message: free ? "Listo: terminamos la evaluación de tu tienda (sin costo). Confirma las respuestas para armar tu perfil." : "Listo: evaluación actualizada. Confirma las respuestas." };
}

/** Bienvenida, paso 2: respuestas del dueño → perfil de la marca + plan de 30 días. */
export async function saveAnswers(c: Ctx, raw: Record<string, string>): Promise<Result> {
  const db = serviceClient();
  const prof = await loadProfile(db, c.tenantId);
  if (!prof.evaluation) return { ok: false, message: "Primero haz la evaluación inicial." };
  const answers = Object.fromEntries(prof.evaluation.questions.map((q) => [q.id, String(raw[q.id] ?? "").trim().slice(0, 800)]));
  const cfg0 = await aiConfig(db);
  // El perfil de la bienvenida también es gratis si la evaluación lo fue (primera vez).
  const first = prof.status === "questions" && !prof.profile;
  // Perfil del diagnóstico pagado: la evaluación de ese diagnóstico se hizo después del pago y falta el perfil.
  const diag = Boolean(prof.diagnosis.paidAt) && prof.status === "questions" && Date.parse(prof.evaluatedAt ?? "") >= Date.parse(prof.diagnosis.paidAt!);
  const free = (cfg0.freeOnboarding && first) || diag;
  const g = await gate(db, c, "profile", free, diag);
  if (!g.ok) return g;
  const ctx = await loadContext(db, c.slug, null, c.tenantId);
  if (!ctx) return { ok: false, message: "No encontramos la tienda en la base." };
  const qa = prof.evaluation.questions.map((q) => ({ pregunta: q.question, respuesta: answers[q.id] || "(sin respuesta)" }));
  const model = g.cfg.models.profile;
  const r = await claudeJson<{ profile: AiProfileData; plan: AiTask[] }>({
    model,
    system: SYSTEM.profile,
    context: ctx.context,
    task: `Evaluación inicial (JSON): ${JSON.stringify({ hallazgos: prof.evaluation.findings, resumen: prof.evaluation.summary })}\n\nRespuestas del dueño (JSON): ${JSON.stringify(qa)}\n\nArma el perfil de la marca y el plan de 30 días.`,
    schema: SCHEMAS.profile,
    effort: "medium",
  });
  await recordUsage(db, c.tenantId, c.userId, "profile", model, r, !free);
  if (!r.ok) return r;
  const { error } = await db.from("ai_profiles").update({ status: "ready", answers, profile: r.data.profile, plan: r.data.plan.slice(0, 5), updated_at: new Date().toISOString() }).eq("tenant_id", c.tenantId);
  if (error) return { ok: false, message: missing(error.message) };
  return { ok: true, message: "Listo: tu perfil de marca y tu plan de 30 días están armados." };
}

/** El dueño corrige el perfil a mano (sin costo). */
export async function editProfile(tenantId: string, p: AiProfileData): Promise<Result> {
  const list = (v: unknown) => (Array.isArray(v) ? v.map((x) => String(x).trim().slice(0, 120)).filter(Boolean).slice(0, 20) : []);
  const s = (v: unknown, n = 600) => String(v ?? "").trim().slice(0, n);
  const profile: AiProfileData = {
    audience: s(p.audience),
    zones: list(p.zones),
    differentiators: list(p.differentiators),
    competitors: list(p.competitors),
    seasons: list(p.seasons),
    tone: s(p.tone, 200),
    keywords: list(p.keywords),
    confirmed: list(p.confirmed),
    discarded: list(p.discarded),
    summary: s(p.summary, 1200),
  };
  const { error } = await serviceClient().from("ai_profiles").update({ profile, updated_at: new Date().toISOString() }).eq("tenant_id", tenantId);
  return error ? { ok: false, message: missing(error.message) } : { ok: true, message: "Perfil guardado. El asesor lo usa desde ya." };
}

/** Texto SEO de un producto (borrador para aplicar). */
export async function draftProduct(c: Ctx, productId: string): Promise<Result<ProductDraft & { credits: number }>> {
  const db = serviceClient();
  const g = await gate(db, c, "product", false);
  if (!g.ok) return g;
  const prof = await loadProfile(db, c.tenantId);
  const ctx = await loadContext(db, c.slug, prof.profile, c.tenantId);
  if (!ctx) return { ok: false, message: "No encontramos la tienda en la base." };
  const p = ctx.bundle.catalog.products.find((x) => x.id === productId);
  if (!p) return { ok: false, message: "No encontramos ese producto." };
  const model = g.cfg.models.product;
  const r = await claudeJson<ProductDraft>({ model, system: SYSTEM.product, context: ctx.context, task: `Escribe los textos SEO del producto con id "${p.id}" («${p.name}»).`, schema: SCHEMAS.product, effort: "medium" });
  const credits = await recordUsage(db, c.tenantId, c.userId, "product", model, r, true);
  if (!r.ok) return r;
  const { error } = await db.from("ai_items").insert({ tenant_id: c.tenantId, kind: "product", target: p.id, content: r.data, credits, created_by: c.userId });
  if (error) return { ok: false, message: missing(error.message) };
  return { ok: true, message: `Listo: textos de «${p.name}» para revisar (${credits} créditos).`, data: { ...r.data, credits } };
}

/** Informe interpretado de los últimos 28 días. */
export async function draftReport(c: Ctx): Promise<Result> {
  const db = serviceClient();
  const g = await gate(db, c, "report", false);
  if (!g.ok) return g;
  const prof = await loadProfile(db, c.tenantId);
  const ctx = await loadContext(db, c.slug, prof.profile, c.tenantId);
  if (!ctx) return { ok: false, message: "No encontramos la tienda en la base." };
  const model = g.cfg.models.report;
  const r = await claudeJson<ReportDraft>({ model, system: SYSTEM.report, context: ctx.context, task: "Escribe el informe de los últimos 28 días.", schema: SCHEMAS.report, effort: "medium" });
  const credits = await recordUsage(db, c.tenantId, c.userId, "report", model, r, true);
  if (!r.ok) return r;
  const { error } = await db.from("ai_items").insert({ tenant_id: c.tenantId, kind: "report", target: todayLima(), content: r.data, credits, created_by: c.userId });
  if (error) return { ok: false, message: missing(error.message) };
  return { ok: true, message: `Listo: tu informe está abajo (${credits} créditos).` };
}

export type CategorySuggestion = { lines: { lineId: string; id: string; path: string; why: string }[]; products: { productId: string; id: string; path: string; why: string }[] };

/**
 * Categorías de Google Shopping elegidas por el asesor (no guarda nada: el admin las pone como borrador para revisar y publicar).
 * Dos llamadas: primero el primer nivel de la taxonomía (lista corta), luego la categoría exacta con solo esas ramas.
 */
export async function suggestCategories(c: Ctx): Promise<Result<CategorySuggestion>> {
  const db = serviceClient();
  const g = await gate(db, c, "category", false);
  if (!g.ok) return g;
  const b = await loadBundleFromDb(c.slug);
  if (!b) return { ok: false, message: "No encontramos la tienda en la base." };
  let taxonomy: TaxonomyEntry[];
  try {
    const res = await fetch(taxonomyUrl("es-ES"), { next: { revalidate: 604800 } });
    taxonomy = res.ok ? parseTaxonomy(await res.text()) : [];
  } catch {
    taxonomy = [];
  }
  if (!taxonomy.length) return { ok: false, message: "No pudimos leer la lista de categorías de Google. Inténtalo en un rato." };

  const listed = b.catalog.products.filter((p) => p.status !== "draft");
  const lineIds = new Set(listed.map((p) => p.line));
  const catalog = {
    tienda: b.tenant.name,
    lineas: b.catalog.lines.filter((l) => lineIds.has(l.id)).map((l) => ({ lineId: l.id, nombre: l.name })),
    productos: listed.slice(0, 80).map((p) => ({ productId: p.id, lineId: p.line, nombre: p.name, descripcion: cut(plainText(p.description), 300) })),
  };
  if (!catalog.lineas.length) return { ok: false, message: "Aún no tienes productos publicados." };
  const context = `Catálogo (JSON):\n${JSON.stringify(catalog)}`;
  const model = g.cfg.models.category;

  const tops = [...new Set(taxonomy.map((e) => e.path.split(" > ")[0]))];
  const r1 = await claudeJson<{ tops: string[] }>({ model, system: SYSTEM.categoryTop, context, task: `Categorías de primer nivel de Google:\n${tops.join("\n")}`, schema: SCHEMAS.categoryTop, effort: "low", maxTokens: 4000 });
  let credits = await recordUsage(db, c.tenantId, c.userId, "category", model, r1, true);
  if (!r1.ok) return r1;
  const chosen = r1.data.tops.filter((t) => tops.includes(t)).slice(0, 3);
  if (!chosen.length) return { ok: false, message: "El asesor no encontró una categoría de Google para tu catálogo. Elígela a mano." };
  const branch = taxonomy.filter((e) => chosen.some((t) => e.path === t || e.path.startsWith(`${t} > `)));

  const r2 = await claudeJson<{ lines: { lineId: string; code: string; why: string }[]; products: { productId: string; code: string; why: string }[] }>({
    model,
    system: SYSTEM.category,
    context,
    task: `Taxonomía de Google (código - ruta):\n${branch.map((e) => `${e.id} - ${e.path}`).join("\n")}\n\nElige la categoría de cada línea y de los productos que van en otra.`,
    schema: SCHEMAS.category,
    effort: "medium",
    maxTokens: 8000,
  });
  credits += await recordUsage(db, c.tenantId, c.userId, "category", model, r2, true);
  if (!r2.ok) return r2;

  // Solo códigos reales de Google y líneas/productos que existen.
  const byId = new Map(taxonomy.map((e) => [e.id, e]));
  const why = (s: string) => String(s ?? "").trim().slice(0, 240);
  const lines = r2.data.lines.filter((x) => lineIds.has(x.lineId) && byId.has(String(x.code))).map((x) => ({ lineId: x.lineId, id: String(x.code), path: byId.get(String(x.code))!.path, why: why(x.why) }));
  const lineCode = new Map(lines.map((l) => [l.lineId, l.id]));
  const products = r2.data.products
    .filter((x) => byId.has(String(x.code)))
    .map((x) => ({ x, p: listed.find((p) => p.id === x.productId) }))
    .filter(({ x, p }) => p && lineCode.get(p.line) !== String(x.code))
    .map(({ x }) => ({ productId: x.productId, id: String(x.code), path: byId.get(String(x.code))!.path, why: why(x.why) }));
  if (!lines.length) return { ok: false, message: "El asesor no devolvió categorías válidas. Inténtalo de nuevo." };
  return { ok: true, message: `El asesor eligió ${lines.length} ${lines.length === 1 ? "categoría de línea" : "categorías de línea"}${products.length ? ` y ${products.length} de productos` : ""} (${credits} créditos). Revísalas y toca «Publicar» para guardarlas.`, data: { lines, products } };
}

export type SeoTarget = { kind: "home" } | { kind: "page"; key: string } | { kind: "product"; id: string };

/** Ruta pública de la página (igual que en seo_changes y Search Console). */
export function seoTargetPath(t: SeoTarget): string {
  if (t.kind === "home") return "/";
  if (t.kind === "product") return `/p/${t.id}`;
  return t.key.startsWith("linea:") ? `/tienda/${t.key.slice(6)}` : `/${t.key}`;
}

const dayMs = 86_400_000;
const ymd = (t: number) => new Date(t).toISOString().slice(0, 10);

/**
 * Consejo del asesor para el título y la descripción de una página: lee sus clics, impresiones y posición
 * (Search Console por página), la etapa de la tienda y los cambios recientes con su efecto antes/después.
 * No guarda nada: el admin pone lo que el dueño elija como borrador.
 */
export async function adviseSeoText(c: Ctx, target: SeoTarget, current: { title: string; description: string }): Promise<Result<SeoTextAdvice>> {
  const db = serviceClient();
  const g = await gate(db, c, "seoText", false);
  if (!g.ok) return g;
  const prof = await loadProfile(db, c.tenantId);
  const ctx = await loadContext(db, c.slug, prof.profile, c.tenantId);
  if (!ctx) return { ok: false, message: "No encontramos la tienda en la base." };
  const path = seoTargetPath(target);
  const product = target.kind === "product" ? ctx.bundle.catalog.products.find((p) => p.id === target.id) : null;
  if (target.kind === "product" && !product) return { ok: false, message: "No encontramos ese producto." };

  // Resultados diarios de esta página (últimos 120 días).
  const since = ymd(Date.now() - 120 * dayMs);
  const q = db.from("seo_page_daily").select("day, page, clicks, impressions, position").eq("tenant_id", c.tenantId).gte("day", since);
  const { data: rowsRaw } = path === "/" ? await q : await q.like("page", `%${path}`);
  const rows = (rowsRaw ?? []).filter((r) => {
    try {
      return new URL(String(r.page)).pathname === path;
    } catch {
      return false;
    }
  });
  const daily = new Map<string, { c: number; i: number; pw: number }>();
  for (const r of rows) {
    const d = daily.get(String(r.day)) ?? { c: 0, i: 0, pw: 0 };
    d.c += Number(r.clicks ?? 0);
    d.i += Number(r.impressions ?? 0);
    d.pw += Number(r.position ?? 0) * Number(r.impressions ?? 0);
    daily.set(String(r.day), d);
  }
  const lastDay = [...daily.keys()].sort().at(-1) ?? ymd(Date.now() - 3 * dayMs);
  const windowStats = (from: string, to: string) => {
    let cl = 0, im = 0, pw = 0, n = 0;
    for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += dayMs) {
      const d = daily.get(ymd(t));
      n++;
      if (!d) continue;
      cl += d.c;
      im += d.i;
      pw += d.pw;
    }
    return { dias: n, clics: cl, impresiones: im, clicsPorDia: n ? +(cl / n).toFixed(2) : 0, impresionesPorDia: n ? +(im / n).toFixed(1) : 0, ctr: im ? `${((cl / im) * 100).toFixed(1)}%` : "—", posicion: im ? +(pw / im).toFixed(1) : null };
  };
  const last28 = windowStats(ymd(Date.parse(`${lastDay}T00:00:00Z`) - 27 * dayMs), lastDay);
  const prev28 = windowStats(ymd(Date.parse(`${lastDay}T00:00:00Z`) - 55 * dayMs), ymd(Date.parse(`${lastDay}T00:00:00Z`) - 28 * dayMs));

  // Cambios de esta página con su efecto (14 días antes contra lo que va desde el cambio).
  const { data: ch } = await db.from("seo_changes").select("at, field, label, before, after").eq("tenant_id", c.tenantId).eq("path", path).gte("at", `${since}T00:00:00Z`).order("at", { ascending: false }).limit(12);
  const cambios = (ch ?? []).map((x) => {
    const day = String(x.at).slice(0, 10);
    const daysAgo = Math.round((Date.now() - Date.parse(String(x.at))) / dayMs);
    return {
      fecha: day,
      haceDias: daysAgo,
      que: x.label,
      antes: cut(String(x.before ?? ""), 200) || "(vacío)",
      despues: cut(String(x.after ?? ""), 200) || "(vacío)",
      resultados14DiasAntes: windowStats(ymd(Date.parse(`${day}T00:00:00Z`) - 14 * dayMs), ymd(Date.parse(`${day}T00:00:00Z`) - dayMs)),
      resultadosDesdeElCambio: day <= lastDay ? windowStats(day, lastDay) : "todavía sin datos de Google (llegan con 2 o 3 días de atraso)",
    };
  });

  const seo = ctx.bundle.seo;
  const pagina = {
    tipo: target.kind === "home" ? "página de inicio" : target.kind === "product" ? "producto" : "otra página",
    ruta: path,
    producto: product ? { id: product.id, nombre: product.name, descripcion: cut(plainText(product.description), 500) } : undefined,
    tituloActual: current.title || "(vacío: usa el nombre)",
    descripcionActual: current.description || "(vacía: usa la descripción general o la del producto)",
    formatoDelTitulo: target.kind === "home" ? "el título va tal cual" : `en Google se ve como «${seo.titleTemplate}» (%s = tu título)`,
    limites: { titulo: SEO_LIMITS.title, descripcion: SEO_LIMITS.description },
    resultadosUltimos28Dias: last28,
    resultados28DiasAnteriores: prev28,
    ultimoDiaConDatos: lastDay,
    cambiosRecientes: cambios.length ? cambios : "sin cambios registrados en los últimos 120 días",
  };
  const model = g.cfg.models.seoText;
  const r = await claudeJson<SeoTextAdvice>({ model, system: SYSTEM.seoText, context: ctx.context, task: `Página a revisar (JSON): ${JSON.stringify(pagina)}`, schema: SCHEMAS.seoText, effort: "medium", maxTokens: 8000 });
  const credits = await recordUsage(db, c.tenantId, c.userId, "seoText", model, r, true);
  if (!r.ok) return r;
  const data: SeoTextAdvice = { ...r.data, titleOptions: r.data.titleOptions.slice(0, 3), revert: r.data.verdict === "revert" ? r.data.revert : null };
  return { ok: true, message: `Listo (${credits} créditos).`, data };
}

// ─────────── IA en todo el admin (un clic) ───────────

/** Hallazgos del diagnóstico para juntarlos con la tarea (lo que el asesor ya vio de la tienda). */
const diagnosisOf = (p: AiProfileFull) =>
  p.evaluation
    ? { puntaje: p.evaluation.score, resumen: p.evaluation.summary, hallazgos: p.evaluation.findings.map((f) => ({ tema: f.title, detalle: cut(f.detail, 300), atencion: f.level, normalParaSuEtapa: f.expected ?? false })) }
    : "todavía no hay diagnóstico de la tienda";

export type FixInput = { tag: string; level: string; title: string; fact: string; why: string; action: string; edit?: string };

/** Qué mejorar: cómo resolver una recomendación, unida al diagnóstico, el perfil y la etapa. No guarda nada. */
export async function adviseFix(c: Ctx, reco: FixInput): Promise<Result<FixAdvice>> {
  const db = serviceClient();
  const g = await gate(db, c, "fix", false);
  if (!g.ok) return g;
  const prof = await loadProfile(db, c.tenantId);
  const ctx = await loadContext(db, c.slug, prof.profile, c.tenantId);
  if (!ctx) return { ok: false, message: "No encontramos la tienda en la base." };
  const task = { recomendacion: { origen: reco.tag, prioridadDeLaPantalla: reco.level, tema: reco.title, quePasa: reco.fact, porQue: reco.why, queHacer: reco.action, dondeSeEdita: reco.edit ?? null }, diagnostico: diagnosisOf(prof) };
  const model = g.cfg.models.fix;
  const r = await claudeJson<FixAdvice>({ model, system: SYSTEM.fix, context: ctx.context, task: `Recomendación a resolver (JSON): ${JSON.stringify(task)}`, schema: SCHEMAS.fix, effort: "medium", maxTokens: 8000 });
  const credits = await recordUsage(db, c.tenantId, c.userId, "fix", model, r, true);
  if (!r.ok) return r;
  const data: FixAdvice = { ...r.data, steps: r.data.steps.slice(0, 6), drafts: r.data.drafts.slice(0, 5), keywords: [...new Set(r.data.keywords.map(normPhrase).filter((k) => k.length >= 3))].slice(0, 5) };
  return { ok: true, message: `Listo (${credits} créditos).`, data };
}

/** Palabras clave: el asesor recomienda búsquedas a ganar (sin repetir las que ya tiene). No guarda nada. */
export async function suggestKeywords(c: Ctx): Promise<Result<KeywordIdea[]>> {
  const db = serviceClient();
  const g = await gate(db, c, "keywords", false);
  if (!g.ok) return g;
  const prof = await loadProfile(db, c.tenantId);
  const ctx = await loadContext(db, c.slug, prof.profile, c.tenantId);
  if (!ctx) return { ok: false, message: "No encontramos la tienda en la base." };
  const [{ data: kws }, { data: groups }] = await Promise.all([
    db.from("seo_keywords").select("phrase").eq("tenant_id", c.tenantId),
    db.from("seo_keyword_groups").select("name, is_brand").eq("tenant_id", c.tenantId),
  ]);
  const taken = new Set((kws ?? []).map((k) => normPhrase(String(k.phrase))));
  const { catalog } = ctx.bundle;
  const live = catalog.products.filter((p) => p.status !== "draft");
  const paginas = ["/", "/tienda", ...catalog.lines.filter((l) => live.some((p) => p.line === l.id)).map(linePath), ...live.slice(0, 60).map(productPath)];
  const task = { yaTiene: [...taken], grupos: (groups ?? []).map((x) => ({ nombre: x.name, deMarca: x.is_brand })), paginas };
  const model = g.cfg.models.keywords;
  const r = await claudeJson<{ ideas: KeywordIdea[] }>({ model, system: SYSTEM.keywords, context: ctx.context, task: `Datos para recomendar (JSON): ${JSON.stringify(task)}`, schema: SCHEMAS.keywords, effort: "medium", maxTokens: 8000 });
  const credits = await recordUsage(db, c.tenantId, c.userId, "keywords", model, r, true);
  if (!r.ok) return r;
  const seen = new Set(taken);
  const ideas = r.data.ideas
    .map((k) => ({ ...k, phrase: normPhrase(String(k.phrase ?? "")).slice(0, 120), group: String(k.group ?? "").trim().slice(0, 60), why: String(k.why ?? "").trim().slice(0, 240), priority: ([1, 2, 3].includes(k.priority) ? k.priority : 2) as 1 | 2 | 3, target: k.target && paginas.includes(k.target) ? k.target : null, brand: k.brand === true }))
    .filter((k) => k.phrase.length >= 3 && !seen.has(k.phrase) && seen.add(k.phrase))
    .slice(0, 15);
  if (!ideas.length) return { ok: false, message: "El asesor no encontró palabras nuevas para recomendarte. Prueba en unas semanas, con más datos de Google." };
  return { ok: true, message: `El asesor te recomienda ${ideas.length} palabras clave (${credits} créditos).`, data: ideas };
}

export type TextField = { path: string; label: string; value: string };

/** Textos: cambios propuestos campo por campo para una sección. No guarda nada. */
export async function draftTexts(c: Ctx, section: { title: string; where: string }, fields: TextField[]): Promise<Result<TextSuggestion[]>> {
  const db = serviceClient();
  const g = await gate(db, c, "texts", false);
  if (!g.ok) return g;
  const prof = await loadProfile(db, c.tenantId);
  const ctx = await loadContext(db, c.slug, prof.profile, c.tenantId);
  if (!ctx) return { ok: false, message: "No encontramos la tienda en la base." };
  const byPath = new Map(fields.map((f) => [f.path, f]));
  const task = { seccion: section.title, dondeSeVe: section.where, campos: fields.map((f) => ({ path: f.path, que: f.label, actual: f.value || "(vacío)", largo: f.value.length })) };
  const model = g.cfg.models.texts;
  const r = await claudeJson<{ suggestions: TextSuggestion[] }>({ model, system: SYSTEM.texts, context: ctx.context, task: `Sección a mejorar (JSON): ${JSON.stringify(task)}`, schema: SCHEMAS.texts, effort: "medium", maxTokens: 8000 });
  const credits = await recordUsage(db, c.tenantId, c.userId, "texts", model, r, true);
  if (!r.ok) return r;
  const out = r.data.suggestions
    .filter((x) => byPath.has(x.path))
    .map((x) => ({ path: x.path, value: String(x.value ?? "").trim().slice(0, Math.max(80, byPath.get(x.path)!.value.length * 3 + 120)), why: String(x.why ?? "").trim().slice(0, 240) }))
    .filter((x) => x.value && x.value !== byPath.get(x.path)!.value)
    // Las variables ({nombre}, {link}…) se reemplazan solas: si el asesor perdió alguna, se descarta la propuesta.
    .filter((x) => (byPath.get(x.path)!.value.match(/\{\w+\}/g) ?? []).every((v) => x.value.includes(v)))
    .slice(0, 8);
  if (!out.length) return { ok: true, message: `El asesor revisó esta sección y no ve cambios que valgan la pena (${credits} créditos).`, data: [] };
  return { ok: true, message: `El asesor propone ${out.length} ${out.length === 1 ? "cambio" : "cambios"} (${credits} créditos). Revisa y usa los que te gusten.`, data: out };
}

const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;

/** Solo fotos de la marca en el almacenamiento de Shopin (nada de URLs de afuera). */
export function photoUrl(slug: string, src: string): string | null {
  if (!SUPABASE_URL) return null;
  try {
    const u = new URL(src);
    const base = new URL(SUPABASE_URL);
    return u.origin === base.origin && u.pathname.startsWith(`/storage/v1/object/public/media/${slug}/`) ? u.toString() : null;
  } catch {
    return null;
  }
}

export type PhotoReview = PhotoAdvice & { bytes: number };

/** Fotos: Claude mira la foto (textos encima, fondo, nitidez, encuadre) junto con su peso y medidas. */
export async function reviewPhoto(c: Ctx, src: string, info: { use: string; width: number | null; height: number | null }): Promise<Result<PhotoReview>> {
  const url = photoUrl(c.slug, src);
  if (!url) return { ok: false, message: "Esta foto todavía no se puede revisar (solo las que están guardadas en tu tienda)." };
  const db = serviceClient();
  const g = await gate(db, c, "photo", false);
  if (!g.ok) return g;
  let bytes: ArrayBuffer;
  let type: string;
  try {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) return { ok: false, message: "No pudimos abrir la foto." };
    type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
    bytes = await res.arrayBuffer();
  } catch {
    return { ok: false, message: "No pudimos abrir la foto." };
  }
  if (!PHOTO_TYPES.includes(type as (typeof PHOTO_TYPES)[number])) return { ok: false, message: "Ese formato de foto no se puede revisar." };
  if (bytes.byteLength > 3_700_000) return { ok: false, message: `La foto pesa ${(bytes.byteLength / 1_000_000).toFixed(1)} MB: es demasiado para el celular. Súbela de nuevo (el admin la achica sola) y vuelve a revisarla.` };
  const b = await loadBundleFromDb(c.slug);
  const pal = b ? (b.tenant.palettes[b.tenant.defaultPalette] ?? Object.values(b.tenant.palettes)[0]) : null;
  const colors = pal ? `Colores de la marca: fondo ${pal.bg}, principal ${pal.primary}, acento ${pal.accent}, texto ${pal.text}.` : "";
  const context = `Tienda: ${b?.tenant.name ?? c.slug}. Vende: ${(b?.catalog.lines ?? []).map((l) => l.name).join(", ") || "productos varios"}. ${colors}`.trim();
  const task = `Foto a revisar. Se usa en: ${info.use || "todavía no se usa"}. Peso: ${Math.round(bytes.byteLength / 1024)} KB. Medidas: ${info.width && info.height ? `${info.width} × ${info.height} px` : "no las sabemos"}.`;
  const model = g.cfg.models.photo;
  const r = await claudeJson<PhotoAdvice>({ model, system: SYSTEM.photo, context, task, schema: SCHEMAS.photo, effort: "low", maxTokens: 4000, image: { data: Buffer.from(bytes).toString("base64"), mediaType: type as (typeof PHOTO_TYPES)[number] } });
  const credits = await recordUsage(db, c.tenantId, c.userId, "photo", model, r, true);
  if (!r.ok) return r;
  return { ok: true, message: `Listo (${credits} créditos).`, data: { ...r.data, issues: r.data.issues.slice(0, 5), alt: r.data.alt.slice(0, 125), bytes: bytes.byteLength } };
}

/** Tiendas físicas: consejos para la ficha de Google Business de un local (con los datos que tiene en la web). */
export async function adviseLocal(c: Ctx, local: Record<string, unknown>): Promise<Result<LocalAdvice>> {
  const db = serviceClient();
  const g = await gate(db, c, "local", false);
  if (!g.ok) return g;
  const prof = await loadProfile(db, c.tenantId);
  const ctx = await loadContext(db, c.slug, prof.profile, c.tenantId);
  if (!ctx) return { ok: false, message: "No encontramos la tienda en la base." };
  const model = g.cfg.models.local;
  const r = await claudeJson<LocalAdvice>({ model, system: SYSTEM.local, context: ctx.context, task: `Local (JSON, como está en la web): ${cut(JSON.stringify(local), 5000)}`, schema: SCHEMAS.local, effort: "medium", maxTokens: 8000 });
  const credits = await recordUsage(db, c.tenantId, c.userId, "local", model, r, true);
  if (!r.ok) return r;
  return { ok: true, message: `Listo (${credits} créditos).`, data: { ...r.data, checklist: r.data.checklist.slice(0, 12), description: r.data.description.slice(0, 750), categories: r.data.categories.slice(0, 4), posts: r.data.posts.slice(0, 3) } };
}

export async function setItemStatus(tenantId: string, id: number, status: "applied" | "discarded"): Promise<Result> {
  const { error } = await serviceClient().from("ai_items").update({ status, updated_at: new Date().toISOString() }).eq("id", id).eq("tenant_id", tenantId);
  return error ? { ok: false, message: missing(error.message) } : { ok: true, message: status === "applied" ? "Marcado como aplicado." : "Descartado." };
}

// ─────────── Shopin ───────────

export type AiUsageRow = { slug: string; name: string; pack: AiPackId | null; mode: AiMode | null; price: number; credits: number; used: number; costUsd: number; calls: number; free: number };

/** Consumo del mes por marca (Shopin › Asesor IA): créditos, costo real y margen. */
export async function usageByBrand(month: string): Promise<{ ready: boolean; rows: AiUsageRow[] }> {
  const db = serviceClient();
  const cfg = await aiConfig(db);
  const since = `${month}-01`;
  const { data, error } = await db.from("ai_usage").select("tenant_id, credits, cost_usd, billable").gte("created_at", `${since}T05:00:00Z`);
  if (error) return { ready: false, rows: [] };
  const { data: tenants } = await db.from("tenants").select("id, slug, name");
  const by = new Map<string, { credits: number; cost: number; calls: number; free: number }>();
  for (const r of data ?? []) {
    const k = r.tenant_id as string;
    const v = by.get(k) ?? { credits: 0, cost: 0, calls: 0, free: 0 };
    v.calls += 1;
    v.cost += Number(r.cost_usd ?? 0);
    if (r.billable) v.credits += Number(r.credits ?? 0);
    else v.free += Number(r.cost_usd ?? 0);
    by.set(k, v);
  }
  const rows: AiUsageRow[] = [];
  for (const t of tenants ?? []) {
    const { status } = await aiStatus(db, t.id as string, cfg);
    const u = by.get(t.id as string);
    if (!status.orderId && !u) continue;
    rows.push({ slug: t.slug as string, name: t.name as string, pack: status.pack, mode: status.mode, price: status.price, credits: status.credits, used: status.used, costUsd: u?.cost ?? 0, calls: u?.calls ?? 0, free: u?.free ?? 0 });
  }
  return { ready: true, rows: rows.sort((a, b) => b.costUsd - a.costUsd) };
}
