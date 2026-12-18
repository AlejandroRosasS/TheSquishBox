/**
 * Asesor IA de SEO y GEO (migración 0046): configuración, packs y cuentas de créditos.
 * Sin dependencias de servidor: lo usan Shopin, el admin de la marca (navegador) y el servidor.
 *
 * · 1 crédito = US$ 0.01 de costo real en Claude. Cada llamada mide sus tokens reales y los convierte a créditos,
 *   así el margen no depende de qué modelo use cada acción.
 * · Packs tipo gaseosa de cine (chico, mediano, grande): el chico es el más caro por crédito.
 * · Dos modalidades: mes a mes (más caro) y anual con pago mensual (compromiso de 12 meses, salida con N cuotas).
 * · Exceso: bloques de créditos más caros que el pack chico, con un tope mensual que pone la marca.
 * Todo editable en Shopin › Asesor IA (platform_settings 'ai_agent').
 */

import { DEFAULT_MATURITY, maturityConfigFrom, type MaturityConfig } from "./maturity";

export type AiPackId = "s" | "m" | "l";
export const AI_PACK_IDS: AiPackId[] = ["s", "m", "l"];
export type AiMode = "monthly" | "annual";
export const AI_MODE_LABEL: Record<AiMode, string> = { monthly: "Mes a mes", annual: "Anual con pago mensual" };

export type AiPack = { id: AiPackId; name: string; credits: number; monthly: number; annual: number };

/** Acciones del asesor. `model` se elige en Shopin; `credits` es el estimado que se muestra antes de usarla. */
export type AiActionId =
  | "evaluate" | "profile" | "product" | "report" | "category" | "seoText" | "fix" | "keywords" | "texts" | "photo" | "local"
  | "ask" | "sales" | "push" | "message" | "reply" | "reviewPlan" | "weekly" | "whoToWrite" | "post" | "tip" | "geo" | "mentions";
export const AI_ACTIONS: { id: AiActionId; label: string; hint: string }[] = [
  { id: "evaluate", label: "Evaluación inicial", hint: "Lee toda la tienda y Google, y arma el diagnóstico con preguntas para el dueño." },
  { id: "profile", label: "Perfil de la marca y plan de 30 días", hint: "Junta la evaluación con las respuestas del dueño." },
  { id: "product", label: "Texto SEO de un producto", hint: "Título y descripción para Google, descripción larga y preguntas frecuentes." },
  { id: "report", label: "Informe interpretado", hint: "Qué subió, qué bajó, por qué y las 3 cosas que conviene hacer." },
  { id: "seoText", label: "Título y descripción con datos", hint: "Para inicio, otras páginas o un producto: mira clics, etapa y cambios recientes antes de proponer." },
  { id: "category", label: "Categorías de Google Shopping", hint: "Elige la categoría oficial de Google de cada línea y de los productos que van en otra." },
  { id: "fix", label: "Resolver una oportunidad", hint: "Qué mejorar: el asesor dice si conviene ahora o esperar, los pasos y los textos listos." },
  { id: "keywords", label: "Recomendar palabras clave", hint: "Palabras clave: búsquedas reales a ganar, con grupo, prioridad y página." },
  { id: "texts", label: "Mejorar textos de la tienda", hint: "Textos: propone cambios campo por campo de una sección." },
  { id: "local", label: "Consejos de Google Business", hint: "Tiendas físicas: qué completar y mejorar en la ficha de Google de cada local." },
  { id: "photo", label: "Revisar una foto", hint: "Fotos: textos encima, fondo, nitidez, tamaño del producto y peso del archivo." },
  { id: "ask", label: "Pregúntale a tu negocio", hint: "Chat: responde con ventas, productos, clientes, stock, reseñas y Google de la marca (herramientas de solo lectura)." },
  { id: "sales", label: "Explícame mis ventas", hint: "Ventas y márgenes: qué subió, qué bajó y por qué, contra el periodo anterior." },
  { id: "push", label: "Qué empujar y qué reponer", hint: "Ventas y márgenes: reponer, empujar, subir precio o liquidar, con sell-through, margen y stock." },
  { id: "message", label: "Escribirle al cliente", hint: "Pedidos: mensaje de WhatsApp según el estado del pedido." },
  { id: "reply", label: "Responder una reseña", hint: "Reseñas: respuesta pública cálida; en las malas, disculpa y solución." },
  { id: "reviewPlan", label: "Plan para conseguir más reseñas", hint: "Reseñas: a quién pedírsela, cuándo y con qué mensaje." },
  { id: "whoToWrite", label: "¿A quién le escribo esta semana?", hint: "Clientes: elige de 5 a 10 clientes con permiso y escribe un mensaje para cada uno." },
  { id: "post", label: "Leer un post de Instagram", hint: "Convertir en producto: nombre, línea, opciones y descripción desde el post (mira la foto)." },
  { id: "tip", label: "Consejos rápidos del panel", hint: "Botones chicos de cada menú: resumen del día, pendientes, agenda, catálogo, precios, inventario, Instagram, políticas, reclamos, propuestas y cotizaciones." },
  { id: "geo", label: "¿Qué dice ChatGPT de mi tienda?", hint: "Búsqueda web: 5 preguntas como las haría un cliente, quién aparece y qué falta para que recomienden la tienda." },
  { id: "mentions", label: "Dónde conseguir menciones", hint: "Búsqueda web: directorios, blogs, medios y comunidades de Perú donde la marca puede aparecer." },
  { id: "weekly", label: "Tu semana con IA (Telegram)", hint: "Lunes 8:00, si la marca lo prende en Notificaciones. Se arma con la Batch API (mitad de precio)." },
];

