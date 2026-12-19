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
import { addDomain, createProject, getProject, linkShared, projectEnvValue, redeploy, vercelConfigured } from "@/lib/shopin/vercel";
import { brandEnv, brandVercelLink, pushBrandEnv, saveVercelLink } from "@/lib/shopin/vercelBrand";
import { DEMO_NO_LIVE, demoBrand, demoKey, parseDemoUrl, type DemoBrand } from "@/lib/shopin/demoBrand";
import { prepareSearchConsole, refreshStoreAt, setSeoField, setupAnalytics, submitSitemap, verifySearchConsole } from "@/lib/shopin/googleSetup";
import { setupMerchant } from "@/lib/shopin/merchant";
import { isPlaceId, reviewLinkFor, searchPlaces, type PlaceHit } from "@/lib/shopin/places";
import { bingAddSite, bingKey, bingSubmitAll, bingVerify } from "@/lib/seo/bing";
import type { PlanId } from "@/lib/plans";
import { cleanPresence, MODE_LABEL } from "@/lib/presence";
import { syncSpeed } from "@/lib/seo/speedSync";
import { refreshLinks, syncLinks } from "@/lib/seo/linksSync";
import { linksSettingsFrom } from "@/lib/seo/links";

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
  const url = `${base}/app/clave?token_hash=${encodeURIComponent(link.data.properties.hashed_token)}&type=recovery`;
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

async function scheduleCron(actor: string, tenantId: string, slug: string, host: string, newSecret: boolean): Promise<Result & { pushed?: boolean }> {
  const secret = newSecret ? randomBytes(32).toString("hex") : null;
  const url = `https://${host}/api/alerts/dispatch`;
  const { error } = await serviceClient().rpc("shopin_set_alert_cron", { p_slug: slug, p_url: url, p_secret: secret });
  if (error) return { ok: false, message: needs0025(error.message) };
  await audit(actor, "cron.scheduled", tenantId, { url, new_secret: newSecret });
  // Con el proyecto de Vercel vinculado, el secreto nuevo se pone solo (y se vuelve a desplegar).
  if (secret) {
    const p = await pushBrandEnv(slug, [{ key: "CRON_SECRET", value: secret, secret: true }]);
    if (!p.ok) return { ok: false, message: `Cron creado, pero ${p.message}` };
    return { ok: true, pushed: p.pushed };
  }
  return { ok: true };
}

/** Crea (o mueve) el cron de avisos de una marca. Con `newSecret`, genera un CRON_SECRET nuevo (hay que pegarlo en Vercel). */
export async function setAlertCron(slug: string, host: string, newSecret: boolean): Promise<Result & { pushed?: boolean }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  // Marca demo: el cron va a su dirección en subcarpeta, la que diga el cliente da igual.
  const demo = await demoBrand(slug);
  const target = demo ? `${demo.host}${demo.basePath}` : host;
  if (!demo && !/^[a-z0-9.-]+$/.test(host)) return { ok: false, message: "Dominio inválido." };
  const { data: t } = await serviceClient().from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  return scheduleCron(o.userId, t.id, slug, target, newSecret);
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
  if (await demoBrand(slug)) return { ok: false, message: DEMO_NO_LIVE };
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
export async function goLive(slug: string, confirm: string): Promise<{ ok: true; host: string; vercel: boolean; vercelError?: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  if (confirm.trim() !== slug) return { ok: false, message: `Escribe «${slug}» para confirmar.` };
  if (await demoBrand(slug)) return { ok: false, message: DEMO_NO_LIVE };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const { data, error } = await db.rpc("shopin_go_live", { p_slug: slug });
  if (error) return { ok: false, message: needs0025(error.message) };
  await audit(o.userId, "tenant.go_live", t.id, { host: data });
  // Con el proyecto de Vercel vinculado: STORE_LIVE=1, SITE_URL con www y redeploy, sin entrar a Vercel.
  const p = await pushBrandEnv(slug, brandEnv(slug, data as string, { live: true }));
  if (p.ok && p.pushed) await audit(o.userId, "vercel.go_live", t.id, { host: data });
  return { ok: true, host: data as string, vercel: p.ok ? p.pushed : false, vercelError: p.ok ? undefined : p.message };
}

