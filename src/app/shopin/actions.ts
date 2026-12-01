"use server";

import { headers } from "next/headers";
import { audit, shopinAccess } from "@/lib/shopin/access";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { dbConfigured } from "@/lib/db/env";
import { sendTeamEmail, teamEmailReady } from "@/lib/team/email";
import { SHOPIN_NAME, shopinMode } from "@/lib/shopin/mode";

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
