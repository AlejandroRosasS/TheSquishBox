"use server";

import { headers } from "next/headers";
import type { SupabaseClient, User } from "@supabase/supabase-js";
import { audit, shopinAccess, type PlatformRole } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { sendTeamEmail, teamEmailReady } from "@/lib/team/email";
import { SHOPIN_NAME } from "@/lib/shopin/mode";
import { isPlatformRole, platformRoleLabel } from "@/lib/shopin/roles";

/*
 * Shopin › Usuarios: quién entra a Shopin y con qué perfil (platform_admins).
 * Solo un Dueño de Shopin invita, cambia perfiles y quita accesos. Todo queda en platform_audit.
 * Shopin siempre pide el segundo factor: la persona invitada lo configura al entrar la primera vez.
 */

export type ShopinUser = {
  userId: string;
  email: string;
  name: string;
  role: PlatformRole;
  /** Nunca entró: la invitación sigue pendiente. */
  pending: boolean;
  lastSignIn: string | null;
  addedAt: string;
  isMe: boolean;
};

export type UserResult = { ok: true; message: string; link?: string; warning?: string } | { ok: false; message: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

type Me = { userId: string; email: string };

async function owner(): Promise<Me | { error: string }> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { error: "Sin acceso a Shopin." };
  if (a.role !== "owner") return { error: "Solo un Dueño de Shopin puede cambiar los usuarios." };
  return { userId: a.userId, email: a.email };
}

async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

const displayName = (u: User) => String(u.user_metadata?.full_name ?? u.user_metadata?.name ?? "").trim();
const linkFor = (base: string, hash: string, type: "invite" | "magiclink" | "recovery") =>
  `${base}/shopin/clave?token_hash=${encodeURIComponent(hash)}&type=${type}`;

async function owners(db: SupabaseClient): Promise<string[]> {
  const { data } = await db.from("platform_admins").select("user_id").eq("role", "owner");
  return (data ?? []).map((r) => r.user_id as string);
}

/** La cuenta no es de nadie más (ni de una marca): se puede borrar si nunca entró. */
async function onlyShopin(db: SupabaseClient, userId: string): Promise<boolean> {
  const { count } = await db.from("tenant_members").select("tenant_id", { count: "exact", head: true }).eq("user_id", userId);
  return (count ?? 0) === 0;
}

// ─────────── Lista ───────────

/** Es una acción del servidor (se puede llamar desde afuera): valida al Dueño aquí mismo. */
export async function listShopinUsers(): Promise<ShopinUser[]> {
  const m = await owner();
  if ("error" in m) return [];
  const meId = m.userId;
  const db = serviceClient();
  const { data: rows } = await db.from("platform_admins").select("user_id, role, created_at").order("created_at");
  const users = await Promise.all((rows ?? []).map((r) => db.auth.admin.getUserById(r.user_id as string).then((x) => x.data.user)));
  const byId = new Map(users.filter((u): u is User => !!u).map((u) => [u.id, u]));
  return (rows ?? []).map((r) => {
    const u = byId.get(r.user_id as string);
    return {
      userId: r.user_id as string,
      email: u?.email ?? "(cuenta borrada)",
      name: u ? displayName(u) : "",
      role: isPlatformRole(r.role) ? r.role : "support",
      pending: !u?.last_sign_in_at,
      lastSignIn: u?.last_sign_in_at ?? null,
      addedAt: r.created_at as string,
      isMe: r.user_id === meId,
    };
  });
}

// ─────────── Invitar ───────────