const MANUAL_STEPS = new Set(["gsc-sitemap", "ga-gsc", "ads", "meta-app"]);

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
export async function setVideoModule(slug: string, enabled: boolean, rawQuota: string, rawServeGb?: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const quota = Math.round(Number(rawQuota.replace(",", ".")));
  if (!Number.isFinite(quota) || quota < 0 || quota > 100000) return { ok: false, message: "El cupo va en MB, de 0 a 100000 (100 GB)." };
  // Tope de video servido al mes, en GB (0 = sin tope). Sin el campo (antes de la migración 0053) no se toca.
  const serveGb = rawServeGb == null ? null : Number(rawServeGb.replace(",", "."));
  if (serveGb != null && (!Number.isFinite(serveGb) || serveGb < 0 || serveGb > 10000)) return { ok: false, message: "El tope de video servido va en GB, de 0 a 10000 (0 = sin tope)." };
  const db = serviceClient();
  const { data: tenant } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!tenant) return { ok: false, message: "No existe esa marca." };
  const { error } = await db
    .from("tenant_accounts")
    .upsert({ tenant_id: tenant.id, video_enabled: enabled, video_quota_mb: quota, ...(serveGb != null ? { video_serve_mb: Math.round(serveGb * 1024) } : {}), updated_at: new Date().toISOString(), updated_by: o.userId }, { onConflict: "tenant_id" });
  if (error) return { ok: false, message: /video_serve/.test(error.message) ? "Falta correr la migración 0053 en Supabase." : /video_/.test(error.message) ? "Falta correr la migración 0028 en Supabase." : error.message };
  await audit(o.userId, "tenant.video_module", tenant.id, { enabled, quota_mb: quota, ...(serveGb != null ? { serve_gb: serveGb } : {}) });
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

/**
 * Shopin › Cobros: monedas que cobra el hub para Qoti y otros productos. Soles siempre; dólares solo cuando Culqi
 * los habilitó en la cuenta de la empresa (si no, Culqi rechazaría el cobro). Shopin sigue cobrando en soles.
 */
export async function saveHubCurrencies(usd: boolean): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const value = { currencies: usd ? ["PEN", "USD"] : ["PEN"] };
  const { error } = await serviceClient().from("platform_settings").upsert({ key: "billing_hub", value, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  await audit(o.userId, "billing_hub.currencies", null, value);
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

/* ── Vercel: el proyecto de cada marca ── */

type BrandCtx = { id: string; slug: string; name: string; base: string | null; live: boolean; host: string | null; www: string | null; demo: DemoBrand | null };

/** Marca, dominio base y el host que usa hoy (demo.<dominio> en piloto, www.<dominio> en producción). */
async function brandCtx(slug: string): Promise<BrandCtx | null> {
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id, slug, name, domains").eq("slug", slug).maybeSingle();
  if (!t) return null;
  const [{ data: acct }, { data: doc }] = await Promise.all([
    db.from("tenant_accounts").select("status, base_domain").eq("tenant_id", t.id).maybeSingle(),
    db.from("site_docs").select("domain:body->>domain").eq("tenant_id", t.id).eq("kind", "tenant").eq("stage", "published").maybeSingle(),
  ]);
  // Marcas creadas antes de Shopin (Squish, Bloom) no tienen base_domain: sale del dominio que usa la tienda, como en la lista de lanzamiento.
  const fallback = [(doc as { domain?: string | null } | null)?.domain, ...((t.domains as string[] | null) ?? [])]
    .map((d) => (d ?? "").trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^(www|demo)\./, ""))
    .find((d) => /^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(d));
  const demo = await demoBrand(slug);
  // La marca demo no tiene dominio propio ni pase a producción: vive en la subcarpeta de su dirección demo.
  if (demo) return { id: t.id, slug: t.slug, name: t.name, base: null, live: false, www: null, host: null, demo };
  const base = (acct?.base_domain as string | null) ?? fallback ?? null;
  const live = acct?.status === "active";
  const www = base ? `www.${base}` : null;
  return { id: t.id, slug: t.slug, name: t.name, base, live, www, host: base ? (live ? www : `demo.${base}`) : null, demo: null };
}

async function cronSecretOf(slug: string): Promise<string | null> {
  const { data } = await serviceClient().rpc("shopin_cron_secret", { p_slug: slug });
  return (data as string | null) ?? null;
}

const needsVercel = (): Result | null => (vercelConfigured() ? null : { ok: false, message: "Falta VERCEL_TOKEN (y VERCEL_TEAM_ID) en el proyecto de Shopin en Vercel." });

/** Dominios de la marca en su proyecto: demo y www (en piloto) y el dominio pelado redirigiendo a www. */
async function addBrandDomains(projectId: string, c: BrandCtx): Promise<string[]> {
  if (c.demo) return [];
  if (!c.base) return ["Falta el dominio de la marca: agrega los dominios después."];
  const warnings: string[] = [];
  const list: [string, string | undefined][] = [
    ...(c.live ? [] : ([[`demo.${c.base}`, undefined]] as [string, undefined][])),
    [c.www!, undefined],
    [c.base, c.www!],
  ];
  for (const [name, redirect] of list) {
    const r = await addDomain(projectId, name, redirect);
    if (!r.ok) warnings.push(`${name}: ${r.error}`);
  }
  return warnings;
}

/**
 * Crea el proyecto de Vercel de la marca: conectado al repo, con TENANT y sus variables propias,
 * las variables compartidas del team enlazadas, sus dominios y el primer despliegue.
 */
export async function vercelCreateProject(slug: string): Promise<{ ok: true; warnings: string[] } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const nv = needsVercel();
  if (nv) return nv as { ok: false; message: string };
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  if (await brandVercelLink(slug)) return { ok: false, message: "Esta marca ya tiene un proyecto de Vercel vinculado." };

  const env = brandEnv(slug, c.host, { cronSecret: await cronSecretOf(slug), live: c.live, demo: c.demo });
  const p = await createProject(slug, env);
  if (!p.ok) return { ok: false, message: p.error };
  await saveVercelLink(slug, { projectId: p.data.id, name: p.data.name, at: new Date().toISOString() });
  await audit(o.userId, "vercel.project_created", c.id, { project: p.data.name, project_id: p.data.id });

  const warnings: string[] = [];
  const sh = await linkShared(p.data.id);
  if (!sh.ok) warnings.push(`Variables compartidas: ${sh.error}`);
  else if (sh.data.missing.length) warnings.push(`Faltan en el team estas variables compartidas: ${sh.data.missing.join(", ")}. Créalas y toca «Enlazar compartidas».`);
  warnings.push(...(await addBrandDomains(p.data.id, c)));
  const d = await redeploy(p.data.id);
  if (!d.ok) warnings.push(`Primer despliegue: ${d.error}`);
  return { ok: true, warnings };
}