export type AiModelId = "claude-sonnet-5-5" | "claude-haiku-5-5" | "claude-opus-5-5";
export const AI_MODELS: { id: AiModelId; label: string }[] = [
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (recomendado)" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5 (el más barato)" },
  { id: "claude-opus-5-5", label: "Claude Opus 5.5 (el doble que Sonnet)" },
];

/** Precio oficial en US$ por millón de tokens (platform.claude.com/docs/en/about-claude/pricing, diciembre 2026). */
export type ModelPrice = { input: number; output: number; cacheWrite: number; cacheRead: number };
export const MODEL_PRICES: Record<AiModelId, ModelPrice> = {
  "claude-sonnet-5-5": { input: 2, output: 10, cacheWrite: 2.5, cacheRead: 0.1 },
  "claude-haiku-5-5": { input: 0.1, output: 0.5, cacheWrite: 0.125, cacheRead: 0.01 },
  "claude-opus-5-5": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
};
/** Haiku 5.5 cuesta más con prompts de más de 100,000 tokens. */
const HAIKU_LONG: ModelPrice = { input: 0.5, output: 2.5, cacheWrite: 0.625, cacheRead: 0.05 };
/** Búsqueda web: US$ 10 por cada 1,000. */
export const WEB_SEARCH_USD = 0.01;

export type AiConfig = {
  /** Interruptor general: apagado, ninguna marca puede contratar (las que ya tienen siguen). */
  enabled: boolean;
  packs: AiPack[];
  /** Exceso: bloque de créditos y su precio con IGV. */
  overageBlock: number;
  overagePrice: number;
  /** Tope de exceso que se propone a la marca (soles). */
  defaultOverageCap: number;
  /** Salida anticipada del anual: cuotas que se cobran (o las que falten, si son menos). */
  exitMonths: number;
  /** Meses de compromiso del anual. */
  commitmentMonths: number;
  /** Bienvenida (evaluación y perfil) sin descontar créditos la primera vez. */
  freeOnboarding: boolean;
  /** Diagnóstico de tienda de pago único (cualquier plan): evaluación + preguntas + perfil + plan de 30 días. */
  diagnosis: { enabled: boolean; price: number; creditDays: number };
  /** Tipo de cambio para calcular (con colchón por comisión del banco e IGV de servicios del exterior). */
  fx: number;
  models: Record<AiActionId, AiModelId>;
  /** Créditos estimados por acción (lo que se muestra antes de usarla; se cobra lo real). */
  estimate: Record<AiActionId, number>;
  /** Etapas de madurez en Google y lo esperable en cada una (src/lib/ai/maturity.ts). */
  maturity: MaturityConfig;
};

