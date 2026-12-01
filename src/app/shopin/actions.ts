"use server";

import { headers } from "next/headers";
import { audit, shopinAccess } from "@/lib/shopin/access";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { dbConfigured } from "@/lib/db/env";
import { sendTeamEmail, teamEmailReady } from "@/lib/team/email";
import { SHOPIN_NAME, shopinMode } from "@/lib/shopin/mode";
import { GA_PROPERTY_RE, forgetGa } from "@/lib/shopin/ga";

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

const SPLITS = ["shared", "per_brand", "per_whatsapp", "per_email"] as const;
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