/** Vincula un proyecto que ya existe (las marcas creadas antes de este botón). Revisa que su TENANT sea esta marca. */
export async function vercelLinkProject(slug: string, rawName: string): Promise<{ ok: true; warnings: string[] } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const nv = needsVercel();
  if (nv) return nv as { ok: false; message: string };
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  const name = rawName.trim();
  if (!name) return { ok: false, message: "Escribe el nombre del proyecto tal como sale en Vercel." };
  const p = await getProject(name);
  if (!p.ok) return { ok: false, message: p.code === 404 ? `No hay un proyecto «${name}» en el team.` : p.error };
  const tenant = await projectEnvValue(p.data.id, "TENANT");
  // Squish es la marca por defecto del código: su proyecto puede no tener TENANT.
  if (tenant !== null && tenant !== slug) return { ok: false, message: `Ese proyecto tiene TENANT=${tenant}, no ${slug}.` };
  await saveVercelLink(slug, { projectId: p.data.id, name: p.data.name, at: new Date().toISOString() });
  await audit(o.userId, "vercel.project_linked", c.id, { project: p.data.name, project_id: p.data.id });
  const warnings: string[] = [];
  if (tenant === null) warnings.push("No se pudo leer TENANT del proyecto (¿es sensible o no existe?): revisa que sea el proyecto correcto.");
  const sh = await linkShared(p.data.id);
  if (!sh.ok) warnings.push(`Variables compartidas: ${sh.error}`);
  return { ok: true, warnings };
}

/** Quita el vínculo (no borra nada en Vercel). */
export async function vercelUnlinkProject(slug: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  await saveVercelLink(slug, null);
  await audit(o.userId, "vercel.project_unlinked", c.id, {});
  return { ok: true };
}

/** Botones sueltos del proyecto vinculado: enlazar compartidas, agregar dominios, poner variables propias o redeploy. */
export async function vercelAction(slug: string, kind: "shared" | "domains" | "env" | "redeploy"): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const nv = needsVercel();
  if (nv) return nv as { ok: false; message: string };
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  const link = await brandVercelLink(slug);
  if (!link) return { ok: false, message: "Primero crea o vincula el proyecto de Vercel." };
  if (kind === "shared") {
    const r = await linkShared(link.projectId);
    if (!r.ok) return { ok: false, message: r.error };
    await audit(o.userId, "vercel.shared_linked", c.id, { linked: r.data.linked });
    const miss = r.data.missing.length ? ` Faltan en el team: ${r.data.missing.join(", ")}.` : "";
    return { ok: true, text: `${r.data.linked.length ? `Enlazadas: ${r.data.linked.join(", ")}.` : "Ya estaban todas enlazadas."}${miss} Haz Redeploy para que tomen efecto.` };
  }
  if (kind === "domains") {
    if (c.demo) return { ok: false, message: DEMO_NO_LIVE };
    const w = await addBrandDomains(link.projectId, c);
    await audit(o.userId, "vercel.domains_added", c.id, { warnings: w });
    return w.length ? { ok: false, message: w.join(" · ") } : { ok: true, text: "Dominios agregados. Falta que el DNS apunte a Vercel (abajo están los valores)." };
  }
  if (kind === "env") {
    const p = await pushBrandEnv(slug, brandEnv(slug, c.host, { cronSecret: await cronSecretOf(slug), live: c.live, demo: c.demo }));
    if (!p.ok) return { ok: false, message: p.message };
    await audit(o.userId, "vercel.env_synced", c.id, { host: c.host, live: c.live });
    return { ok: true, text: "Variables puestas y redeploy en curso (tarda 2 a 4 minutos)." };
  }
  const d = await redeploy(link.projectId);
  if (!d.ok) return { ok: false, message: d.error };
  await audit(o.userId, "vercel.redeploy", c.id, {});
  return { ok: true, text: "Redeploy en curso (tarda 2 a 4 minutos)." };
}