export const DEFAULT_AI: AiConfig = {
  enabled: false,
  packs: [
    { id: "s", name: "Chico", credits: 200, monthly: 39.9, annual: 32.9 },
    { id: "m", name: "Mediano", credits: 500, monthly: 89.9, annual: 74.9 },
    { id: "l", name: "Grande", credits: 1250, monthly: 179.9, annual: 149.9 },
  ],
  overageBlock: 50,
  overagePrice: 14.9,
  defaultOverageCap: 29.8,
  exitMonths: 2,
  commitmentMonths: 12,
  freeOnboarding: true,
  diagnosis: { enabled: true, price: 9.9, creditDays: 30 },
  fx: 3.65,
  models: { evaluate: "claude-sonnet-5-5", profile: "claude-sonnet-5-5", product: "claude-sonnet-5-5", report: "claude-sonnet-5-5", category: "claude-sonnet-5-5", seoText: "claude-sonnet-5-5", fix: "claude-sonnet-5-5", keywords: "claude-sonnet-5-5", texts: "claude-sonnet-5-5", photo: "claude-sonnet-5-5", local: "claude-sonnet-5-5", ask: "claude-sonnet-5-5", sales: "claude-sonnet-5-5", push: "claude-sonnet-5-5", message: "claude-haiku-5-5", reply: "claude-haiku-5-5", reviewPlan: "claude-sonnet-5-5", weekly: "claude-sonnet-5-5", whoToWrite: "claude-sonnet-5-5", post: "claude-sonnet-5-5", tip: "claude-sonnet-5-5", geo: "claude-sonnet-5-5", mentions: "claude-sonnet-5-5" },
  estimate: { evaluate: 60, profile: 15, product: 4, report: 12, category: 5, seoText: 4, fix: 3, keywords: 4, texts: 4, photo: 2, local: 4, ask: 6, sales: 4, push: 4, message: 1, reply: 1, reviewPlan: 2, weekly: 3, whoToWrite: 4, post: 2, tip: 3, geo: 12, mentions: 10 },
  maturity: DEFAULT_MATURITY,
};

const num = (v: unknown, d: number, min: number, max: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};
const isModel = (v: unknown): v is AiModelId => AI_MODELS.some((m) => m.id === v);

