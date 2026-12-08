"use server";

import { headers } from "next/headers";
import { audit, shopinAccess } from "@/lib/shopin/access";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { dbConfigured } from "@/lib/db/env";
import { sendTeamEmail, teamEmailReady } from "@/lib/team/email";
import { SHOPIN_NAME, shopinMode } from "@/lib/shopin/mode";
import { GA_PROPERTY_RE, forgetGa } from "@/lib/shopin/ga";
import { randomBytes } from "node:crypto";
import { newBrandDocs, normalizeDomain, validateNewBrand, type NewBrandInput } from "@/lib/shopin/newBrand";
import { launchMarksKey } from "@/lib/shopin/launch";

/** Deja en el registro que alguien entró a Shopin (después del segundo factor). */
export async function recordLogin(): Promise<void> {
  const a = await shopinAccess();
  if (a.state === "ok") await audit(a.userId, "login", null, {});
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

/**
 * «¿Olvidaste tu contraseña?» de Shopin. Responde siempre lo mismo, exista o no la cuenta.
 * Solo manda el correo a quien está en platform_admins. Sin Resend en este proyecto
 * (`fallback`), el navegador se lo pide a Supabase directamente.
 */
export async function requestShopinReset(rawEmail: string): Promise<{ ok: true; fallback?: boolean } | { ok: false; message: string }> {
  if (!shopinMode()) return { ok: false, message: "No disponible." };
  const email = rawEmail.trim().toLowerCase();
  if (!EMAIL_RE.test(email)) return { ok: false, message: "Revisa el correo: debe verse como nombre@dominio.com" };
  if (!dbConfigured() || !serviceConfigured() || !teamEmailReady()) return { ok: true, fallback: true };
  const db = serviceClient();
  const link = await db.auth.admin.generateLink({ type: "recovery", email });
  const u = link.data.user;
  if (link.error || !u || !link.data.properties) return { ok: true };
  const { data: admin } = await db.from("platform_admins").select("user_id").eq("user_id", u.id).maybeSingle();
  if (!admin) return { ok: true };
  const base = await origin();
  const url = `${base}/shopin/clave?token_hash=${encodeURIComponent(link.data.properties.hashed_token)}&type=recovery`;
  await sendTeamEmail({
    to: email,
    brand: SHOPIN_NAME,
    shopin: false,
    subject: `Cambia tu contraseña de ${SHOPIN_NAME}`,
    lines: [`Pediste cambiar tu contraseña de ${SHOPIN_NAME}.`, "Si no fuiste tú, ignora este correo: tu contraseña actual sigue funcionando."],
    button: "Crear contraseña nueva",
    url,
    foot: "El enlace sirve una sola vez y vence pronto. Si pides otro, solo sirve el último. La contraseña es la misma del panel de tu tienda.",
  });
  await audit(u.id, "password.reset_requested", null, {});
  return { ok: true };
}

/**
 * Guarda (o borra, si va vacío) el ID de propiedad de Google Analytics 4 de una marca.
 * Solo dueños de Shopin. Queda en el historial de la marca.
 */
export async function setGaProperty(slug: string, raw: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  if (a.role !== "owner") return { ok: false, message: "Solo un dueño de Shopin puede cambiar esto." };
  const value = raw.replace(/\s+/g, "").replace(/^properties\//, "");
  if (value && !GA_PROPERTY_RE.test(value)) return { ok: false, message: "Es un número de 6 a 15 dígitos (no el G-…). Lo ves en GA › Administrar › Detalles de la propiedad." };
  const db = serviceClient();
  const { data: tenant } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!tenant) return { ok: false, message: "No existe esa marca." };
  const { error } = await db
    .from("tenant_accounts")
    .upsert({ tenant_id: tenant.id, ga_property_id: value || null, updated_at: new Date().toISOString(), updated_by: a.userId }, { onConflict: "tenant_id" });
  if (error) return { ok: false, message: error.message.includes("ga_property_id") ? "Falta correr la migración 0023 en Supabase." : error.message };
  if (value) forgetGa(value);
  await audit(a.userId, "tenant.ga_property", tenant.id, { ga_property_id: value || null });
  return { ok: true };
}

type Result = { ok: true } | { ok: false; message: string };

async function ownerOnly(): Promise<{ ok: true; userId: string } | { ok: false; message: string }> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  if (a.role !== "owner") return { ok: false, message: "Solo un dueño de Shopin puede cambiar esto." };
  return { ok: true, userId: a.userId };
}