/** Token del bot de Telegram de la marca: se revisa con Telegram y se pone en su proyecto de Vercel. */
export async function setBrandTelegramToken(slug: string, raw: string): Promise<{ ok: true; bot: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const nv = needsVercel();
  if (nv) return nv as { ok: false; message: string };
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  const value = raw.trim();
  if (!/^\d{5,15}:[A-Za-z0-9_-]{30,}$/.test(value)) return { ok: false, message: "El token se ve como 123456789:AAE… (lo da @BotFather)." };
  let bot = "";
  try {
    const res = await fetch(`https://api.telegram.org/bot${value}/getMe`, { signal: AbortSignal.timeout(8000), cache: "no-store" });
    const j = (await res.json()) as { ok?: boolean; result?: { username?: string } };
    if (!j.ok || !j.result?.username) return { ok: false, message: "Telegram no reconoce ese token." };
    bot = j.result.username;
  } catch {
    return { ok: false, message: "No se pudo consultar a Telegram. Prueba otra vez." };
  }
  if (!(await brandVercelLink(slug))) return { ok: false, message: "Primero crea o vincula el proyecto de Vercel." };
  const p = await pushBrandEnv(slug, [{ key: "TELEGRAM_BOT_TOKEN", value, secret: true }]);
  if (!p.ok) return { ok: false, message: p.message };
  await audit(o.userId, "vercel.telegram_token", c.id, { bot });
  return { ok: true, bot };
}

/* ── Google: Analytics y Search Console automáticos ── */

/** Crea (o completa) la propiedad de Analytics de la marca y deja el G-, el secreto y los eventos clave puestos. */
export async function googleAnalyticsSetup(slug: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  if (!c.www) return { ok: false, message: "Primero pon el dominio de la marca." };
  const r = await setupAnalytics(c, c.www);
  if (!r.ok) return { ok: false, message: r.message };
  forgetGa(r.propertyId);
  await audit(o.userId, "google.analytics_setup", c.id, { property: r.propertyId, measurement_id: r.measurementId, created: r.created, warnings: r.warnings });
  const refreshed = c.host ? await refreshStoreAt(c.host, await cronSecretOf(slug)) : false;
  const parts = [`Listo: ${r.measurementId} (propiedad ${r.propertyId}).`];
  if (r.created.length) parts.push(`Creado: ${r.created.join(", ")}.`);
  if (r.warnings.length) parts.push(`Ojo: ${r.warnings.join(" · ")}`);
  if (!refreshed) parts.push("La tienda lo toma en la próxima hora, o al instante con Redeploy.");
  return { ok: true, text: parts.join(" ") };
}

/**
 * Search Console: pone la etiqueta de verificación en la tienda, la refresca y verifica https://www.<dominio>/.
 * Quien toca el botón queda como propietario. Si www todavía no responde, la etiqueta queda puesta y se reintenta después.
 */
export async function searchConsoleSetup(slug: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const a = await shopinAccess();
  const email = a.state === "ok" ? a.email : "";
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  if (!c.www) return { ok: false, message: "Primero pon el dominio de la marca." };
  const prep = await prepareSearchConsole(c.id, c.www);
  if (!prep.ok) return { ok: false, message: prep.message };
  const secret = await cronSecretOf(slug);
  // La etiqueta sale en todas las páginas (también en «en construcción»): se refresca la tienda en www y en demo.
  const refreshed = (await refreshStoreAt(c.www, secret)) || (c.base ? await refreshStoreAt(`demo.${c.base}`, secret) : false);
  if (!refreshed) {
    const link = await brandVercelLink(slug);
    if (link) await redeploy(link.projectId);
    await audit(o.userId, "google.search_console_tag", c.id, { host: c.www });
    return { ok: true, text: "Etiqueta puesta. La tienda se está volviendo a desplegar: en 3 a 5 minutos toca otra vez este botón para verificar." };
  }
  const v = await verifySearchConsole(c.www, [email]);
  await audit(o.userId, v.ok ? "google.search_console_verified" : "google.search_console_tag", c.id, { host: c.www, error: v.ok ? null : v.message });
  if (!v.ok) return { ok: false, message: v.message };
  return { ok: true, text: `Search Console verificado para https://${c.www}/${email ? ` y ${email} quedó como propietario` : ""}.` };
}

/** Envía el sitemap a Search Console y marca el paso como hecho. Solo con la tienda en producción. */
export async function searchConsoleSitemap(slug: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  if (!c.live || !c.www) return { ok: false, message: "Primero pasa la marca a producción: el sitemap se envía cuando www ya es la tienda." };
  const r = await submitSitemap(c.www);
  if (!r.ok) return { ok: false, message: r.message };
  const db = serviceClient();
  const key = launchMarksKey(slug);
  const { data: row } = await db.from("platform_settings").select("value").eq("key", key).maybeSingle();
  await db.from("platform_settings").upsert({ key, value: { ...((row?.value ?? {}) as object), "gsc-sitemap": new Date().toISOString() }, updated_at: new Date().toISOString() });
  await audit(o.userId, "google.sitemap_submitted", c.id, { host: c.www });
  return { ok: true, text: "Sitemap enviado." };
}