export async function inviteShopinUser(input: { email: string; name: string; role: string }): Promise<UserResult> {
  const m = await owner();
  if ("error" in m) return { ok: false, message: m.error };
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim().slice(0, 80);
  if (!EMAIL_RE.test(email)) return { ok: false, message: "Revisa el correo: debe verse como nombre@dominio.com" };
  if (!isPlatformRole(input.role)) return { ok: false, message: "Elige un perfil." };
  const role = input.role;
  const db = serviceClient();
  const base = await origin();
  const label = platformRoleLabel(role);

  // 1) Cuenta nueva: se crea con un enlace de invitación.
  const created = await db.auth.admin.generateLink({ type: "invite", email, options: { data: name ? { full_name: name } : undefined, redirectTo: `${base}/shopin/clave` } });
  let user: User | null = created.data.user ?? null;
  const isNew = !created.error && !!user;
  if (created.error && created.error.code !== "email_exists" && !/already been registered/i.test(created.error.message)) {
    return { ok: false, message: `No se pudo crear la cuenta: ${created.error.message}` };
  }
  // 2) Ya tiene cuenta (por ejemplo, en el panel de una marca): solo se le da acceso.
  if (!user) {
    const link = await db.auth.admin.generateLink({ type: "magiclink", email });
    user = link.data.user ?? null;
    if (!user) return { ok: false, message: `No se encontró la cuenta: ${link.error?.message ?? "sin datos"}` };
  }

  const { data: already } = await db.from("platform_admins").select("role").eq("user_id", user.id).maybeSingle();
  if (already) return { ok: false, message: `${email} ya entra a Shopin (perfil ${platformRoleLabel(isPlatformRole(already.role) ? already.role : "support")}).` };

  const ins = await db.from("platform_admins").insert({ user_id: user.id, role });
  if (ins.error) {
    const hint = /role_check/.test(ins.error.message) ? " Falta correr la migración 0035_invoices.sql (perfil Contador)." : "";
    if (isNew) await db.auth.admin.deleteUser(user.id);
    return { ok: false, message: `No se pudo dar el acceso: ${ins.error.message}.${hint}` };
  }
  await audit(m.userId, "user.invite", null, { user: user.id, email, role, new: isNew });

  const where = role === "accountant" ? "Shopin › Comprobantes" : SHOPIN_NAME;
  const mfa = "Al entrar la primera vez te pedirá configurar una app de autenticación (Google Authenticator u otra): Shopin siempre pide ese código.";

  if (isNew) {
    const url = linkFor(base, created.data.properties!.hashed_token, "invite");
    if (!teamEmailReady()) {
      return { ok: true, link: url, message: `Le diste acceso a ${email}.`, warning: "El correo no está configurado en Shopin. Copia el enlace y mándaselo por WhatsApp." };
    }
    const mail = await sendTeamEmail({
      to: email,
      brand: SHOPIN_NAME,
      shopin: false,
      subject: `Te dieron acceso a ${where}`,
      lines: [`${m.email} te dio acceso a ${where} con el perfil ${label}.`, "Toca el botón para crear tu contraseña.", mfa],
      button: "Crear mi contraseña",
      url,
      foot: "El enlace sirve una sola vez y vence pronto. Si vence, pide que te lo reenvíen desde Shopin › Usuarios.",
    });
    if (mail.ok) return { ok: true, link: url, message: `Invitación enviada a ${email}.` };
    return { ok: true, link: url, message: `Le diste acceso a ${email}.`, warning: `El correo no salió (${mail.error}). Copia el enlace y mándaselo por WhatsApp.` };
  }

  // Ya tenía cuenta: aviso, entra con su contraseña de siempre.
  const mail = teamEmailReady()
    ? await sendTeamEmail({
        to: email,
        brand: SHOPIN_NAME,
        shopin: false,
        subject: `Ya tienes acceso a ${where}`,
        lines: [`${m.email} te dio acceso a ${where} con el perfil ${label}.`, "Entra con tu correo y la contraseña que ya usas en el panel de tu tienda.", mfa],
        button: "Entrar a Shopin",
        url: `${base}/shopin`,
        foot: "Si olvidaste tu contraseña, en la pantalla de ingreso toca «¿Olvidaste tu contraseña?».",
      })
    : { ok: false as const, error: "sin correo" };
  return {
    ok: true,
    message: `${email} ya tenía cuenta: ahora también entra a Shopin.`,
    warning: mail.ok ? undefined : "No se mandó el aviso por correo; cuéntale que ya puede entrar a Shopin con su contraseña de siempre.",
  };
}

// ─────────── Reenviar enlace ───────────

