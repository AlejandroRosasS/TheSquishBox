import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { settleCharge } from "@/lib/billing/server";

/**
 * Webhook de la cuenta Culqi de la EMPRESA (cobro de planes de Shopin y de los productos del hub: canal <producto>-plan),
 * https://<shopin>/shopin/culqi/webhook,
 * evento charge.creation.succeeded en CulqiPanel › Eventos.
 *
 * Culqi no firma los eventos: del cuerpo solo se toma el id del cargo y se vuelve a consultar a Culqi con
 * la llave secreta de la empresa. Es la segunda vía de confirmación del cobro: si la respuesta original se
 * perdió (timeout), el intento se completa aquí. Las dos vías terminan en el mismo registro y comprobante.
 */
export async function POST(req: NextRequest) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  if (!serviceConfigured()) return NextResponse.json({ ok: false }, { status: 503 });
  const evt = (await req.json().catch(() => null)) as { type?: string; data?: unknown } | null;
  if (!evt?.type) return NextResponse.json({ ok: false }, { status: 400 });
  let data: Record<string, unknown> = {};
  try {
    data = (typeof evt.data === "string" ? JSON.parse(evt.data) : evt.data ?? {}) as Record<string, unknown>;
  } catch {
    return NextResponse.json({ ok: false }, { status: 400 });
  }
  const chargeId = String(data.object === "charge" ? data.id ?? "" : data.charge_id ?? "");
  // 200 para que Culqi no reintente eventos que no son cargos (o que no son de planes).
  if (!chargeId.startsWith("chr_") || evt.type !== "charge.creation.succeeded") return NextResponse.json({ ok: true, ignored: evt.type });
  const r = await settleCharge(serviceClient(), chargeId);
  if (!r.ok) {
    console.warn(`[cobros-webhook] ${chargeId}: ${r.message}`);
    return NextResponse.json({ ok: true, ignored: r.message });
  }
  console.info(`[cobros-webhook] ${chargeId}: comprobante ${r.paid.invoice_id}${r.paid.transitioned ? " (confirmado por webhook)" : " (ya estaba)"}`);
  return NextResponse.json({ ok: true });
}