const SPLITS = ["shared", "per_brand", "per_whatsapp", "per_email", "per_video_gb"] as const;
const missing = (m: string) => (/platform_(costs|settings)/.test(m) ? "Falta correr la migración 0024 en Supabase." : m);

/** Agrega un costo de la plataforma (Vercel, Supabase, WhatsApp por mensaje…). */
export async function addCost(input: { label: string; amount: string; currency: string; split: string }): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const label = input.label.trim().slice(0, 80);
  const amount = Number(input.amount.replace(",", "."));
  if (!label) return { ok: false, message: "Ponle un nombre (p. ej. «Vercel Pro»)." };
  if (!Number.isFinite(amount) || amount < 0) return { ok: false, message: "El monto debe ser un número (0 o más)." };
  const currency = input.currency === "USD" ? "USD" : "PEN";
  const split = (SPLITS as readonly string[]).includes(input.split) ? input.split : "shared";
  const { error } = await serviceClient().from("platform_costs").insert({ label, amount, currency, split });
  if (error) return { ok: false, message: missing(error.message) };
  await audit(o.userId, "cost.added", null, { label, amount, currency, split });
  return { ok: true };
}

export async function deleteCost(id: number): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const { data, error } = await serviceClient().from("platform_costs").delete().eq("id", id).select("label").maybeSingle();
  if (error) return { ok: false, message: missing(error.message) };
  await audit(o.userId, "cost.deleted", null, { id, label: data?.label ?? null });
  return { ok: true };
}

/** Tipo de cambio para pasar a soles los costos en dólares. */
export async function setUsdRate(raw: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const rate = Number(raw.replace(",", "."));
  if (!Number.isFinite(rate) || rate <= 0 || rate > 20) return { ok: false, message: "Escribe el tipo de cambio, p. ej. 3.75." };
  const { error } = await serviceClient().from("platform_settings").upsert({ key: "usd_pen", value: rate, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: missing(error.message) };
  await audit(o.userId, "cost.usd_rate", null, { rate });
  return { ok: true };
}

/* ── Alta de marcas ── */

const needs0025 = (m: string) => (/shopin_|base_domain|function .* does not exist/.test(m) ? "Falta correr la migración 0025 en Supabase." : m);

/**
 * Crea una marca nueva desde la plantilla: marca, documentos publicados, tú como dueño y su ficha.
 * Con dominio, también crea su cron de avisos (cada minuto, a demo.<dominio>) con un secreto nuevo.
 */
export async function createBrand(raw: NewBrandInput): Promise<{ ok: true; slug: string; cron: boolean; cronError?: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const input: NewBrandInput = {
    ...raw,
    slug: raw.slug.trim().toLowerCase(),
    name: raw.name.trim(),
    baseDomain: raw.baseDomain ? normalizeDomain(raw.baseDomain) : "",
    instagram: raw.instagram.trim().replace(/^@/, "").replace(/^https?:\/\/(www\.)?instagram\.com\//, "").replace(/\/.*$/, ""),
  };
  const invalid = validateNewBrand(input);
  if (invalid) return { ok: false, message: invalid };

  const db = serviceClient();
  const docs = newBrandDocs(input, new Date().toISOString().slice(0, 10));
  const { data: tenantId, error } = await db.rpc("shopin_create_brand", {
    p_slug: input.slug,
    p_name: input.name,
    p_base_domain: input.baseDomain,
    p_docs: docs,
    p_owner: o.userId,
  });
  if (error) return { ok: false, message: needs0025(error.message) };
  await audit(o.userId, "tenant.created", tenantId as string, { slug: input.slug, name: input.name, base_domain: input.baseDomain || null });

  if (!input.baseDomain) return { ok: true, slug: input.slug, cron: false };
  const cron = await scheduleCron(o.userId, tenantId as string, input.slug, `demo.${input.baseDomain}`, true);
  return cron.ok ? { ok: true, slug: input.slug, cron: true } : { ok: true, slug: input.slug, cron: false, cronError: cron.message };
}

async function scheduleCron(actor: string, tenantId: string, slug: string, host: string, newSecret: boolean): Promise<Result> {
  const secret = newSecret ? randomBytes(32).toString("hex") : null;
  const url = `https://${host}/api/alerts/dispatch`;
  const { error } = await serviceClient().rpc("shopin_set_alert_cron", { p_slug: slug, p_url: url, p_secret: secret });
  if (error) return { ok: false, message: needs0025(error.message) };
  await audit(actor, "cron.scheduled", tenantId, { url, new_secret: newSecret });
  return { ok: true };
}

/** Crea (o mueve) el cron de avisos de una marca. Con `newSecret`, genera un CRON_SECRET nuevo (hay que pegarlo en Vercel). */
export async function setAlertCron(slug: string, host: string, newSecret: boolean): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  if (!/^[a-z0-9.-]+$/.test(host)) return { ok: false, message: "Dominio inválido." };
  const { data: t } = await serviceClient().from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  return scheduleCron(o.userId, t.id, slug, host, newSecret);
}

/** Muestra el CRON_SECRET de la marca para pegarlo en Vercel. Queda en el historial. */
export async function revealCronSecret(slug: string): Promise<{ ok: true; secret: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const { data, error } = await db.rpc("shopin_cron_secret", { p_slug: slug });
  if (error) return { ok: false, message: needs0025(error.message) };
  if (!data) return { ok: false, message: "Esta marca todavía no tiene secreto del cron." };
  await audit(o.userId, "cron.secret_viewed", t.id, {});
  return { ok: true, secret: data as string };
}

/** Pone el dominio base (marca.com) de una marca en piloto: su tienda usa demo.<dominio> hasta pasar a producción. */
export async function setBaseDomain(slug: string, raw: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const base = normalizeDomain(raw);
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(base)) return { ok: false, message: "El dominio va sin https ni www, por ejemplo «marca.com»." };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const { data: acct } = await db.from("tenant_accounts").select("status").eq("tenant_id", t.id).maybeSingle();
  if (acct && acct.status !== "pilot") return { ok: false, message: "La marca ya está en producción: el dominio no se cambia desde aquí." };
  const { error } = await db
    .from("tenant_accounts")
    .upsert({ tenant_id: t.id, base_domain: base, updated_at: new Date().toISOString(), updated_by: o.userId }, { onConflict: "tenant_id" });
  if (error) return { ok: false, message: needs0025(error.message) };
  // La tienda en demo usa demo.<dominio> para sus enlaces (SEO, link de pago, correos).
  const { data: docs } = await db.from("site_docs").select("stage, body").eq("tenant_id", t.id).eq("kind", "tenant");
  for (const d of docs ?? []) {
    await db.from("site_docs").update({ body: { ...(d.body as object), domain: `demo.${base}` }, updated_at: new Date().toISOString() }).eq("tenant_id", t.id).eq("kind", "tenant").eq("stage", d.stage);
  }
  await audit(o.userId, "tenant.base_domain", t.id, { base_domain: base });
  return { ok: true };
}

