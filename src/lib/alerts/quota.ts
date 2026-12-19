import type { SupabaseClient } from "@supabase/supabase-js";
import { hasOverage, isCut, monthStartIso, nextPlan, overageFrom, plansFrom, PLAN_LABEL, type PlanId, type Quota, type QuotaChannel } from "@/lib/plans";

export { isCut, type Quota };
import { todayLima } from "@/lib/news";
import { emailOwners } from "@/lib/team/owners";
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
    db.from("tenant_accounts").select("plan, comped, status").eq("tenant_id", tenantId).maybeSingle(),
    db.from("platform_settings").select("key, value").in("key", ["plans", "overage"]),
    count("email"),
    count("telegram"),
  ]);
  const plan = ((acct.data?.plan as PlanId | null) ?? "free") as PlanId;
  const setting = (k: string) => plans.data?.find((r) => r.key === k)?.value;
  const l = plansFrom(setting("plans"))[plan] ?? plansFrom(null).free;
  // Pro y Deluxe que pagan: el correo pasado del tope se cobra como exceso (migración 0055), no se corta.
  // Las marcas sin cobro (gratis, demo, suspendidas) siguen con el corte.
  const paying = !acct.data?.comped && !["pilot", "suspended", "closed"].includes(String(acct.data?.status ?? ""));
  const overage = paying && hasOverage(plan, overageFrom(setting("overage")));
  return { plan, used: { email, telegram }, max: { email: l.emails, telegram: l.telegram }, overage };
}

const fmt = (n: number) => n.toLocaleString("es-PE");

/** Reserva el aviso (una vez por marca, tipo y mes). false = ya se mandó o falta la migración 0030. */
async function claim(db: SupabaseClient, tenantId: string, kind: string, period: string): Promise<number | null> {
  const { data, error } = await db.from("plan_notices").insert({ tenant_id: tenantId, kind, period }).select("id").maybeSingle();
  return error || !data ? null : (data.id as number);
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
