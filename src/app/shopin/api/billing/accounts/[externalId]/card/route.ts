import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { authenticate, findAccount, publicAccount, saveAccountCard, validExternalId } from "@/lib/billing/hub";
import type { Payer } from "@/lib/billing/culqi";

type Ctx = { params: Promise<{ externalId: string }> };

/**
 * Hub de cobros · guarda la tarjeta de la cuenta con el token de Culqi Checkout (abierto con la llave pública).
 * Cuerpo: { token, payer: { email, firstName, lastName, phone, address }, authentication3DS? }
 */
export async function POST(req: NextRequest, { params }: Ctx) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const a = await authenticate(req);
  if (!a.ok) return a.res;
  const { externalId } = await params;
  if (!validExternalId(externalId)) return NextResponse.json({ ok: false, message: "Id no válido." }, { status: 400 });
  const acct = await findAccount(a.db, a.product, externalId);
  if (!acct) return NextResponse.json({ ok: false, message: "Primero crea la cuenta." }, { status: 404 });
  const b = (a.body ?? {}) as { token?: unknown; payer?: Partial<Payer>; authentication3DS?: unknown };
  const p = b.payer ?? {};
  const payer: Payer = {
    email: String(p.email ?? "").trim().toLowerCase(),
    firstName: String(p.firstName ?? acct.name ?? ""),
    lastName: String(p.lastName ?? ""),
    phone: String(p.phone ?? ""),
    address: String(p.address ?? acct.receipt_address ?? ""),
  };
  const auth3DS = b.authentication3DS && typeof b.authentication3DS === "object" ? (b.authentication3DS as Record<string, unknown>) : undefined;
  const r = await saveAccountCard(a.db, acct, String(b.token ?? ""), payer, auth3DS);
  if (!r.ok) return NextResponse.json(r, { status: r.review ? 409 : 400 });
  return NextResponse.json({ ok: true, account: publicAccount(r.account) });
}
