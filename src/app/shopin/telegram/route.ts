import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { telegram } from "@/lib/alerts/channels";
import { webhookSecret, type TgChat } from "@/lib/telegram/bot";
import { linkShopinChat, peopleOfChat } from "@/lib/shopin/avisos/telegram";
import { migrateShopinChat } from "@/lib/shopin/avisos/people";
import { pendingText } from "@/lib/shopin/avisos/engine";

/**
 * Webhook del bot de Shopin (solo en el despliegue de Shopin). Telegram firma cada llamada con
 * `X-Telegram-Bot-Api-Secret-Token` (sale del token del bot, ver webhookSecret).
 * - /start <código>: vincula el chat o grupo a un usuario de Shopin.
 * - /pendientes: lo abierto ahora y lo que falta en el lanzamiento de las marcas.
 */
export const maxDuration = 60;

type Message = { chat: TgChat; text?: string; migrate_to_chat_id?: number; migrate_from_chat_id?: number };

const send = (chatId: number, text: string, extra: Record<string, unknown> = {}) => telegram("sendMessage", { chat_id: chatId, text, ...extra });

export async function POST(req: NextRequest) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  if (!process.env.TELEGRAM_BOT_TOKEN || req.headers.get("x-telegram-bot-api-secret-token") !== webhookSecret()) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }
  if (!serviceConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  const update = (await req.json().catch(() => ({}))) as { message?: Message };
  const m = update.message;
  if (!m) return NextResponse.json({ ok: true });
  try {
    await onMessage(m, req.nextUrl.origin);
  } catch (e) {
    // Siempre 200: si no, Telegram reintenta el mismo mensaje una y otra vez.
    console.error("shopin telegram", e);
    await send(m.chat.id, "Algo falló de mi lado. Inténtalo de nuevo en un momento o mira Shopin.").catch(() => {});
  }
  return NextResponse.json({ ok: true });
}

async function onMessage(m: Message, origin: string) {
  const db = serviceClient();
  if (m.migrate_to_chat_id) return void (await migrateShopinChat(db, String(m.chat.id), String(m.migrate_to_chat_id)));
  if (m.migrate_from_chat_id) return void (await migrateShopinChat(db, String(m.migrate_from_chat_id), String(m.chat.id)));
  const cmd = (m.text ?? "").trim().match(/^\/(\w+)(?:@\w+)?(?:\s+([\s\S]*))?$/);
  if (!cmd) return;

  if (cmd[1] === "start" && cmd[2]?.trim()) {
    if (!(await linkShopinChat(db, cmd[2].trim(), m.chat))) await send(m.chat.id, "Ese link ya venció. Genera otro en Shopin › Avisos › Vincular Telegram.");
    return;
  }

  const people = await peopleOfChat(db, m.chat.id);
  if (!people.length) {
    // Un chat sin vincular no ve nada de la plataforma.
    await send(m.chat.id, "Este chat no está vinculado a Shopin. Vincúlalo en Shopin › Avisos › Vincular Telegram.");
    return;
  }

  if (cmd[1].toLowerCase() === "pendientes") {
    await send(m.chat.id, "Revisando…");
    // Si el chat es de varios usuarios, se muestra todo lo abierto.
    const t = await pendingText(people.length === 1 ? people[0] : null, { daily: false });
    await send(m.chat.id, [t.title, "", ...t.lines].join("\n").slice(0, 4000), { reply_markup: { inline_keyboard: [[{ text: "Abrir Shopin", url: `${origin}/shopin/avisos` }]] } });
    return;
  }

  await send(m.chat.id, "Hola. Te aviso lo que necesita atención en Shopin.\n\n/pendientes: lo que está abierto ahora y lo que falta en el lanzamiento de las marcas.\n\nQué avisos recibes se cambia en Shopin › Avisos.");
}