/** ¿La portada de la tienda ya trae <meta name="msvalidate.01" content="<code>">? */
async function showsBingTag(host: string, code: string): Promise<boolean> {
  try {
    const res = await fetch(`https://${host}/`, { cache: "no-store", signal: AbortSignal.timeout(10_000) });
    if (!res.ok) return false;
    const html = await res.text();
    return new RegExp(`name="msvalidate\\.01"[^>]*content="${code}"`, "i").test(html);
  } catch {
    return false;
  }
}

/** Guarda marcas de la lista de lanzamiento (fecha ISO por paso). */
async function markLaunch(slug: string, patch: Record<string, string>) {
  const db = serviceClient();
  const key = launchMarksKey(slug);
  const { data: row } = await db.from("platform_settings").select("value").eq("key", key).maybeSingle();
  await db.from("platform_settings").upsert({ key, value: { ...((row?.value ?? {}) as object), ...patch }, updated_at: new Date().toISOString() });
}

/**
 * Bing en un botón, como Google: agrega https://www.<dominio>/ en Bing Webmaster, pone la etiqueta msvalidate.01
 * en la tienda y la verifica; con la marca en producción envía el sitemap, todas las páginas y avisa por IndexNow.
 * Se puede repetir: lo hecho no se rehace.
 */
export async function bingSetup(slug: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  if (!c.www) return { ok: false, message: "Primero pon el dominio de la marca." };
  const apiKey = await bingKey();
  if (!apiKey) return { ok: false, message: "Falta la llave de Bing en Shopin › Planes › Enlaces." };
  const add = await bingAddSite(apiKey, c.www);
  if (!add.ok) return { ok: false, message: add.message };
  let verified = add.site.verified;
  const parts: string[] = [];
  if (!verified) {
    if (!add.site.code) return { ok: false, message: "Bing no devolvió el código de verificación del sitio." };
    await setSeoField(c.id, { bingVerification: add.site.code });
    // Si la tienda ya muestra la etiqueta (p. ej. tras un toque anterior), se verifica directo, sin refrescar ni desplegar.
    const shown = await showsBingTag(c.www, add.site.code);
    const secret = shown ? null : await cronSecretOf(slug);
    const refreshed = shown || (await refreshStoreAt(c.www, secret)) || (c.base ? await refreshStoreAt(`demo.${c.base}`, secret) : false);
    if (!refreshed) {
      const link = await brandVercelLink(slug);
      if (link) await redeploy(link.projectId);
      await audit(o.userId, "bing.site_tag", c.id, { host: c.www });
      return { ok: true, text: "Sitio agregado en Bing y etiqueta puesta. La tienda se está volviendo a desplegar: en 3 a 5 minutos toca otra vez este botón para verificar." };
    }
    verified = await bingVerify(apiKey, c.www);
    if (!verified) {
      await audit(o.userId, "bing.site_tag", c.id, { host: c.www });
      return { ok: false, message: `Bing todavía no ve la etiqueta en https://${c.www}/. Revisa que el dominio ya apunte a Vercel y vuelve a intentar en unos minutos.` };
    }
    parts.push("Bing verificado.");
  } else parts.push("Ya estaba verificado en Bing.");
  const now = new Date().toISOString();
  await markLaunch(slug, { bing: now });
  if (!c.live) {
    await audit(o.userId, "bing.verified", c.id, { host: c.www });
    parts.push("El sitemap y las páginas se envían cuando la marca pase a producción (vuelve a tocar este botón).");
    return { ok: true, text: parts.join(" ") };
  }
  const r = await bingSubmitAll(apiKey, c.www);
  if (r.done.length) {
    await markLaunch(slug, { "bing-sitemap": now });
    parts.push(`Listo: ${r.done.join(", ")}.`);
  }
  if (r.warnings.length) parts.push(`Ojo: ${r.warnings.join(" · ")}`);
  await audit(o.userId, "bing.submitted", c.id, { host: c.www, done: r.done, warnings: r.warnings });
  return { ok: true, text: parts.join(" ") };
}

/** Crea (o completa) la subcuenta de Merchant Center de la marca en la cuenta avanzada de Shopin. */
export async function merchantSetup(slug: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const a = await shopinAccess();
  const email = a.state === "ok" ? a.email : "";
  const c = await brandCtx(slug);
  if (!c) return { ok: false, message: "No existe esa marca." };
  if (!c.www) return { ok: false, message: "Primero pon el dominio de la marca." };
  const r = await setupMerchant({ id: c.id, slug: c.slug, name: c.name, www: c.www, live: c.live }, email);
  if (!r.ok) return { ok: false, message: r.message };
  const db = serviceClient();
  const key = launchMarksKey(slug);
  const { data: row } = await db.from("platform_settings").select("value").eq("key", key).maybeSingle();
  await db.from("platform_settings").upsert({ key, value: { ...((row?.value ?? {}) as object), merchant: new Date().toISOString() }, updated_at: new Date().toISOString() });
  await audit(o.userId, "google.merchant_setup", c.id, { account: r.accountId, created: r.created, warnings: r.warnings });
  const parts = [`Listo: subcuenta ${r.accountId}.`];
  if (r.created.length) parts.push(`Creado: ${r.created.join(", ")}.`);
  if (r.warnings.length) parts.push(`Ojo: ${r.warnings.join(" · ")}`);
  return { ok: true, text: parts.join(" ") };
}