export function aiConfigFrom(raw: unknown): AiConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const packsRaw = Array.isArray(r.packs) ? (r.packs as Record<string, unknown>[]) : [];
  const packs = DEFAULT_AI.packs.map((d) => {
    const p = packsRaw.find((x) => x?.id === d.id) ?? {};
    return {
      id: d.id,
      name: typeof p.name === "string" && p.name.trim() ? p.name.trim().slice(0, 30) : d.name,
      credits: Math.round(num(p.credits, d.credits, 10, 100000)),
      monthly: num(p.monthly, d.monthly, 3, 10000),
      annual: num(p.annual, d.annual, 3, 10000),
    };
  });
  const m = (r.models && typeof r.models === "object" ? r.models : {}) as Record<string, unknown>;
  const e = (r.estimate && typeof r.estimate === "object" ? r.estimate : {}) as Record<string, unknown>;
  const ids = AI_ACTIONS.map((a) => a.id);
  return {
    enabled: r.enabled === true,
    packs,
    overageBlock: Math.round(num(r.overageBlock, DEFAULT_AI.overageBlock, 1, 10000)),
    overagePrice: num(r.overagePrice, DEFAULT_AI.overagePrice, 3, 10000),
    defaultOverageCap: num(r.defaultOverageCap, DEFAULT_AI.defaultOverageCap, 0, 10000),
    exitMonths: Math.round(num(r.exitMonths, DEFAULT_AI.exitMonths, 0, 12)),
    commitmentMonths: Math.round(num(r.commitmentMonths, DEFAULT_AI.commitmentMonths, 1, 36)),
    freeOnboarding: r.freeOnboarding !== false,
    diagnosis: (() => {
      const d = (r.diagnosis && typeof r.diagnosis === "object" ? r.diagnosis : {}) as Record<string, unknown>;
      return {
        enabled: d.enabled !== false,
        price: num(d.price, DEFAULT_AI.diagnosis.price, 3, 10000),
        creditDays: Math.round(num(d.creditDays, DEFAULT_AI.diagnosis.creditDays, 0, 365)),
      };
    })(),
    fx: num(r.fx, DEFAULT_AI.fx, 1, 20),
    models: Object.fromEntries(ids.map((id) => [id, isModel(m[id]) ? m[id] : DEFAULT_AI.models[id]])) as Record<AiActionId, AiModelId>,
    estimate: Object.fromEntries(ids.map((id) => [id, Math.round(num(e[id], DEFAULT_AI.estimate[id], 1, 10000))])) as Record<AiActionId, number>,
    maturity: maturityConfigFrom(r.maturity),
  };
}

export const packOf = (c: AiConfig, id: string) => c.packs.find((p) => p.id === id) ?? null;
export const packPrice = (p: AiPack, mode: AiMode) => (mode === "annual" ? p.annual : p.monthly);

// ─────────── Costo real y créditos ───────────

export type TokenUsage = { input: number; output: number; cacheWrite: number; cacheRead: number; webSearches: number };

/** Costo en US$ de una llamada, con los precios oficiales del modelo. */
export function usageCostUsd(model: AiModelId, u: TokenUsage): number {
  const promptTokens = u.input + u.cacheWrite + u.cacheRead;
  const p = model === "claude-haiku-5-5" && promptTokens > 100_000 ? HAIKU_LONG : MODEL_PRICES[model];
  const usd = (u.input * p.input + u.output * p.output + u.cacheWrite * p.cacheWrite + u.cacheRead * p.cacheRead) / 1_000_000 + u.webSearches * WEB_SEARCH_USD;
  return Math.round(usd * 100000) / 100000;
}

/** 1 crédito = US$ 0.01; mínimo 1 por llamada. */
export const creditsFor = (usd: number) => Math.max(1, Math.ceil(usd * 100 - 1e-9));

/** Margen (0 a 1) de un precio con IGV, si la marca gastara todos sus créditos. Comisión Culqi aprox. 4.2%. */
export function worstMargin(priceWithIgv: number, credits: number, fx: number): number {
  const net = (priceWithIgv / 1.18) * (1 - 0.042);
  const cost = credits * 0.01 * fx + 1;
  return net > 0 ? 1 - cost / net : 0;
}

// ─────────── Estado de la suscripción de una marca ───────────

export type AiStatus = {
  /** Sin suscripción (o cancelada y vencida). */
  active: boolean;
  orderId: number | null;
  pack: AiPackId | null;
  mode: AiMode | null;
  price: number;
  credits: number;
  used: number;
  /** Créditos de exceso permitidos este periodo (según el tope). */
  overageCredits: number;
  overageMode: "pause" | "continue";
  overageCap: number;
  periodStart: string | null;
  paidUntil: string | null;
  commitmentEnd: string | null;
  cancelAtEnd: boolean;
  included: boolean;
  paused: boolean;
};

