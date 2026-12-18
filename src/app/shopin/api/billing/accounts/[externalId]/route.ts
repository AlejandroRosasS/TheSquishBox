import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { accountStatus, authenticate, findAccount, publicAccount, upsertAccount, validExternalId, type AccountInput } from "@/lib/billing/hub";

type Ctx = { params: Promise<{ externalId: string }> };

/** Hub de cobros · estado de la cuenta de un cliente del producto: datos, cobros y comprobantes. */
export async function GET(req: NextRequest, { params }: Ctx) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const a = await authenticate(req);
  if (!a.ok) return a.res;
  const { externalId } = await params;
  if (!validExternalId(externalId)) return NextResponse.json({ ok: false, message: "Id no válido." }, { status: 400 });
  const acct = await findAccount(a.db, a.product, externalId);
  if (!acct) return NextResponse.json({ ok: false, message: "No existe la cuenta." }, { status: 404 });
  return NextResponse.json({ ok: true, ...(await accountStatus(a.db, acct)) });
}

/** Hub de cobros · crea o actualiza la cuenta (nombre, correo y datos del comprobante). */
export async function PUT(req: NextRequest, { params }: Ctx) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const a = await authenticate(req);
  if (!a.ok) return a.res;
  const { externalId } = await params;
  if (!validExternalId(externalId)) return NextResponse.json({ ok: false, message: "Id no válido." }, { status: 400 });
  const r = await upsertAccount(a.db, a.product, externalId, (a.body ?? {}) as AccountInput);
  if (!r.ok) return NextResponse.json(r, { status: 400 });
  return NextResponse.json({ ok: true, account: publicAccount(r.account) });
}
