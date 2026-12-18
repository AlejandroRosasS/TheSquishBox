import { NextResponse, type NextRequest } from "next/server";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { dispatchAlerts } from "@/lib/alerts/dispatch";
import { siteOrigin } from "@/lib/alerts/origin";
import { sendReviewEmails } from "@/lib/reviewEmails";
import { sendAppointmentEmails } from "@/lib/appointmentEmails";
import { sendGaPurchases, sendGaRefunds } from "@/lib/gaPurchase";
import { ensureWebhook } from "@/lib/telegram/bot";
import { sendAppointmentDigest } from "@/lib/appointmentDigest";
import { sendSeoDigest } from "@/lib/seo/digest";
import { sendAiWeekly } from "@/lib/ai/weekly";

/** Una vez por instancia: confirma que el bot de Telegram apunta a este despliegue (para /citas, /vta…). */
let webhookChecked = false;

export const maxDuration = 60;

/**
 * POST: lo llama la tienda apenas se guarda un pedido, y el panel al recargar pedidos. También manda a Analytics
 * las compras con pago ya confirmado (cada una una sola vez). No necesita sesión:
 * solo envía avisos que ya están en la cola (los crea la base al guardar el pedido), así que no se puede abusar
 * para mandar mensajes nuevos.
 */
export async function POST(req: NextRequest) {
  if (!serviceConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  try {
    const db = serviceClient();
    const r = await dispatchAlerts(db, siteOrigin(req), 8_000);
    // Compras con pago confirmado → Google Analytics. Un problema aquí no afecta los avisos.
    const ga = await sendGaPurchases(db, 5).catch(() => ({ sent: 0, failed: 0 }));
    // Confirmación de una cita recién reservada (sin esperar al cron).
    const appts = await sendAppointmentEmails(db, siteOrigin(req)).catch(() => ({ sent: 0, failed: 0 }));
    return NextResponse.json({ ok: true, ...r, gaPurchases: ga, appointmentEmails: appts });
  } catch (e) {
    return NextResponse.json({ ok: false, message: e instanceof Error ? e.message : "" }, { status: 500 });
  }
}

/** GET: cron (cada minuto desde Supabase, ver docs/ALERTAS.md). Pide `Authorization: Bearer <CRON_SECRET>`. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!serviceConfigured()) return NextResponse.json({ ok: false, message: "Falta SUPABASE_SECRET_KEY." }, { status: 503 });
  try {
    const db = serviceClient();
    if (!webhookChecked && process.env.TELEGRAM_BOT_TOKEN) {
      // Los chats vinculados antes del webhook solo recibían avisos: sin esto el bot no lee comandos.
      webhookChecked = true;
      await ensureWebhook(siteOrigin(req)).catch((e) => console.error("telegram setWebhook", e));
    }
    const r = await dispatchAlerts(db, siteOrigin(req), 40_000);
    // Correos pidiendo reseña (a los 3 días de entregado). Un problema aquí no afecta los avisos de pedidos.
    const reviews = await sendReviewEmails(db, siteOrigin(req)).catch(() => ({ sent: 0, failed: 0 }));
    // Horas separadas con tarjeta que no se pagaron en 30 minutos: se liberan (migración 0034; sin ella no hace nada).
    const expired = await db.rpc("expire_unpaid_appointments").then((x) => (x.error ? 0 : Number(x.data) || 0), () => 0);
    // Correos de citas: confirmación, recordatorio del día anterior y cancelación por el equipo.
    const appts = await sendAppointmentEmails(db, siteOrigin(req)).catch(() => ({ sent: 0, failed: 0 }));
    // Resumen de las citas del día (una vez por la mañana).
    const digest = await sendAppointmentDigest(db, siteOrigin(req)).catch((e) => (console.error("appt digest", e), 0));
    // Inteligencia SEO por Telegram: prueba de Pro, informes y alertas (una vez al día).
    const seo = await sendSeoDigest(db, siteOrigin(req)).catch((e) => (console.error("seo digest", e), 0));
    // «Tu semana con IA» (lunes 8:00, solo si la marca lo prendió): pide el informe a la Batch API y lo envía al terminar.
    const aiWeekly = await sendAiWeekly(db, siteOrigin(req)).catch((e) => (console.error("ai weekly", e), 0));
    const ga = await sendGaPurchases(db).catch(() => ({ sent: 0, failed: 0 }));
    // Cancelados o devueltos después de contarse como compra → devolución en Analytics.
    const refunds = await sendGaRefunds(db).catch(() => ({ sent: 0, failed: 0 }));
    return NextResponse.json({ ok: true, ...r, reviewEmails: reviews, appointmentEmails: appts, appointmentDigest: digest, seoDigest: seo, aiWeekly, expiredHolds: expired, gaPurchases: ga, gaRefunds: refunds });
  } catch (e) {
    return NextResponse.json({ ok: false, message: e instanceof Error ? e.message : "" }, { status: 500 });
  }
}