/** Créditos extra que permite el tope de exceso (bloques enteros). */
export function overageAllowance(cfg: Pick<AiConfig, "overageBlock" | "overagePrice">, mode: "pause" | "continue", cap: number): number {
  if (mode !== "continue" || cap <= 0) return 0;
  return Math.floor(cap / cfg.overagePrice + 1e-9) * cfg.overageBlock;
}

/** Bloques de exceso a cobrar por los créditos usados de más (redondeo hacia arriba). */
export function overageBlocks(cfg: Pick<AiConfig, "overageBlock">, credits: number, used: number): number {
  return used > credits ? Math.ceil((used - credits) / cfg.overageBlock) : 0;
}

export const creditsLeft = (s: Pick<AiStatus, "credits" | "used" | "overageCredits">) => Math.max(0, s.credits + s.overageCredits - s.used);

/** Cuánto se cobra por salir antes del anual: N cuotas, o las que falten si son menos. */
export function exitFee(o: { price: number; exitMonths: number; paidUntil: string | null; commitmentEnd: string | null }): { months: number; amount: number } {
  if (!o.commitmentEnd || !o.paidUntil || o.paidUntil >= o.commitmentEnd) return { months: 0, amount: 0 };
  const [y1, m1] = o.paidUntil.split("-").map(Number);
  const [y2, m2] = o.commitmentEnd.split("-").map(Number);
  const left = Math.max(0, (y2 - y1) * 12 + (m2 - m1));
  const months = Math.min(o.exitMonths, left);
  return { months, amount: Math.round(months * o.price * 100) / 100 };
}

// ─────────── Bienvenida, perfil e ítems ───────────

/**
 * level = cuánta atención le conviene dar para mejorar (no urgencia). expected = es normal para la etapa de la tienda
 * (las evaluaciones viejas no lo traen); revisit = cuándo conviene volver a mirarlo.
 */
export type AiFinding = { title: string; detail: string; level: "alta" | "media" | "baja"; expected?: boolean; revisit?: string };
export type AiQuestion = { id: string; question: string; suggested: string; why: string };
export type AiEvaluation = { score: number; summary: string; findings: AiFinding[]; questions: AiQuestion[] };
export type AiTask = { title: string; why: string; action: "product" | "texts" | "seo" | "google" | "outside"; target: string | null };
export type AiProfileData = {
  audience: string;
  zones: string[];
  differentiators: string[];
  competitors: string[];
  seasons: string[];
  tone: string;
  keywords: string[];
  confirmed: string[];
  discarded: string[];
  summary: string;
};
export type AiProfileRow = {
  status: "none" | "questions" | "ready";
  evaluation: AiEvaluation | null;
  answers: Record<string, string>;
  profile: AiProfileData | null;
  plan: AiTask[];
  evaluatedAt: string | null;
};
/** Diagnóstico de pago único (0047): fecha de compra, precio pagado y si ya se descontó de un pack. */
export type AiDiagnosis = { paidAt: string | null; price: number | null; credited: boolean };

