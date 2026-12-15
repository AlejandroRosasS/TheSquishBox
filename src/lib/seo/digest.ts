import type { SupabaseClient } from "@supabase/supabase-js";
import { tenantSlug, getTenantBundle } from "@/lib/tenant";
import { limaDate, limaTime } from "@/lib/agendas";
import { readConfig } from "@/lib/alerts/server";
import { telegram } from "@/lib/alerts/channels";
import { accessFrom, inTrial } from "./access";
import { seoAudit } from "./audit";
import { fmtSoles, salesFrom } from "./deluxe";
import { seoInsights } from "./insights";
import { delta, fmtDay, fmtInt, fmtPos, posDelta, reportFrom, type SeoReport } from "./report";

/**
 * Inteligencia SEO por Telegram, desde el cron de alertas de cada marca (cada marca tiene su propio bot).
 * Una vez al día, desde la hora de 'seo_rules' (8:00 Lima):
 * · Prueba de Pro: una marca Free que pasa el tope de impresiones recibe 14 días de Pro en Inteligencia SEO.
 * · «Momento feliz» (todos los planes): la primera vez que Google muestra una palabra clave.
 * · Alertas (Pro y Deluxe): palabra clave que entra al top 10 y caída fuerte.
 * · Informe semanal (lunes, Pro y Deluxe) o mensual (día 1, Free).
 * Solo por Telegram (no gasta la cuota de correos), a los chats de Notificaciones con «Informe de Google» prendido.
 * Cada envío queda en seo_notices con clave única: correr dos veces no repite.
 */

const day = (ymd: string, add: number) => {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + add);
  return d.toISOString().slice(0, 10);
};
const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / 86_400_000);
const weekday = (ymd: string) => new Date(`${ymd}T12:00:00Z`).getUTCDay(); // 0 domingo, 1 lunes
const dl = (d: { text: string } | null) => (d ? ` (${d.text})` : "");

async function reportOf(db: SupabaseClient, slug: string, days: number): Promise<SeoReport | null> {
  const { data, error } = await db.rpc("seo_report", { tenant_slug: slug, n_days: days });
  return error ? null : reportFrom(data);
}