/** Borra los pedidos de prueba de una marca en piloto y deja la numeración en 0. Pide escribir el identificador. */
export async function resetTestOrders(slug: string, confirm: string): Promise<{ ok: true; deleted: number } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  if (confirm.trim() !== slug) return { ok: false, message: `Escribe «${slug}» para confirmar.` };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  // Respaldo en el historial antes de borrar (son pocos: la función se niega con más de 50).
  const { data: backup } = await db.from("orders").select("*").eq("tenant_id", t.id);
  const { data, error } = await db.rpc("shopin_reset_test_orders", { p_slug: slug });
  if (error) return { ok: false, message: needs0025(error.message) };
  await audit(o.userId, "orders.test_deleted", t.id, { deleted: data, backup: backup ?? [] });
  return { ok: true, deleted: Number(data) || 0 };
}

/** Pasa la marca a producción: dominio www en sus documentos, estado «activa» y cron de avisos a www. Pide escribir el identificador. */
export async function goLive(slug: string, confirm: string): Promise<{ ok: true; host: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  if (confirm.trim() !== slug) return { ok: false, message: `Escribe «${slug}» para confirmar.` };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const { data, error } = await db.rpc("shopin_go_live", { p_slug: slug });
  if (error) return { ok: false, message: needs0025(error.message) };
  await audit(o.userId, "tenant.go_live", t.id, { host: data });
  return { ok: true, host: data as string };
}

const MANUAL_STEPS = new Set(["gsc-sitemap", "ga-gsc", "ads"]);

/** «Ya lo hice» / «Desmarcar» en los pasos de la lista de lanzamiento que Shopin no puede detectar solo. */
export async function markLaunchStep(slug: string, step: string, done: boolean): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  if (!MANUAL_STEPS.has(step)) return { ok: false, message: "Ese paso se detecta solo." };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const key = launchMarksKey(slug);
  const { data: row } = await db.from("platform_settings").select("value").eq("key", key).maybeSingle();
  const marks = { ...((row?.value ?? {}) as Record<string, string>) };
  if (done) marks[step] = new Date().toISOString();
  else delete marks[step];
  const { error } = await db.from("platform_settings").upsert({ key, value: marks, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: missing(error.message) };
  await audit(o.userId, done ? "launch.step_marked" : "launch.step_unmarked", t.id, { step });
  return { ok: true };
}

