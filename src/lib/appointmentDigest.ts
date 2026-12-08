import type { SupabaseClient } from "@supabase/supabase-js";
import { tenantSlug } from "@/lib/tenant";
import { limaDate, limaTime, CITAS_ADMIN_ROUTE } from "@/lib/agendas";
import { readConfig } from "@/lib/alerts/server";
import { sendAlert, telegram } from "@/lib/alerts/channels";
import { citasMessage } from "@/lib/telegram/citas";

/** Hora (Lima) desde la que sale el resumen del día. */
export const DIGEST_HOUR = 7;

/**
 * Resumen diario de citas: cada mañana, desde las 7:00 de Lima, las citas del día de la marca de este
 * despliegue por Telegram (con botones para confirmar las pendientes) y por correo, a los destinatarios de
 * Notificaciones que tengan prendido «Resumen diario de citas». Una vez al día (marca en platform_settings
 * `appt_digest:<tenant>`); si ese día no hay citas, no manda nada. Lo llama el cron de alertas.
 */
export async function sendAppointmentDigest(db: SupabaseClient, origin: string, now: number = Date.now()): Promise<number> {
  if (Number(limaTime(now).slice(0, 2)) < DIGEST_HOUR) return 0;
  const today = limaDate(now);
  const { data: t } = await db.from("tenants").select("id, name").eq("slug", tenantSlug()).maybeSingle();
  if (!t) return 0;
  const key = `appt_digest:${t.id}`;
  const { data: mark } = await db.from("platform_settings").select("value").eq("key", key).maybeSingle();
  if ((mark?.value as { date?: string } | null)?.date === today) return 0;
  // Se marca antes de enviar: si dos llamadas del cron se cruzan, a lo más se repite una vez y no todo el día.
  const { error: markError } = await db.from("platform_settings").upsert({ key, value: { date: today }, updated_at: new Date().toISOString() });
  if (markError) return 0;

  const msg = await citasMessage(db, { id: t.id as string, name: t.name as string }, today);
  // Sin citas (o sin la migración 0033) no se manda nada.
  if (!msg.buttons.length && /No hay citas ese día|no están activadas/.test(msg.text)) return 0;

  const cfg = await readConfig(db, t.id as string);
  if (!cfg.events.appt_digest) return 0;
  const url = `${origin}${CITAS_ADMIN_ROUTE}`;
  let sent = 0;

  const tg = cfg.channels.telegram;
  if (tg.on && tg.events.appt_digest !== false && process.env.TELEGRAM_BOT_TOKEN) {
    const keyboard: Record<string, string>[][] = [...msg.buttons, ...(url.startsWith("https://") ? [[{ text: "Ver en el panel", url }]] : [])];
    for (const r of tg.recipients) {
      const { json } = await telegram("sendMessage", { chat_id: r.to, text: `☀️ Buenos días. ${msg.text}`, reply_markup: { inline_keyboard: keyboard } }).catch(() => ({ json: { ok: false } as Record<string, unknown> }));
      if (json.ok) sent++;
    }
  }

  const em = cfg.channels.email;
  if (em.on && em.events.appt_digest !== false) {
    const [title, ...rest] = msg.text.split("\n");
    const lines = rest.filter((l) => !l.startsWith("⏳ = por confirmar")).map((l) => l.replace(/^⏳ /, "Por confirmar · "));
    for (const r of em.recipients) {
      const res = await sendAlert("email", r.to, { title: `${title} · ${t.name}`, lines, oneLine: title, url }, t.name as string, `appt-digest-${t.id}-${today}-${r.to}`);
      if (res.ok) sent++;
    }
  }
  return sent;
}
