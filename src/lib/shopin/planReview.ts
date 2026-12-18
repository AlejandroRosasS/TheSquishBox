import { serviceClient } from "@/lib/db/service";
import { sendTeamEmail } from "@/lib/team/email";
import { tenantMailLook } from "@/lib/mail/look";
import { ownerEmails } from "@/lib/team/owners";
import { todayLima } from "@/lib/news";
import { lastMonth, nextPlan, overLimit, thisMonth, PLAN_LABEL, soles, topPct, usageFromRpc, type PlanId, type PlanLimits, type Usage } from "@/lib/plans";
import { listBrands, type Brand } from "./data";

/**
 * Revisión diaria de planes (fase 2). Sin cobros todavía: mide, avisa y programa/aplica el cambio de plan.
 *
 * 1. Guarda la foto del mes que cerró (plan_months) para contar meses seguidos sobre el tope.
 * 2. Si hay un cambio programado y llegó su fecha, lo aplica (y avisa). Si falta poco, recuerda (7 y 1 día antes).
 * 3. Si pasó el tope los N meses seguidos configurados, programa el paso al plan siguiente con N días de aviso.
 * 4. Si no, avisa «pasaste el tope este mes» o «estás cerca» (una vez por mes cada uno).
 * Las marcas «gratis» (pilotos y marcas clave), suspendidas o de baja no reciben avisos ni cambios.
 * Cada aviso queda en plan_notices con clave única: correr la revisión dos veces no repite correos.
 */

export type ReviewLine = { slug: string; actions: string[] };

const period = (ymd: string) => ymd.slice(0, 7);
function prevPeriod(ymd: string): string {
  const [y, m] = ymd.split("-").map(Number);
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, "0")}`;
}
function addDays(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const fmtDay = (ymd: string) =>
  new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${ymd}T12:00:00Z`));
const n = (x: number) => Math.round(x).toLocaleString("es-PE");

function includes(l: PlanLimits): string {
  const parts = [
    l.storageMb == null ? "espacio sin límite" : `${l.storageMb >= 1024 ? `${l.storageMb / 1024} GB` : `${l.storageMb} MB`} de fotos`,
    l.visits == null ? "visitas sin límite" : `${n(l.visits)} visitas al mes`,
    l.orders == null ? "pedidos sin límite" : `${n(l.orders)} pedidos web al mes`,
    l.emails == null ? "avisos por correo sin límite" : `${n(l.emails)} avisos por correo al mes`,
    l.telegram == null ? "avisos por Telegram sin límite" : `${n(l.telegram)} por Telegram`,
  ];
  if (l.videoMb > 0) parts.push("videos en tus productos");
  return parts.join(", ");
}

type Mail = { subject: string; lines: string[] };