/**
 * Módulo de videos (adicional pagado) de una marca: prendido/apagado y cupo en MB.
 * Apagado: la tienda deja de mostrar videos (los archivos se conservan) y el equipo no puede subir más.
 */
export async function setVideoModule(slug: string, enabled: boolean, rawQuota: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const quota = Math.round(Number(rawQuota.replace(",", ".")));
  if (!Number.isFinite(quota) || quota < 0 || quota > 100000) return { ok: false, message: "El cupo va en MB, de 0 a 100000 (100 GB)." };
  const db = serviceClient();
  const { data: tenant } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!tenant) return { ok: false, message: "No existe esa marca." };
  const { error } = await db
    .from("tenant_accounts")
    .upsert({ tenant_id: tenant.id, video_enabled: enabled, video_quota_mb: quota, updated_at: new Date().toISOString(), updated_by: o.userId }, { onConflict: "tenant_id" });
  if (error) return { ok: false, message: /video_/.test(error.message) ? "Falta correr la migración 0028 en Supabase." : error.message };
  await audit(o.userId, "tenant.video_module", tenant.id, { enabled, quota_mb: quota });
  return { ok: true };
}

/* ── Planes (Free, Pro, Deluxe) ── */

const needs0030 = (m: string) => (/plan_next|plan_months|plan_notices|comped|plan_rules/.test(m) ? "Falta correr las migraciones 0029 y 0030 en Supabase." : m);

/** Precios, topes y reglas de los planes (valen para todas las marcas). */
export async function savePlans(rawPlans: Record<string, Record<string, string>>, rawRules: Record<string, string>): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const { PLAN_IDS, PLAN_LABEL } = await import("@/lib/plans");
  const plans: Record<string, Record<string, number | null>> = {};
  for (const id of PLAN_IDS) {
    const r = rawPlans[id] ?? {};
    const val = (k: string, allowNull: boolean): number | null | string => {
      const t = (r[k] ?? "").trim().replace(",", ".");
      if (!t) return allowNull ? null : `Falta ${k} en ${PLAN_LABEL[id]}.`;
      const v = Number(t);
      return Number.isFinite(v) && v >= 0 ? v : `${PLAN_LABEL[id]}: «${t}» no es un número válido.`;
    };
    const fields = { price: val("price", false), storageMb: val("storageMb", true), visits: val("visits", true), orders: val("orders", true), emails: val("emails", true), telegram: val("telegram", true), videoMb: val("videoMb", false), locales: val("locales", true), agendas: val("agendas", true), appointments: val("appointments", true) };
    const bad = Object.values(fields).find((v) => typeof v === "string");
    if (bad) return { ok: false, message: bad as string };
    plans[id] = fields as Record<string, number | null>;
  }
  const int = (k: string, min: number, max: number, label: string): number | string => {
    const v = Math.round(Number((rawRules[k] ?? "").replace(",", ".")));
    return Number.isFinite(v) && v >= min && v <= max ? v : `${label}: de ${min} a ${max}.`;
  };
  const rules = {
    overMonths: int("overMonths", 1, 12, "Meses seguidos"),
    noticeDays: int("noticeDays", 0, 90, "Días de aviso"),
    nearPct: int("nearPct", 50, 99, "Aviso «estás cerca»"),
    copyEmail: (rawRules.copyEmail ?? "").trim(),
  };
  const badRule = [rules.overMonths, rules.noticeDays, rules.nearPct].find((v) => typeof v === "string");
  if (badRule) return { ok: false, message: badRule as string };
  if (rules.copyEmail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(rules.copyEmail)) return { ok: false, message: "El correo de copia no es válido." };
  const now = new Date().toISOString();
  const { error } = await serviceClient().from("platform_settings").upsert([
    { key: "plans", value: plans, updated_at: now },
    { key: "plan_rules", value: rules, updated_at: now },
  ]);
  if (error) return { ok: false, message: missing(error.message) };
  await audit(o.userId, "plans.saved", null, { plans, rules });
  return { ok: true };
}

/** Corre ahora la revisión diaria de planes (la misma del cron). */
export async function runPlanReview(): Promise<{ ok: true; lines: { slug: string; actions: string[] }[] } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const { reviewPlans } = await import("@/lib/shopin/planReview");
  try {
    const lines = await reviewPlans();
    await audit(o.userId, "plans.review", null, { lines });
    return { ok: true, lines };
  } catch (e) {
    return { ok: false, message: needs0030(e instanceof Error ? e.message : "No se pudo revisar.") };
  }
}