/** Inteligencia SEO: sincroniza ya los datos de Search Console de una marca (sin esperar el cron de la mañana). */
export async function seoSyncNow(slug: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  if (!serviceConfigured()) return { ok: false, message: "Falta SUPABASE_SECRET_KEY en el proyecto de Shopin." };
  const { syncSeo } = await import("@/lib/seo/gscSync");
  const start = Date.now();
  const [line] = await syncSeo({ slug, budgetMs: 40_000 });
  if (!line) return { ok: false, message: "No existe esa marca." };
  const { syncDeluxe } = await import("@/lib/seo/deluxeSync");
  const [d] = await syncDeluxe({ slug, deadline: start + 55_000 }).catch(() => []);
  const extra = d ? ` · ${d.inspected} páginas revisadas en Google${d.inspectError ? ` (${d.inspectError})` : ""} · GA4: ${d.ga}` : "";
  if (line.status === "ok") return { ok: true, text: `Listo: ${line.line}${extra}` };
  return { ok: false, message: line.line };
}

/** Inteligencia SEO: «Ver como Free» y prueba de Pro de una marca (Ficha › Search Console). Solo Dueño o Soporte. */
export async function seoAccessSet(slug: string, change: { previewFree?: boolean; preview?: PlanId | null; trialDays?: number | null }): Promise<Result> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  if (a.role === "accountant") return { ok: false, message: "Tu perfil no puede cambiar esto." };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const patch: Record<string, unknown> = {};
  if (typeof change.previewFree === "boolean") patch.seo_preview_free = change.previewFree;
  if (change.preview !== undefined) {
    if (change.preview !== null && !["free", "pro", "deluxe"].includes(change.preview)) return { ok: false, message: "Plan no válido." };
    patch.seo_preview = change.preview;
    patch.seo_preview_free = false;
  }
  if (change.trialDays !== undefined) {
    const { todayLima } = await import("@/lib/news");
    if (change.trialDays == null) patch.seo_trial_until = null;
    else {
      const d = new Date(`${todayLima()}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + Math.max(1, Math.min(90, Math.round(change.trialDays))));
      patch.seo_trial_until = d.toISOString().slice(0, 10);
    }
  }
  const { data, error } = await db.from("tenant_accounts").update(patch).eq("tenant_id", t.id).select("tenant_id");
  if (error) return { ok: false, message: /seo_/.test(error.message) ? (/seo_preview\b/.test(error.message) ? "Falta correr la migración 0039_seo_deluxe.sql." : "Falta correr la migración 0043_seo_intel.sql.") : error.message };
  if (!data?.length) return { ok: false, message: "La marca no tiene cuenta en Shopin (tenant_accounts)." };
  await audit(a.userId, "seo.access", t.id as string, patch);
  return { ok: true };
}

/** Shopin › Planes › Inteligencia SEO: qué ve cada plan y umbrales de las reglas. */
export async function saveSeoRules(raw: unknown): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const { seoRulesFrom } = await import("@/lib/seo/access");
  const rules = seoRulesFrom(raw);
  if (rules.page2From > rules.page2To) return { ok: false, message: "En «Página 2», el «desde» no puede ser mayor que el «hasta»." };
  const { error } = await serviceClient().from("platform_settings").upsert({ key: "seo_rules", value: rules, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: missing(error.message) };
  await audit(o.userId, "seo.rules", null, { rules });
  return { ok: true };
}

/**
 * Presencia comercial de la marca (online, física, showroom, a domicilio, online y física) y sus zonas.
 * Se guarda en el doc «tenant» (borrador y publicado) y la tienda se refresca: cambia sus datos estructurados.
 */
export async function setPresence(slug: string, raw: unknown): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const presence = cleanPresence(raw);
  if (!presence) return { ok: false, message: "Revisa el tipo de negocio, el país (2 letras, como PE) y la cobertura." };
  if (presence.coverage !== "country" && !presence.city) return { ok: false, message: "Escribe la ciudad objetivo (o elige «Todo el país»)." };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const { data: docs, error } = await db.from("site_docs").select("stage, body").eq("tenant_id", t.id).eq("kind", "tenant");
  if (error) return { ok: false, message: error.message };
  if (!docs?.length) return { ok: false, message: "La marca no tiene sus datos en la base todavía." };
  for (const d of docs) {
    const { error: e } = await db
      .from("site_docs")
      .update({ body: { ...(d.body as object), presence }, updated_at: new Date().toISOString() })
      .eq("tenant_id", t.id)
      .eq("kind", "tenant")
      .eq("stage", d.stage);
    if (e) return { ok: false, message: e.message };
  }
  await audit(o.userId, "tenant.presence", t.id, presence);
  const c = await brandCtx(slug);
  const refreshed = c?.host ? await refreshStoreAt(c.host, await cronSecretOf(slug)) : false;
  return { ok: true, text: `Guardado: ${MODE_LABEL[presence.mode]}.${refreshed ? " La tienda ya lo usa." : " La tienda lo toma en la próxima hora."}` };
}

/** Mide ya la velocidad en celular de una marca (PageSpeed Insights), sin esperar al lunes. */
export async function speedNow(slug: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  const [l] = await syncSpeed({ slug, force: true });
  if (!l) return { ok: false, message: "No existe esa marca." };
  if (l.skipped) return { ok: false, message: `No se midió: ${l.skipped}.` };
  if (!l.measured) return { ok: false, message: l.error ?? "PageSpeed no devolvió datos." };
  return { ok: true, text: `Listo: ${l.measured} ${l.measured === 1 ? "página medida" : "páginas medidas"}.${l.error ? ` Alguna falló: ${l.error}` : ""}` };
}

/* ── Autoridad: enlaces (Bing y DataForSEO) ── */

/** Precios, incluidas, exceso y tope de DataForSEO (platform_settings 'links'). */
export async function saveLinksSettings(raw: Record<string, string>): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const value = linksSettingsFrom(raw);
  const { error } = await serviceClient().from("platform_settings").upsert({ key: "links", value, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  await audit(o.userId, "links.settings", null, value);
  return { ok: true };
}

/** Llaves: Bing Webmaster (apiKey) y DataForSEO (login y password). Vacío = no cambia. Solo el servidor las lee. */
export async function saveLinksSecrets(raw: { bingKey?: string; dfsLogin?: string; dfsPassword?: string }): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const db = serviceClient();
  const now = new Date().toISOString();
  const bingKey = (raw.bingKey ?? "").trim();
  const login = (raw.dfsLogin ?? "").trim();
  const password = (raw.dfsPassword ?? "").trim();
  if (bingKey) {
    const { error } = await db.from("platform_secrets").upsert({ key: "bing", value: { apiKey: bingKey }, updated_at: now });
    if (error) return { ok: false, message: error.message };
  }
  if (login || password) {
    if (!login || !password) return { ok: false, message: "DataForSEO necesita el login (correo) y el password de la API juntos." };
    const { error } = await db.from("platform_secrets").upsert({ key: "dataforseo", value: { login, password }, updated_at: now });
    if (error) return { ok: false, message: error.message };
  }
  await audit(o.userId, "links.secrets", null, { bing: Boolean(bingKey), dataforseo: Boolean(login) });
  return { ok: true };
}

/** Activa o apaga DataForSEO para una marca (solo lo usa si su plan lo incluye). */
export async function setLinksEnabled(slug: string, enabled: boolean): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const { error } = await db.from("tenant_accounts").upsert({ tenant_id: t.id, links_enabled: enabled, updated_at: new Date().toISOString(), updated_by: o.userId }, { onConflict: "tenant_id" });
  if (error) return { ok: false, message: /links_enabled/.test(error.message) ? "Falta correr la migración 0041_seo_links.sql." : error.message };
  await audit(o.userId, "links.enabled", t.id, { enabled });
  return { ok: true };
}

/** Mide ya los enlaces de una marca: Bing (gratis) y DataForSEO (sin tarifa para la marca, con el tope del mes). */
export async function linksNow(slug: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const parts: string[] = [];
  const [bing] = await syncLinks({ slug, bingOnly: true });
  if (bing?.bing) parts.push(`Bing: ${bing.bing}`);
  const { data: dfs } = await db.from("platform_secrets").select("key").eq("key", "dataforseo").maybeSingle();
  if (dfs) {
    const r = await refreshLinks(t.id, a.userId, null, { shopin: true });
    parts.push(r.ok ? "DataForSEO: medido" : `DataForSEO: ${r.message}`);
  } else parts.push("DataForSEO: sin llaves (no se midió)");
  return { ok: true, text: parts.join(" · ") };
}

/** Shopin › Planes › Clientes y recompras: desde qué plan se abre cada función. */
export async function saveCrmRules(raw: unknown): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const { crmRulesFrom } = await import("@/lib/crm");
  const rules = crmRulesFrom(raw);
  const { error } = await serviceClient().from("platform_settings").upsert({ key: "crm_rules", value: rules, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: missing(error.message) };
  await audit(o.userId, "crm.rules", null, { rules });
  return { ok: true };
}

/** Shopin › Ficha › Clientes y recompras: días gratis de todas las funciones (null = quitar). */
export async function crmTrialSet(slug: string, days: number | null): Promise<Result> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  if (a.role !== "owner") return { ok: false, message: "Solo un dueño de Shopin puede cambiar esto." };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  let until: string | null = null;
  if (days != null) {
    if (!Number.isInteger(days) || days < 1 || days > 365) return { ok: false, message: "Entre 1 y 365 días." };
    const { todayLima } = await import("@/lib/news");
    const d = new Date(`${todayLima()}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    until = d.toISOString().slice(0, 10);
  }
  const { data, error } = await db.from("tenant_accounts").update({ crm_trial_until: until }).eq("tenant_id", t.id).select("tenant_id");
  if (error) return { ok: false, message: /crm_trial_until/.test(error.message) ? "Falta correr la migración 0045_customers.sql." : error.message };
  if (!data?.length) return { ok: false, message: "La marca no tiene cuenta en Shopin (tenant_accounts)." };
  await audit(a.userId, "crm.trial", t.id as string, { until });
  return { ok: true };
}

/** Reseñas en Google: busca el negocio de la marca en Google Maps (para elegir su ficha). */
export async function findBrandPlace(slug: string, query: string): Promise<{ ok: true; hits: PlaceHit[] } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const { data: doc } = await db.from("site_docs").select("locale:body->>locale").eq("tenant_id", t.id).eq("kind", "tenant").eq("stage", "published").maybeSingle();
  const region = ((doc as { locale?: string | null } | null)?.locale ?? "es-PE").split("-")[1]?.toUpperCase() || "PE";
  return searchPlaces(query, region);
}

