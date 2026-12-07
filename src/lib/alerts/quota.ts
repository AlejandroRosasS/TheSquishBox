import type { SupabaseClient } from "@supabase/supabase-js";
import { isCut, monthStartIso, nextPlan, plansFrom, PLAN_LABEL, rulesFrom, type PlanId, type Quota, type QuotaChannel } from "@/lib/plans";

export { isCut, type Quota };
import { todayLima } from "@/lib/news";
import { sendTeamEmail } from "@/lib/team/email";
import { ownerEmails } from "@/lib/team/owners";
import { sendAlert } from "./channels";
import { readConfig } from "./server";

/**
 * Tope mensual de avisos por correo y por Telegram según el plan de la marca (Shopin › Planes).
 *
 * · Al llegar al tope de correos, los correos de avisos se cortan hasta fin de mes y se avisa UNA vez por
 *   Telegram (quedan N avisos de Telegram; conviene pasar a Pro antes de quedarse sin avisos).
 * · Al llegar al tope de Telegram, se cortan también y se avisa UNA vez por correo a los dueños (con copia).
 * · Los pedidos nunca se pierden: siguen entrando a Pedidos en el admin. Un aviso cortado queda «failed»
 *   con last_error que empieza con QUOTA_ERROR, y cuenta en el consumo del mes (para pasar de plan).
 * · Los avisos de tope salen por fuera de la cola: no cuentan en el consumo.
 */
export const QUOTA_ERROR = "Tope del plan";

export async function loadQuota(db: SupabaseClient, tenantId: string): Promise<Quota> {
  const since = monthStartIso();
  const count = async (ch: QuotaChannel) => {
    const { count: n } = await db
      .from("alert_outbox")
      .select("id", { count: "exact", head: true })
      .eq("tenant_id", tenantId)
      .eq("channel", ch)
      .eq("status", "sent")
      .gte("sent_at", since);
    return n ?? 0;
  };
  const [acct, plans, email, telegram] = await Promise.all([
    db.from("tenant_accounts").select("plan").eq("tenant_id", tenantId).maybeSingle(),
    db.from("platform_settings").select("value").eq("key", "plans").maybeSingle(),
    count("email"),
    count("telegram"),
  ]);
  const plan = ((acct.data?.plan as PlanId | null) ?? "free") as PlanId;
  const l = plansFrom(plans.data?.value)[plan] ?? plansFrom(null).free;
  return { plan, used: { email, telegram }, max: { email: l.emails, telegram: l.telegram } };
}

const fmt = (n: number) => n.toLocaleString("es-PE");

/** Reserva el aviso (una vez por marca, tipo y mes). false = ya se mandó o falta la migración 0030. */
async function claim(db: SupabaseClient, tenantId: string, kind: string, period: string): Promise<number | null> {
  const { data, error } = await db.from("plan_notices").insert({ tenant_id: tenantId, kind, period }).select("id").maybeSingle();
  return error || !data ? null : (data.id as number);
}

async function emailOwners(db: SupabaseClient, tenantId: string, brand: string, key: string, subject: string, lines: string[], url: string) {
  const owners = await ownerEmails(tenantId, db);
  const { data: r } = await db.from("platform_settings").select("value").eq("key", "plan_rules").maybeSingle();
  const copyEmail = rulesFrom(r?.value).copyEmail;
  const copy = copyEmail && /@/.test(copyEmail) ? [copyEmail] : [];
  const to = [...new Set([...owners, ...copy])];
  const errors: string[] = [];
  for (const email of to) {
    const res = await sendTeamEmail(
      {
        to: email,
        brand,
        subject: owners.includes(email) ? subject : `[Copia] ${subject}`,
        lines,
        button: "Ver mi plan y consumo",
        url,
        foot: "Recibes este correo porque eres dueño de la tienda. Los planes y precios están en Ajustes › Suscripción.",
      },
      `${key}-${email}`,
    );
    if (!res.ok) errors.push(`${email}: ${res.error}`);
  }
  return { to, error: owners.length ? errors.join(" · ") || null : "La marca no tiene dueño con correo" };
}

/**
 * Avisos de tope de la propia marca (Telegram sale con el bot de cada marca, por eso solo la propia).
 * Se llama al final de cada envío de la cola: son dos conteos y, como mucho, un aviso por tipo al mes.
 */
export async function quotaNotices(db: SupabaseClient, tenantId: string, brand: string, origin: string) {
  const q = await loadQuota(db, tenantId);
  const period = todayLima().slice(0, 7);
  const url = `${origin}/admin/ajustes#suscripcion`;
  const up = nextPlan(q.plan);
  const upText = up ? `Pasa a ${PLAN_LABEL[up]} desde Ajustes › Suscripción` : "Escríbenos para ampliar tu tope";

  if (isCut(q, "email")) {
    const id = await claim(db, tenantId, "emails_cut", period);
    if (id) {
      const tgLeft = q.max.telegram == null ? null : Math.max(0, q.max.telegram - q.used.telegram);
      const title = `Llegaste al tope de ${fmt(q.max.email as number)} avisos por correo de este mes`;
      const lines = [
        "Desde ahora y hasta fin de mes los avisos de pedidos ya no salen por correo.",
        tgLeft == null ? "Los avisos por Telegram siguen sin límite." : `Te quedan ${fmt(tgLeft)} avisos por Telegram este mes.`,
        `${upText} antes de quedarte también sin avisos por Telegram: así no corres el riesgo de perder pedidos.`,
        "Tus pedidos siguen entrando a Pedidos en el admin.",
      ];
      const cfg = await readConfig(db, tenantId);
      const chats = cfg.channels.telegram.on ? cfg.channels.telegram.recipients : [];
      const sent: string[] = [];
      const errors: string[] = [];
      for (const r of chats) {
        const res = await sendAlert("telegram", r.to, { title, lines, oneLine: title, url }, brand);
        if (res.ok) sent.push(r.label || r.to);
        else errors.push(`${r.label || r.to}: ${res.error}`);
      }
      let error = errors.join(" · ") || null;
      // Sin Telegram vinculado (o sin poder enviarlo), el aviso va por correo a los dueños: no pasa por la cola.
      if (!sent.length) {
        const m = await emailOwners(db, tenantId, brand, `plan-${tenantId}-emails_cut-${period}`, title, lines, url);
        sent.push(...m.to);
        error = [error, m.error].filter(Boolean).join(" · ") || null;
      }
      await db.from("plan_notices").update({ sent_to: sent, ok: !error, error }).eq("id", id);
    }
  }

  if (isCut(q, "telegram")) {
    const id = await claim(db, tenantId, "telegram_cut", period);
    if (id) {
      const title = `Llegaste al tope de ${fmt(q.max.telegram as number)} avisos por Telegram de este mes`;
      const lines = [
        "Desde ahora y hasta fin de mes los avisos de pedidos ya no salen por Telegram.",
        q.max.email != null && q.used.email >= q.max.email ? "Los avisos por correo también se cortaron." : "",
        "Tus pedidos siguen entrando a Pedidos en el admin: revísalo seguido para no perder ninguno.",
        `${upText} para recuperar los avisos hoy mismo.`,
      ].filter(Boolean);
      const m = await emailOwners(db, tenantId, brand, `plan-${tenantId}-telegram_cut-${period}`, title, lines, url);
      await db.from("plan_notices").update({ sent_to: m.to, ok: !m.error, error: m.error }).eq("id", id);
    }
  }
}
