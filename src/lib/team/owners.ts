import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { rulesFrom } from "@/lib/plans";
import { sendTeamEmail } from "@/lib/team/email";
import { tenantMailLook } from "@/lib/mail/look";

/** Correos de los dueños de una marca (tenant_members con rol owner). */
export async function ownerEmails(tenantId: string, db: SupabaseClient = serviceClient()): Promise<string[]> {
  const { data } = await db.from("tenant_members").select("user_id").eq("tenant_id", tenantId).eq("role", "owner");
  const emails = await Promise.all((data ?? []).map(async (m) => (await db.auth.admin.getUserById(m.user_id)).data.user?.email ?? null));
  return emails.filter((e): e is string => Boolean(e));
}

/** Correo a los dueños de la marca, con copia al correo de Shopin › Planes (plan_rules.copyEmail). */
export async function emailOwners(db: SupabaseClient, tenantId: string, brand: string, key: string, subject: string, lines: string[], url: string, button = "Ver mi plan y consumo") {
  const owners = await ownerEmails(tenantId, db);
  const { data: r } = await db.from("platform_settings").select("value").eq("key", "plan_rules").maybeSingle();
  const copyEmail = rulesFrom(r?.value).copyEmail;
  const copy = copyEmail && /@/.test(copyEmail) ? [copyEmail] : [];
  const to = [...new Set([...owners, ...copy])];
  const errors: string[] = [];
  const look = to.length ? await tenantMailLook(db, tenantId, brand) : undefined;
  for (const email of to) {
    const res = await sendTeamEmail(
      {
        to: email,
        brand,
        look,
        subject: owners.includes(email) ? subject : `[Copia] ${subject}`,
        lines,
        button,
        url,
        foot: "Recibes este correo porque eres dueño de la tienda. Los planes y precios están en Ajustes › Suscripción.",
      },
      `${key}-${email}`,
    );
    if (!res.ok) errors.push(`${email}: ${res.error}`);
  }
  return { to, error: owners.length ? errors.join(" · ") || null : "La marca no tiene dueño con correo" };
}