/**
 * Reseñas en Google: guarda el link de reseñas de la ficha elegida en Textos › Reseñas de la marca
 * (storefront.reviews.googleUrl, borrador y publicado) y refresca la tienda. Así Admin › Reseñas ya ofrece el botón.
 */
export async function setBrandReviewPlace(slug: string, placeId: string, placeName: string): Promise<{ ok: true; text: string } | { ok: false; message: string }> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  if (!isPlaceId(placeId)) return { ok: false, message: "Esa ficha de Google no es válida. Vuelve a buscar." };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const { data: docs, error } = await db.from("site_docs").select("stage, body").eq("tenant_id", t.id).eq("kind", "storefront");
  if (error) return { ok: false, message: error.message };
  if (!docs?.length) return { ok: false, message: "La marca no tiene sus textos en la base todavía." };
  const url = reviewLinkFor(placeId);
  for (const d of docs) {
    const body = (d.body ?? {}) as { reviews?: Record<string, unknown> };
    const { error: e } = await db
      .from("site_docs")
      .update({ body: { ...body, reviews: { ...(body.reviews ?? {}), googleUrl: url } }, updated_at: new Date().toISOString() })
      .eq("tenant_id", t.id)
      .eq("kind", "storefront")
      .eq("stage", d.stage);
    if (e) return { ok: false, message: e.message };
  }
  await audit(o.userId, "google.review_link", t.id, { placeId, name: placeName.slice(0, 120) });
  const c = await brandCtx(slug);
  const refreshed = c?.host ? await refreshStoreAt(c.host, await cronSecretOf(slug)) : false;
  return { ok: true, text: `Listo: el link de reseñas de «${placeName.slice(0, 80)}» quedó en Textos › Reseñas.${refreshed ? "" : " El admin de la marca lo ve en la próxima hora."}` };
}

