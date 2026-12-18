import { NextResponse, type NextRequest } from "next/server";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { tenantSlug } from "@/lib/tenant";
import { createCharge, culqiAccount, markPaid, toCents } from "@/lib/culqi/server";
import { orderCode, partyCode } from "@/lib/db/orders";
import { demoMode, isTestKey } from "@/lib/demo";

/**
 * Cobra un pedido de la tienda (o el adelanto de una cita, pedido R-) con el token de tarjeta que devolvió Culqi Checkout.
 * El monto sale del pedido en la base, nunca del navegador.
 * body: { orderId, token, authentication3DS? }
 */
export async function POST(req: NextRequest) {
  const fail = (message: string, status = 400, extra: Record<string, unknown> = {}) =>
    NextResponse.json({ ok: false, message, ...extra }, { status });

  if (!serviceConfigured()) return fail("El pago con tarjeta no está disponible en este momento.", 503);
  const body = (await req.json().catch(() => null)) as { orderId?: string; token?: string; deviceId?: string | null; authentication3DS?: Record<string, unknown> } | null;
  const orderId = body?.orderId ?? "";
  const token = body?.token ?? "";
  if (!/^[0-9a-f-]{36}$/i.test(orderId) || !/^tkn_(test|live)_[A-Za-z0-9]+$/.test(token)) return fail("Datos de pago incompletos.");

  const db = serviceClient();
  const slug = tenantSlug();
  const acct = await culqiAccount(db, slug);
  if (!acct?.enabled) return fail("El pago con tarjeta no está activo en esta tienda.", 409);
  // Tienda en demo: solo cobros de prueba de Culqi, nunca dinero real (ver src/lib/demo.ts).
  if (demoMode() && (acct.live || !isTestKey(acct.secretKey) || !token.startsWith("tkn_test_"))) {
    return fail("Esta tienda está en demostración: no se cobra con tarjeta.", 409);
  }

  const { data: o } = await db
    .from("orders")
    .select("id, number, kind, status, payment_method, payment_status, customer, delivery, party, total")
    .eq("id", orderId)
    .eq("tenant_id", acct.tenantId)
    .maybeSingle();
  const isAppt = o?.kind === "party" && (o.party as { kind?: string } | null)?.kind === "appointment";
  if (!o || (o.kind !== "store" && !isAppt)) return fail("No encontramos tu pedido.", 404);
  if (o.payment_status === "paid") return NextResponse.json({ ok: true, number: o.number });
  if (isAppt) {
    // Adelanto de una cita: se puede pagar con tarjeta aunque al reservar se haya elegido Yape,
    // mientras la cita siga en pie y, si se eligió tarjeta, dentro de los 30 minutos.
    const { data: ap } = await db.from("appointments").select("status, pay_status, pay_deadline, deposit").eq("order_id", o.id).maybeSingle();
    if (!ap || !["pending", "confirmed"].includes(ap.status) || Number(ap.deposit) <= 0 || Number(o.total) <= 0) return fail("Esta cita ya no se puede pagar.", 409);
    if (ap.pay_deadline && Date.parse(ap.pay_deadline) < Date.now()) return fail("Se venció el tiempo para pagar y la hora se liberó. Reserva otra vez.", 409);
  } else if (o.status === "cancelled" || o.payment_method !== "tarjeta") return fail("Este pedido ya no se puede pagar con tarjeta.", 409);
  if (o.status === "cancelled") return fail("Esta cita ya no se puede pagar.", 409);

  const c = (o.customer ?? {}) as Record<string, string>;
  const d = (o.delivery ?? {}) as Record<string, string>;
  const result = await createCharge(acct, {
    token,
    amountCents: toCents(o.total),
    email: c.email ?? "",
    description: isAppt ? `Tienda web · Adelanto de cita ${partyCode(o.number, { kind: "appointment" })}` : `Tienda web · Pedido ${orderCode(o.number)}`,
    // canal: "web" separa estos cobros de los que la marca haga con la misma cuenta en otros sitios.
    metadata: { canal: "web", tenant: slug, order_id: o.id, order_number: String(o.number) },
    customer: { name: c.name ?? "", phone: c.phone ?? "", address: [d.address, d.district].filter(Boolean).join(", ") },
    deviceId: typeof body?.deviceId === "string" && /^[0-9a-f-]{8,64}$/i.test(body.deviceId) ? body.deviceId : null,
    authentication3DS: body?.authentication3DS && typeof body.authentication3DS === "object" ? body.authentication3DS : undefined,
  });

  if (result.kind === "review") return NextResponse.json({ ok: false, review: true, amount: toCents(o.total), email: c.email ?? "" });

  if (result.kind === "declined") {
    await db.from("orders").update({ payment_status: "failed" }).eq("id", o.id).neq("payment_status", "paid");
    await db.from("order_events").insert({
      tenant_id: acct.tenantId, order_id: o.id, kind: "payment",
      text: `Pago con tarjeta rechazado (${result.code}). El cliente puede reintentar.`,
    });
    return fail(result.message, 402, { code: result.code });
  }

  const ok = await markPaid(db, acct, o.id, result.charge);
  if (!ok) return fail("Recibimos tu pago pero no pudimos confirmar el pedido. Escríbenos por WhatsApp con tu número de pedido.", 500);
  return NextResponse.json({ ok: true, number: o.number });
}