function mailFor(kind: string, b: Brand, u: Usage, to: PlanId | null, at: string | null): Mail {
  const cur = u.plans[u.plan];
  const plan = PLAN_LABEL[u.plan];
  const nextL = to ? u.plans[to] : null;
  const nextTxt = to && nextL ? `${PLAN_LABEL[to]} (${soles(nextL.price)} al mes, IGV incluido)` : "";
  const months = u.rules.overMonths;
  switch (kind) {
    case "near":
      return {
        subject: `Tu tienda ${b.name} está creciendo`,
        lines: [
          `Este mes ya usaste más del ${u.rules.nearPct} % de lo que incluye tu plan ${plan}: ${n(u.visits)} visitas, ${n(u.orders)} pedidos web, ${n(u.emails)} avisos por correo, ${n(u.telegram)} por Telegram y ${n(u.storageMb)} MB de fotos.`,
          `Tu plan incluye ${includes(cur)}.`,
          to ? `Si pasas algún tope del mes (visitas, pedidos o avisos) ${months === 1 ? "en un mes" : `${months} meses seguidos`}, tu tienda pasará al plan ${nextTxt}, siempre con ${u.rules.noticeDays} días de aviso.` : "",
          "No tienes que hacer nada por ahora. Tu tienda sigue igual.",
        ].filter(Boolean),
      };
    case "over":
      return {
        subject: `Tu tienda ${b.name} pasó el tope de su plan este mes`,
        lines: [
          `Este mes llevas ${n(u.visits)} visitas, ${n(u.orders)} pedidos web, ${n(u.emails)} avisos por correo y ${n(u.telegram)} por Telegram. Tu plan ${plan} incluye ${includes(cur)}.`,
          "Tus pedidos siempre entran a Pedidos en el admin. Si llegas al tope de avisos por correo o Telegram, ese canal se pausa hasta fin de mes.",
          to
            ? u.overMonths + 1 >= months
              ? `Si el próximo mes vuelve a pasar, tu tienda pasará al plan ${nextTxt}. Te avisaremos con ${u.rules.noticeDays} días de anticipación.`
              : `Si pasa el tope ${months} meses seguidos, tu tienda pasará al plan ${nextTxt}. Te avisaremos con ${u.rules.noticeDays} días de anticipación.`
            : "",
          "Tu tienda y tus pedidos siguen funcionando igual.",
        ].filter(Boolean),
      };
    case "scheduled":
      return {
        subject: `Tu tienda ${b.name} despegó: pasa al plan ${to ? PLAN_LABEL[to] : ""}`,
        lines: [
          `Tu tienda pasó el tope de su plan ${plan} ${months === 1 ? "este mes" : `${months} meses seguidos`}. ¡Felicitaciones!`,
          `Desde el ${at ? fmtDay(at) : ""} tu tienda pasará al plan ${nextTxt}, que incluye ${nextL ? includes(nextL) : ""}.`,
          "Tu tienda, tus pedidos y tus datos siguen igual. Nunca se apaga la tienda.",
          "Si tienes dudas, responde este correo.",
        ],
      };
    case "remind7":
    case "remind1":
      return {
        subject: `${kind === "remind1" ? "Mañana" : "En 7 días"} tu tienda ${b.name} pasa al plan ${to ? PLAN_LABEL[to] : ""}`,
        lines: [`El ${at ? fmtDay(at) : ""} tu tienda pasa al plan ${nextTxt}.`, "Tu tienda y tus pedidos siguen igual."],
      };
    default:
      return {
        subject: `Tu tienda ${b.name} ya está en el plan ${PLAN_LABEL[u.plan]}`,
        lines: [`Desde hoy tu tienda está en el plan ${PLAN_LABEL[u.plan]}, que incluye ${includes(cur)}.`, "Tu tienda y tus pedidos siguen igual."],
      };
  }
}

/** Manda un aviso una sola vez por (marca, tipo, periodo). Devuelve false si ya se había mandado. */
async function notify(b: Brand, u: Usage, kind: string, key: string, to: PlanId | null, at: string | null): Promise<boolean> {
  const db = serviceClient();
  const { data: claimed, error } = await db.from("plan_notices").insert({ tenant_id: b.id, kind, period: key }).select("id").maybeSingle();
  if (error || !claimed) return false; // ya enviado (clave única) o falta la migración
  const owners = await ownerEmails(b.id);
  const copy = u.rules.copyEmail && /@/.test(u.rules.copyEmail) ? [u.rules.copyEmail] : [];
  const recipients = [...new Set([...owners, ...copy])];
  const m = mailFor(kind, b, u, to, at);
  const url = b.domain ? `https://${b.domain}/admin/ajustes#suscripcion` : "https://shopin.prep4sales.com/app";
  const errors: string[] = [];
  const look = recipients.length ? await tenantMailLook(db, b.id, b.name) : undefined;
  for (const email of recipients) {
    const isCopy = !owners.includes(email);
    const r = await sendTeamEmail(
      {
        to: email,
        brand: b.name,
        look,
        subject: isCopy ? `[Copia] ${m.subject}` : m.subject,
        lines: m.lines,
        button: "Ver mi plan y consumo",
        url,
        foot: "Recibes este correo porque eres dueño de la tienda. Los planes y precios están en Ajustes › Suscripción.",
      },
      `plan-${b.id}-${kind}-${key}-${email}`,
    );
    if (!r.ok) errors.push(`${email}: ${r.error}`);
  }
  await db.from("plan_notices").update({ sent_to: recipients, ok: errors.length === 0 && owners.length > 0, error: owners.length === 0 ? "La marca no tiene dueño con correo" : errors.join(" · ") || null }).eq("id", claimed.id);
  return true;
}

