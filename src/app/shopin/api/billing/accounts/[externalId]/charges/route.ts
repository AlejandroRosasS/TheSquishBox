import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { authenticate, chargeAccount, checkChargeInput, enabledCurrencies, findAccount, productName, validExternalId } from "@/lib/billing/hub";

type Ctx = { params: Promise<{ externalId: string }> };

/**
 * Hub de cobros · cobra a la tarjeta guardada de la cuenta y, si se aprueba, deja su comprobante pendiente
 * en la misma cola que Shopin (Shopin › Comprobantes).
 * Cuerpo: { kind: start|upgrade|renewal, plan, periodStart, periodEnd, amount (total con IGV), currency? (PEN por defecto;
 *   USD solo si GET config la declara), description? }
 * Respuesta: status paid | declined | unknown (por confirmar: NO reintentar) | open (ya hay uno por confirmar).
 */
export async function POST(req: NextRequest, { params }: Ctx) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const a = await authenticate(req);
  if (!a.ok) return a.res;
  const { externalId } = await params;
  if (!validExternalId(externalId)) return NextResponse.json({ ok: false, message: "Id no válido." }, { status: 400 });
  const input = checkChargeInput(a.body, await enabledCurrencies(a.db));
  if (typeof input === "string") return NextResponse.json({ ok: false, message: input }, { status: 400 });
  const acct = await findAccount(a.db, a.product, externalId);
  if (!acct) return NextResponse.json({ ok: false, message: "No existe la cuenta." }, { status: 404 });
  const r = await chargeAccount(a.db, a.product, acct, input, await productName(a.db, a.product));
  const http = r.status === "paid" ? 200 : r.status === "declined" ? 402 : r.status === "error" ? 400 : 202;
  return NextResponse.json({ ok: r.status === "paid", ...r }, { status: http });
}
