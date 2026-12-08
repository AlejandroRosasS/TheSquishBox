import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { runAvisos } from "@/lib/shopin/avisos/engine";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { retryInvoiceNotices } from "@/lib/invoicing/server";

/**
 * Revisión de avisos de Shopin cada 15 minutos (vercel.json). Solo corre en el despliegue de Shopin;
 * en las tiendas responde 404. Vercel manda `Authorization: Bearer <CRON_SECRET>`.
 */
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!serviceConfigured()) return NextResponse.json({ ok: false, error: "Falta SUPABASE_SECRET_KEY" }, { status: 500 });
  // Comprobantes: reintenta los correos al contador que fallaron (no crea comprobantes ni toca reservas).
  const notices = await retryInvoiceNotices(serviceClient()).catch((e) => ({ sent: 0, failed: 0, error: e instanceof Error ? e.message : "error" }));
  if (notices.sent || notices.failed) console.info(`[comprobantes] avisos reenviados ${notices.sent}, fallidos ${notices.failed}`);
  try {
    const r = await runAvisos(req.nextUrl.origin);
    console.info(`[avisos] abiertos ${r.opened.length}, cerrados ${r.closed.length}, hechos ${r.events.length}, enviados ${r.sent}, fallidos ${r.failed}${r.digest ? ", resumen" : ""}${r.bootstrap ? ", primera corrida" : ""}`);
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    const error = e instanceof Error ? e.message : "error";
    console.error("[avisos]", error);
    return NextResponse.json({ ok: false, error }, { status: 500 });
  }
}