/** Cambia el plan de una marca y deja los videos y el monto mensual en línea con él. */
export async function applyPlan(tenantId: string, plan: PlanId, limits: Record<PlanId, PlanLimits>, comped: boolean, by: string | null = null) {
  const l = limits[plan];
  return serviceClient()
    .from("tenant_accounts")
    .update({
      plan,
      comped,
      plan_next: null,
      plan_next_at: null,
      monthly_fee: comped ? 0 : l.price,
      video_enabled: l.videoMb > 0,
      video_quota_mb: l.videoMb,
      updated_at: new Date().toISOString(),
      updated_by: by,
    })
    .eq("tenant_id", tenantId);
}

export async function reviewPlans(today = todayLima()): Promise<ReviewLine[]> {
  const db = serviceClient();
  const brands = await listBrands();
  const out: ReviewLine[] = [];
  for (const b of brands) {
    const actions: string[] = [];
    const first = await db.rpc("tenant_usage", { tenant_slug: b.slug });
    let u = first.error ? null : usageFromRpc(first.data);
    if (!u) continue;

    // 1. Foto del mes que cerró (solo si ya se contaban visitas ese mes).
    const prev = prevPeriod(today);
    if (u.countingSince && period(u.countingSince) <= prev) {
      const over = overLimit(lastMonth(u), u.plans[u.plan]);
      const { data } = await db
        .from("plan_months")
        .upsert({ tenant_id: b.id, period: prev, plan: u.plan, visits: u.prevVisits, orders: u.prevOrders, emails: u.prevEmails, telegram: u.prevTelegram, over }, { onConflict: "tenant_id,period", ignoreDuplicates: true })
        .select("period");
      if (data?.length) {
        actions.push(`mes ${prev} guardado${over ? " (pasó el tope)" : ""}`);
        const again = await db.rpc("tenant_usage", { tenant_slug: b.slug });
        u = (again.error ? null : usageFromRpc(again.data)) ?? u;
      }
    }

    // En demo (piloto) tampoco: no hay cobro hasta pasar a producción, así que no se avisa de cambios de plan.
    if (u.comped || b.status === "pilot" || b.status === "suspended" || b.status === "closed") {
      out.push({ slug: b.slug, actions: [...actions, u.comped ? "gratis: sin avisos" : b.status === "pilot" ? "en demo: sin avisos ni cobro" : `estado ${b.status}: sin avisos`] });
      continue;
    }

    // 2. Cambio programado.
    if (u.planNext && u.planNextAt) {
      const left = daysBetween(today, u.planNextAt);
      if (left <= 0) {
        const to = u.planNext;
        const { error } = await applyPlan(b.id, to, u.plans, false);
        if (!error) {
          actions.push(`pasó a ${PLAN_LABEL[to]}`);
          await notify(b, { ...u, plan: to, planNext: null, planNextAt: null }, "changed", u.planNextAt, null, null);
        } else actions.push(`no se pudo cambiar el plan: ${error.message}`);
      } else if (left <= 1) {
        if (await notify(b, u, "remind1", u.planNextAt, u.planNext, u.planNextAt)) actions.push("aviso: mañana cambia");
      } else if (left <= 7) {
        if (await notify(b, u, "remind7", u.planNextAt, u.planNext, u.planNextAt)) actions.push("aviso: en 7 días cambia");
      }
      out.push({ slug: b.slug, actions });
      continue;
    }

    // 3. ¿Le toca pasar de plan?
    const to = nextPlan(u.plan);
    if (to && u.overMonths >= u.rules.overMonths) {
      const at = addDays(today, u.rules.noticeDays);
      const { error } = await db.from("tenant_accounts").update({ plan_next: to, plan_next_at: at, updated_at: new Date().toISOString() }).eq("tenant_id", b.id);
      if (!error) {
        actions.push(`programado: pasa a ${PLAN_LABEL[to]} el ${at}`);
        await notify(b, u, "scheduled", period(today), to, at);
      }
      out.push({ slug: b.slug, actions });
      continue;
    }

    // 4. Avisos del mes en curso.
    const cur = u.plans[u.plan];
    if (overLimit(thisMonth(u), cur)) {
      if (await notify(b, u, "over", period(today), to, null)) actions.push("aviso: pasó el tope este mes");
    } else if (topPct(u, cur) >= u.rules.nearPct) {
      if (await notify(b, u, "near", period(today), to, null)) actions.push("aviso: cerca del tope");
    }
    out.push({ slug: b.slug, actions });
  }
  return out;
}
