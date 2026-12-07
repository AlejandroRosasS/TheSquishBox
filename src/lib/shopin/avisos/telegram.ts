import { randomBytes } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { telegram } from "@/lib/alerts/channels";
import { telegramBotName } from "@/lib/alerts/server";
import { chatLabel, webhookSecret, type TgChat } from "@/lib/telegram/bot";
import { SHOPIN_NAME } from "@/lib/shopin/mode";
import { loadPeople, loadPerson, savePrefs } from "./people";

/**
 * Bot de Shopin: un bot propio de la plataforma (TELEGRAM_BOT_TOKEN del proyecto de Vercel «shopin»),
 * distinto de los bots de las marcas. Recibe /start <código> (vincula el chat a un usuario de Shopin)
 * y /pendientes. Su webhook es /shopin/telegram.
 */

export const SHOPIN_WEBHOOK_PATH = "/shopin/telegram";

/** Apunta el bot a este despliegue (solo producción, para que una vista previa no se lo lleve). */
export async function ensureShopinWebhook(origin: string): Promise<void> {
  if (process.env.VERCEL_ENV && process.env.VERCEL_ENV !== "production") return;
  if (!origin.startsWith("https://")) return;
  const url = `${origin}${SHOPIN_WEBHOOK_PATH}`;
  const { json } = await telegram("getWebhookInfo", {});
  if ((json.result as { url?: string } | undefined)?.url === url) return;
  await telegram("setWebhook", { url, secret_token: webhookSecret(), allowed_updates: ["message"], drop_pending_updates: false });
}

export async function newLinkCode(db: SupabaseClient, userId: string): Promise<{ ok: true; code: string; chatUrl: string; groupUrl: string } | { ok: false; message: string }> {
  const bot = await telegramBotName();
  if (!bot) return { ok: false, message: "Falta el bot: crea uno en @BotFather y pon su token como TELEGRAM_BOT_TOKEN en el proyecto de Vercel de Shopin (luego Redeploy)." };
  const code = randomBytes(9).toString("base64url").replace(/[-_]/g, "x");
  await db.from("platform_tg_codes").delete().lt("created_at", new Date(Date.now() - 86_400_000).toISOString());
  const { error } = await db.from("platform_tg_codes").insert({ code, user_id: userId });
  if (error) return { ok: false, message: error.message };
  return { ok: true, code, chatUrl: `https://t.me/${bot}?start=${code}`, groupUrl: `https://t.me/${bot}?startgroup=${code}` };
}

/** /start <código>: agrega el chat a los destinatarios de Telegram del usuario y prende el canal. */
export async function linkShopinChat(db: SupabaseClient, code: string, chat: TgChat): Promise<boolean> {
  const { data: row } = await db.from("platform_tg_codes").select("user_id").eq("code", code).maybeSingle();
  if (!row) return false;
  const person = await loadPerson(db, row.user_id as string);
  if (!person) return false;
  const label = chatLabel(chat);
  const tg = person.prefs.channels.telegram;
  if (!tg.recipients.some((r) => r.to === String(chat.id))) tg.recipients.push({ to: String(chat.id), label });
  tg.on = true;
  await savePrefs(db, person.userId, person.prefs);
  await db.from("platform_tg_codes").update({ linked_label: label }).eq("code", code);
  await telegram("sendMessage", {
    chat_id: chat.id,
    text: `Listo. Aquí llegarán los avisos de ${SHOPIN_NAME} que elegiste (${person.email}).\n\nEscribe /pendientes cuando quieras ver lo que está abierto y lo que falta en el lanzamiento de las marcas. Lo que recibes se cambia en ${SHOPIN_NAME} › Avisos.`,
  });
  return true;
}

/** Usuarios de Shopin que tienen este chat como destinatario. */
export async function peopleOfChat(db: SupabaseClient, chatId: number) {
  return (await loadPeople(db)).filter((p) => p.prefs.channels.telegram.recipients.some((r) => r.to === String(chatId)));
}