export async function sendSeoDigest(db: SupabaseClient, origin: string, now: number = Date.now()): Promise<number> {
  const today = limaDate(now);
  const slug = tenantSlug();
  const { data: t } = await db.from("tenants").select("id, name").eq("slug", slug).maybeSingle();
  if (!t) return 0;
  const tid = t.id as string;
  const brand = t.name as string;
  const acc = await db.rpc("seo_access", { tenant_slug: slug });
  if (acc.error || !acc.data) return 0; // sin migración 0038
  let a = accessFrom(acc.data);
  if (Number(limaTime(now).slice(0, 2)) < a.rules.reportHour) return 0;

  // Una vez al día (marca antes de trabajar, como el resumen de citas).
  const mark = `seo_digest:${tid}`;
  const { data: m } = await db.from("platform_settings").select("value").eq("key", mark).maybeSingle();
  if ((m?.value as { date?: string } | null)?.date === today) return 0;
  const { error: markError } = await db.from("platform_settings").upsert({ key: mark, value: { date: today }, updated_at: new Date().toISOString() });
  if (markError) return 0;

  const r28 = await reportOf(db, slug, 28);
  if (!r28 || r28.google?.status !== "ok") return 0;

  const cfg = await readConfig(db, tid);
  const tg = cfg.channels.telegram;
  const chats = tg.on && cfg.events.seo_report !== false && tg.events.seo_report !== false && process.env.TELEGRAM_BOT_TOKEN ? tg.recipients.map((x) => x.to) : [];
  const panel = `${origin}/admin/seo/mejorar`;
  let sent = 0;

  /** Reserva el aviso (una sola vez) y lo manda. Sin chats de Telegram no se reserva: sale cuando los configuren. */
  async function notify(kind: string, key: string, text: string, url = panel): Promise<void> {
    if (!chats.length) return;
    const { data: claimed, error } = await db.from("seo_notices").insert({ tenant_id: tid, kind, key }).select("id").maybeSingle();
    if (error || !claimed) return;
    let ok = 0;
    const button = url.startsWith("https://") ? { reply_markup: { inline_keyboard: [[{ text: "Ver en el panel", url }]] } } : {};
    for (const chat of chats) {
      const { json } = await telegram("sendMessage", { chat_id: chat, text: url.startsWith("https://") ? text : `${text}\n\n${url}`, ...button }).catch(() => ({ json: { ok: false } as Record<string, unknown> }));
      if (json.ok) ok++;
    }
    sent += ok;
    await db.from("seo_notices").update({ sent: ok, detail: text.slice(0, 500) }).eq("id", claimed.id);
  }

  // 1. Prueba de Pro: la tienda despegó en Google.
  const r = a.rules;
  if (a.plan === "free" && !a.previewFree && !a.trialUntil && r.trialImpressions > 0 && r28.totals.impressions >= r.trialImpressions) {
    const until = day(today, r.trialDays);
    const { data: upd } = await db.from("tenant_accounts").update({ seo_trial_until: until }).eq("tenant_id", tid).is("seo_trial_until", null).select("tenant_id");
    if (upd?.length) {
      a = { ...a, trialUntil: until, effective: "pro", can: r.pro };
      await notify(
        "trial",
        today,
        `🎉 ¡Tu tienda despegó en Google! En 28 días te mostró ${fmtInt(r28.totals.impressions)} veces.\n\nTe regalamos ${r.trialDays} días de Pro en Inteligencia SEO, hasta el ${fmtDay(until, true)}: todas tus búsquedas, todas las oportunidades con qué hacer y el informe semanal. Después vuelves a Free, sin cobro.`,
      );
    }
  }
  if (inTrial(a, today) && a.trialUntil && daysBetween(today, a.trialUntil) === 2) {
    await notify("trial_end", a.trialUntil, `⏳ Tu prueba de Pro en Inteligencia SEO termina el ${fmtDay(a.trialUntil, true)}. Para seguir viendo todas tus oportunidades en Google y recibir el informe semanal, pasa a Pro.`, `${origin}/admin/ajustes#suscripcion`);
  }

  const free = a.effective === "free";

  // 2. Momento feliz: Google muestra por primera vez una palabra clave (todos los planes).
  const fresh = r28.keywords.filter((k) => k.active && !k.is_brand && k.impressions > 0 && k.first_day && k.first_day >= day(r28.to, -6)).slice(0, 3);
  for (const k of fresh) {
    await notify(
      "first_seen",
      k.id,
      free
        ? `🎉 ¡Google ya te muestra cuando buscan «${k.phrase}»!\n\nMira en qué posición estás y qué hacer para subir con Pro.`
        : `🎉 ¡Google ya te muestra cuando buscan «${k.phrase}»! Posición media ${fmtPos(k.position)}, ${fmtInt(k.impressions)} veces en 28 días.`,
    );
  }

  // 3. Alertas (Pro y Deluxe).
  if (a.can.alerts) {
    const min = r.minImpressions;
    for (const k of r28.keywords) {
      if (!k.active || k.position == null || k.position > 10 || k.impressions < min / 2) continue;
      // Solo si antes estaba fuera del top 10 (sin datos previos no es «entrar», es aparecer).
      if (k.prev_position == null || k.prev_position <= 10) continue;
      if (fresh.some((f) => f.id === k.id)) continue; // ya va en el «momento feliz»
      await notify("top10", `${k.id}:${today.slice(0, 7)}`, `🚀 «${k.phrase}» entró al top 10 de Google: posición media ${fmtPos(k.position)}${k.prev_position != null ? ` (antes ${fmtPos(k.prev_position)})` : ""}.`);
    }
    const drop = seoInsights(r28, r).find((i) => i.kind === "drop");
    if (drop) await notify("drop", day(today, -((weekday(today) + 6) % 7)), `📉 ${drop.title}\n\n${drop.fact}\n\n${drop.why}\n\nQué hacer: ${drop.action}`);
  }

  // 4. Informe: semanal los lunes (Pro y Deluxe) o mensual el día 1 (Free).
  const bundle = await getTenantBundle().catch(() => null);
  const score = bundle ? seoAudit(bundle, true).score : null;
  if (a.can.report === "weekly" && weekday(today) === 1) {
    const w = await reportOf(db, slug, 7);
    if (w) {
      const tt = w.totals;
      const top = [...w.queries].sort((x, y) => y.clicks - x.clicks || y.impressions - x.impressions)[0];
      const fresh7 = w.queries.filter((q) => q.first_day && q.first_day >= w.from);
      const kws = w.keywords.filter((k) => k.active);
      const top10 = kws.filter((k) => k.position != null && k.position <= 10).length;
      const todo = seoInsights(r28, r).slice(0, 3);
      // Deluxe: ventas desde Google de la semana (GA4, migración 0039).
      let salesLine = "";
      if (a.can.sales) {
        const sr = await db.rpc("seo_sales", { tenant_slug: slug, n_days: 7 });
        const sv = sr.error ? null : salesFrom(sr.data);
        if (sv?.ga?.until && sv.totals.sessions > 0) {
          const o = sv.totals.orders + sv.totals.whatsapp;
          salesLine = `• Desde Google: ${fmtInt(sv.totals.sessions)} visitas, ${fmtInt(o)} ${o === 1 ? "pedido o consulta" : "pedidos o consultas"}${sv.totals.revenue > 0 ? ` y ${fmtSoles(sv.totals.revenue)} en ventas` : ""}`;
        }
      }
      const lines = [
        `📊 Tu semana en Google · ${brand}`,
        `Del ${fmtDay(w.from)} al ${fmtDay(w.to)}:`,
        `• Google te mostró ${fmtInt(tt.impressions)} veces${dl(delta(tt.impressions, tt.prev_impressions))}`,
        `• ${fmtInt(tt.clicks)} ${tt.clicks === 1 ? "persona entró" : "personas entraron"} desde Google${dl(delta(tt.clicks, tt.prev_clicks))}`,
        tt.position != null ? `• Posición media ${fmtPos(tt.position)}${dl(posDelta(tt.position, tt.prev_position))}` : "",
        top && top.clicks > 0 ? `• La búsqueda que más te trajo: «${top.query}» (${fmtInt(top.clicks)} clics)` : "",
        fresh7.length ? `• ${fresh7.length} ${fresh7.length === 1 ? "búsqueda nueva" : "búsquedas nuevas"}: ${fresh7.slice(0, 3).map((q) => `«${q.query}»`).join(", ")}` : "",
        kws.length ? `• Tus palabras clave en el top 10: ${top10} de ${kws.length}` : "",
        salesLine,
        todo.length ? `\nQué hacer esta semana:\n${todo.map((i, n) => `${n + 1}. ${i.title}`).join("\n")}` : "",
        score != null ? `\nPuntaje SEO de tu tienda: ${score}/100` : "",
      ].filter(Boolean);
      await notify("weekly", today, lines.join("\n"));
    }
  } else if (a.can.report === "monthly" && today.slice(8, 10) === "01") {
    const tt = r28.totals;
    const opps = seoInsights(r28, r);
    const lines = [
      `📈 Tu tienda en Google · ${brand}`,
      `En los últimos 28 días Google te mostró ${fmtInt(tt.impressions)} veces${dl(delta(tt.impressions, tt.prev_impressions))} y ${fmtInt(tt.clicks)} ${tt.clicks === 1 ? "persona entró" : "personas entraron"} a tu tienda.`,
      score != null ? `Tu puntaje SEO: ${score}/100.` : "",
      opps.length ? `\nEncontramos ${opps.length} ${opps.length === 1 ? "oportunidad" : "oportunidades"} para crecer.${a.can.opportunities ? ` La primera: ${opps[0].title}.` : ""}\nMíralas todas, con qué hacer en cada una, con Pro.` : "\nCon Pro recibes este informe cada semana, con qué hacer para crecer.",
    ].filter(Boolean);
    await notify("monthly", today.slice(0, 7), lines.join("\n"));
  }
  return sent;
}