export type ProductDraft = { titleOptions?: { title: string; why: string }[]; seoTitle?: string; seoDescription: string; description: string; faqs: { q: string; a: string }[]; keywords: string[] };
/** Opciones de título (los borradores viejos traían uno solo en seoTitle). */
export const titleOptionsOf = (d: ProductDraft) => (d.titleOptions?.length ? d.titleOptions : d.seoTitle ? [{ title: d.seoTitle, why: "" }] : []);
/** Consejo del asesor para el título y la descripción de una página, mirando sus resultados y cambios recientes. */
export type SeoTextAdvice = {
  verdict: "keep" | "wait" | "improve" | "revert";
  headline: string;
  reasoning: string;
  titleOptions: { title: string; why: string }[];
  description: string;
  descriptionWhy: string;
  revert: { title: string; description: string } | null;
};
export const VERDICT_SEO: Record<SeoTextAdvice["verdict"], { label: string; st: string }> = {
  keep: { label: "Déjalo así", st: "listo" },
  wait: { label: "Espera antes de cambiar", st: "transito" },
  improve: { label: "Conviene mejorarlo", st: "prio-media" },
  revert: { label: "Vuelve a lo anterior", st: "prio-alta" },
};
/** Qué mejorar: cómo resolver una oportunidad o un punto del puntaje, unido al diagnóstico y la etapa. */
export type FixAdvice = {
  verdict: "now" | "soon" | "normal" | "skip";
  headline: string;
  reasoning: string;
  steps: string[];
  drafts: { label: string; text: string }[];
  keywords: string[];
};
export const VERDICT_FIX: Record<FixAdvice["verdict"], { label: string; st: string }> = {
  now: { label: "Hazlo ahora", st: "prio-alta" },
  soon: { label: "Hazlo este mes", st: "prio-media" },
  normal: { label: "Normal para tu etapa", st: "transito" },
  skip: { label: "No vale la pena", st: "prio-baja" },
};
/** Palabras clave que recomienda el asesor (se agregan con un clic). */
export type KeywordIdea = { phrase: string; why: string; group: string; priority: 1 | 2 | 3; target: string | null; brand: boolean };
/** Textos: cambio propuesto para un campo de la sección (path = ruta del campo, ej. "hero.title"). */
export type TextSuggestion = { path: string; value: string; why: string };
/** Fotos: revisión de una foto con la vista de Claude. */
export type PhotoAdvice = {
  verdict: "good" | "improve" | "replace";
  headline: string;
  issues: { title: string; detail: string; level: "alta" | "media" | "baja" }[];
  googleOk: boolean;
  alt: string;
  /** Estilo de la foto (toma, luz, fondo, ambiente) y si encaja con la marca. Las revisiones viejas no lo traen. */
  style?: string;
  /** Prompt listo para pegar en ChatGPT, Gemini, Canva, etc. (vacío si la foto está bien). Las revisiones viejas no lo traen. */
  editPrompt?: string;
};
export const VERDICT_PHOTO: Record<PhotoAdvice["verdict"], { label: string; st: string }> = {
  good: { label: "Buena foto", st: "listo" },
  improve: { label: "Se puede mejorar", st: "prio-media" },
  replace: { label: "Conviene cambiarla", st: "prio-alta" },
};
/** Tiendas físicas: consejos para la ficha de Google Business de un local. */
export type LocalAdvice = {
  headline: string;
  checklist: { title: string; detail: string; level: "alta" | "media" | "baja"; done: boolean }[];
  description: string;
  categories: string[];
  posts: string[];
};
export type ReportDraft = { headline: string; up: string[]; down: string[]; why: string; todo: { title: string; why: string }[] };
export type AiItem = { id: number; kind: "product" | "report"; target: string | null; status: "new" | "applied" | "discarded"; createdAt: string; credits: number; content: ProductDraft | ReportDraft };

export const LEVEL_LABEL: Record<AiFinding["level"], string> = { alta: "Prioridad alta", media: "Prioridad media", baja: "Prioridad baja" };

// ─────────── Diagnóstico ───────────

/**
 * Diagnóstico pagado y todavía sin usar: la próxima evaluación no descuenta créditos.
 * Es de un solo uso: para actualizarlo se vuelve a comprar (la evaluación posterior al pago lo consume).
 */
export function diagnosisPending(p: { diagnosis: { paidAt: string | null }; evaluatedAt: string | null }): boolean {
  const paid = p.diagnosis.paidAt;
  return Boolean(paid) && (!p.evaluatedAt || Date.parse(p.evaluatedAt) < Date.parse(paid!));
}