/** Cambia el plan de una marca a mano (excepciones) y/o la deja gratis. Cancela cualquier cambio programado. */
export async function setBrandPlan(slug: string, plan: string, comped: boolean): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const { PLAN_IDS, plansFrom } = await import("@/lib/plans");
  const { applyPlan } = await import("@/lib/shopin/planReview");
  if (!(PLAN_IDS as string[]).includes(plan)) return { ok: false, message: "Plan no válido." };
  const db = serviceClient();
  const { data: tenant } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!tenant) return { ok: false, message: "No existe esa marca." };
  const { data: s } = await db.from("platform_settings").select("value").eq("key", "plans").maybeSingle();
  const { error } = await applyPlan(tenant.id, plan as "free", plansFrom(s?.value), comped, o.userId);
  if (error) return { ok: false, message: needs0030(error.message) };
  await audit(o.userId, "tenant.plan", tenant.id, { plan, comped });
  return { ok: true };
}

/** Cancela el cambio de plan programado de una marca (sigue en su plan actual). */
export async function cancelPlanChange(slug: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const db = serviceClient();
  const { data: tenant } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!tenant) return { ok: false, message: "No existe esa marca." };
  const { error } = await db.from("tenant_accounts").update({ plan_next: null, plan_next_at: null, updated_at: new Date().toISOString(), updated_by: o.userId }).eq("tenant_id", tenant.id);
  if (error) return { ok: false, message: needs0030(error.message) };
  await audit(o.userId, "tenant.plan_next_cancel", tenant.id, {});
  return { ok: true };
}

/** Shopin › Cobros: interruptor del cobro, días de gracia y reintentos. */
export async function saveBilling(raw: { enabled: boolean; graceDays: string; retryDays: string }): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const grace = Math.round(Number(raw.graceDays));
  if (!Number.isFinite(grace) || grace < 1 || grace > 30) return { ok: false, message: "Días de gracia: de 1 a 30." };
  const retry = raw.retryDays.split(/[\s,;]+/).filter(Boolean).map(Number);
  if (!retry.length || retry.some((n) => !Number.isInteger(n) || n < 1 || n >= grace)) return { ok: false, message: `Reintentos: días entre 1 y ${grace - 1}, separados por comas.` };
  const db = serviceClient();
  if (raw.enabled) {
    const { data } = await db.from("platform_secrets").select("key").eq("key", "culqi").maybeSingle();
    if (!data) return { ok: false, message: "Primero guarda las llaves de Culqi de la empresa." };
  }
  const value = { enabled: raw.enabled, graceDays: grace, retryDays: [...new Set(retry)].sort((a, b) => a - b) };
  const { error } = await db.from("platform_settings").upsert({ key: "billing", value, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: /platform_secrets|billing/.test(error.message) ? "Falta correr la migración 0032 en Supabase." : error.message };
  await audit(o.userId, "billing.saved", null, value);
  return { ok: true };
}

/** Llaves de la cuenta Culqi de la EMPRESA (cobra los planes). La secreta nunca vuelve al navegador. */
export async function saveCulqiKeys(publicKey: string, secretKey: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const pk = publicKey.trim();
  const sk = secretKey.trim();
  if (!/^pk_(test|live)_[A-Za-z0-9]+$/.test(pk)) return { ok: false, message: "La llave pública empieza con pk_test_ o pk_live_." };
  if (!/^sk_(test|live)_[A-Za-z0-9]+$/.test(sk)) return { ok: false, message: "La llave secreta empieza con sk_test_ o sk_live_." };
  if (pk.split("_")[1] !== sk.split("_")[1]) return { ok: false, message: "Las dos llaves deben ser del mismo modo (prueba o producción)." };
  // Se prueba la llave secreta contra Culqi antes de guardarla.
  const res = await fetch("https://api.culqi.com/v2/charges?limit=1", { headers: { Authorization: `Bearer ${sk}` }, cache: "no-store" }).catch(() => null);
  if (!res || res.status === 401) return { ok: false, message: "Culqi no aceptó la llave secreta." };
  const { error } = await serviceClient().from("platform_secrets").upsert({ key: "culqi", value: { publicKey: pk, secretKey: sk }, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: /platform_secrets/.test(error.message) ? "Falta correr la migración 0032 en Supabase." : error.message };
  await audit(o.userId, "billing.keys", null, { mode: pk.startsWith("pk_live_") ? "live" : "test" });
  return { ok: true };
}