export async function resendShopinLink(userId: string): Promise<UserResult> {
  const m = await owner();
  if ("error" in m) return { ok: false, message: m.error };
  const db = serviceClient();
  const { data: row } = await db.from("platform_admins").select("user_id").eq("user_id", userId).maybeSingle();
  if (!row) return { ok: false, message: "Esa persona ya no entra a Shopin." };
  const { data: got } = await db.auth.admin.getUserById(userId);
  const u = got.user;
  if (!u?.email) return { ok: false, message: "La cuenta no tiene correo." };
  const pending = !u.last_sign_in_at;
  const type = !u.email_confirmed_at ? "invite" : pending ? "magiclink" : "recovery";
  const link = await db.auth.admin.generateLink({ type, email: u.email });
  if (link.error || !link.data.properties) return { ok: false, message: `No se pudo crear el enlace: ${link.error?.message ?? "sin datos"}` };
  const url = linkFor(await origin(), link.data.properties.hashed_token, type);
  await audit(m.userId, "user.link", null, { user: userId, type });
  // El enlace a mano solo si la cuenta es solo de Shopin y nunca entró (no sirve para tomar la cuenta de alguien).
  const shareable = pending && (await onlyShopin(db, userId)) ? url : undefined;
  if (!teamEmailReady()) {
    return shareable
      ? { ok: true, link: shareable, message: "Enlace nuevo listo.", warning: "El correo no está configurado en Shopin. Copia el enlace y mándaselo." }
      : { ok: false, message: "El correo no está configurado en Shopin. Pídele que use «¿Olvidaste tu contraseña?»." };
  }
  const mail = await sendTeamEmail({
    to: u.email,
    brand: SHOPIN_NAME,
    shopin: false,
    subject: pending ? `Tu acceso a ${SHOPIN_NAME}` : `Cambia tu contraseña de ${SHOPIN_NAME}`,
    lines: pending
      ? [`${m.email} te reenvió tu acceso a ${SHOPIN_NAME}.`, "Toca el botón para crear tu contraseña y entrar."]
      : [`${m.email} te mandó un enlace para crear una contraseña nueva de ${SHOPIN_NAME}.`, "Si no lo esperabas, ignora este correo: tu contraseña actual sigue funcionando."],
    button: pending ? "Crear mi contraseña" : "Crear contraseña nueva",
    url,
    foot: "El enlace sirve una sola vez y vence pronto. La contraseña es la misma del panel de tu tienda, si tienes uno.",
  });
  if (!mail.ok) return shareable ? { ok: true, link: shareable, message: "Enlace nuevo listo.", warning: `El correo no salió (${mail.error}).` } : { ok: false, message: `El correo no salió: ${mail.error}` };
  return { ok: true, link: shareable, message: `Enviamos el enlace a ${u.email}.` };
}

// ─────────── Perfil ───────────

export async function changeShopinRole(userId: string, role: string): Promise<UserResult> {
  const m = await owner();
  if ("error" in m) return { ok: false, message: m.error };
  if (!isPlatformRole(role)) return { ok: false, message: "Perfil inválido." };
  const db = serviceClient();
  const list = await owners(db);
  if (role !== "owner" && list.length === 1 && list[0] === userId) {
    return { ok: false, message: "Shopin necesita al menos un Dueño. Nombra a otra persona como Dueño antes de cambiar este perfil." };
  }
  const { data: before } = await db.from("platform_admins").select("role").eq("user_id", userId).maybeSingle();
  if (!before) return { ok: false, message: "Esa persona ya no entra a Shopin." };
  const { error } = await db.from("platform_admins").update({ role }).eq("user_id", userId);
  if (error) return { ok: false, message: `No se pudo cambiar: ${error.message}` };
  await audit(m.userId, "user.role", null, { user: userId, from: before.role, to: role });
  return { ok: true, message: `Perfil cambiado a ${platformRoleLabel(role)}.` };
}

// ─────────── Quitar acceso ───────────

export async function removeShopinUser(userId: string): Promise<UserResult> {
  const m = await owner();
  if ("error" in m) return { ok: false, message: m.error };
  if (userId === m.userId) return { ok: false, message: "No puedes quitarte el acceso a ti mismo. Pídeselo a otro Dueño." };
  const db = serviceClient();
  const list = await owners(db);
  if (list.length === 1 && list[0] === userId) return { ok: false, message: "No se puede quitar al único Dueño de Shopin." };
  const { data: before } = await db.from("platform_admins").select("role").eq("user_id", userId).maybeSingle();
  if (!before) return { ok: false, message: "Esa persona ya no entra a Shopin." };
  const { error } = await db.from("platform_admins").delete().eq("user_id", userId);
  if (error) return { ok: false, message: `No se pudo quitar: ${error.message}` };
  // Sus preferencias de avisos dejan de usarse solas (people.ts lee platform_admins).
  await audit(m.userId, "user.remove", null, { user: userId, role: before.role });

  // Invitación que nunca se usó, de una cuenta sin marcas: se borra la cuenta y el enlace deja de servir.
  const { data: got } = await db.auth.admin.getUserById(userId);
  if (got.user && !got.user.last_sign_in_at && (await onlyShopin(db, userId))) {
    await db.auth.admin.deleteUser(userId);
    return { ok: true, message: "Invitación cancelada." };
  }
  return { ok: true, message: "Acceso quitado. Ya no puede entrar a Shopin (su cuenta de tienda, si tiene, sigue igual)." };
}