/** Monto mínimo de un cobro con tarjeta (igual que src/lib/billing/math MIN_CHARGE). */
const MIN_CHARGE_SOLES = 3;
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Cuánto se descuenta del primer mes por un diagnóstico comprado hace poco (una sola vez). */
export function diagnosisCredit(cfg: AiConfig, d: { paidAt: string | null; price: number | null; credited: boolean }, today: string, price: number): number {
  if (!d.paidAt || d.credited || !d.price || cfg.diagnosis.creditDays <= 0) return 0;
  const days = (Date.parse(`${today}T12:00:00-05:00`) - Date.parse(d.paidAt)) / 86_400_000;
  if (days > cfg.diagnosis.creditDays) return 0;
  // El primer cobro nunca baja del mínimo que acepta Culqi.
  return r2(Math.max(0, Math.min(d.price, price - MIN_CHARGE_SOLES)));
}


/** Clase de la pill de prioridad (alta fucsia, media azul, baja verde azulado). */
export const PRIO_ST: Record<AiFinding["level"], string> = { alta: "prio-alta", media: "prio-media", baja: "prio-baja" };

// ─────────── Fase A: el negocio habla ───────────

/** Respuesta de «Pregúntale a tu negocio». */
export type AskAnswer = { answer: string; numbers: { label: string; value: string }[]; todo: string[]; followups: string[] };
/** «Explícame mis ventas»: qué subió, qué bajó y por qué. */
export type SalesInsight = { headline: string; up: string[]; down: string[]; why: string; todo: { title: string; why: string }[] };
/** «Qué empujar y qué reponer»: una decisión por producto. */
export type PushAdvice = { headline: string; items: { product: string; decision: "restock" | "push" | "raise" | "clear" | "keep"; why: string; action: string }[] };
export const PUSH_DECISION: Record<PushAdvice["items"][number]["decision"], { label: string; st: string }> = {
  restock: { label: "Reponer", st: "prio-alta" },
  push: { label: "Empujar", st: "prio-media" },
  raise: { label: "Subir precio", st: "prio-baja" },
  clear: { label: "Liquidar", st: "transito" },
  keep: { label: "Mantener", st: "listo" },
};
/** «Escribirle al cliente»: mensaje de WhatsApp (el celular lo pone el navegador). */
export type CustomerMessage = { message: string; why: string };
/** «Responder esta reseña». */
export type ReviewReply = { reply: string; tip: string };
/** «Plan para conseguir más reseñas». */
export type ReviewPlan = { headline: string; steps: string[]; message: string; who: { ref: string; why: string }[] };

/** «Tu semana con IA»: el informe de los lunes por Telegram. */
export type WeeklyReport = { headline: string; best: string[]; worst: string[]; google: string; reviews: string; todo: { title: string; why: string }[] };
/** «¿A quién le escribo esta semana?»: a quién y con qué mensaje (el celular lo agrega el servidor después de Claude). */
export type WhoToWrite = { headline: string; picks: { id: string; why: string; message: string }[] };
export type WritePick = { name: string; phone: string; why: string; message: string };

/** Convertir en producto: lo que el asesor lee del post (precios solo si el post los dice). */
export type PostRead = { name: string; line: string; variants: { label: string; price: number | null }[]; description: string; why: string };

/** Consejo rápido de cualquier menú (mismo formato para todos los botones chicos). */
export type AiTip = { headline: string; points: { title: string; detail: string }[]; drafts: { label: string; text: string }[] };

/** «¿Qué dice ChatGPT de mi tienda?»: preguntas de cliente, quién aparece y qué hacer. */
export type GeoCheck = {
  summary: string;
  questions: { question: string; appears: "si" | "no" | "parcial"; who: string[]; note: string }[];
  todo: { title: string; detail: string }[];
  sources: { title: string; url: string }[];
};

/** «Dónde conseguir menciones». */
export type MentionsPlan = {
  summary: string;
  places: { name: string; kind: string; url: string; how: string; effort: "baja" | "media" | "alta" }[];
  pitch: string;
  sources: { title: string; url: string }[];
};