/**
 * Marca una marca en piloto como DEMO: vive en una subcarpeta nuestra (p. ej. https://www.prep4sales.com/shopin/demo),
 * se queda en piloto para siempre y Shopin le bloquea el pase a producción y los dominios propios.
 * No se desmarca desde el panel. Pide escribir el identificador.
 */
export async function markDemoBrand(slug: string, rawUrl: string, confirm: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  if (confirm.trim() !== slug) return { ok: false, message: `Escribe «${slug}» para confirmar.` };
  const demo = parseDemoUrl(rawUrl);
  if (!demo) return { ok: false, message: "La dirección va con https y una subcarpeta, por ejemplo https://www.prep4sales.com/shopin/demo." };
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const { data: acct } = await db.from("tenant_accounts").select("status, base_domain").eq("tenant_id", t.id).maybeSingle();
  if (acct && acct.status !== "pilot") return { ok: false, message: "Solo una marca en piloto puede ser demo." };
  if (acct?.base_domain) return { ok: false, message: "Esta marca ya tiene dominio propio: una demo no lleva dominio." };
  const { error } = await db.from("platform_settings").upsert({ key: demoKey(slug), value: { url: demo.url, at: new Date().toISOString() }, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: missing(error.message) };
  // Los enlaces de la tienda (SEO, correos, link de pago) usan su dirección demo.
  const { data: docs } = await db.from("site_docs").select("stage, body").eq("tenant_id", t.id).eq("kind", "tenant");
  for (const d of docs ?? []) {
    await db.from("site_docs").update({ body: { ...(d.body as object), domain: demo.host }, updated_at: new Date().toISOString() }).eq("tenant_id", t.id).eq("kind", "tenant").eq("stage", d.stage);
  }
  await audit(o.userId, "tenant.demo_marked", t.id, { url: demo.url });
  return { ok: true };
}
