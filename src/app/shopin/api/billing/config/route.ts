import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { authenticate, checkoutConfig } from "@/lib/billing/hub";

/** Hub de cobros · llave PÚBLICA de Culqi de la empresa, para abrir Culqi Checkout en el producto. */
export async function GET(req: NextRequest) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const a = await authenticate(req);
  if (!a.ok) return a.res;
  const c = await checkoutConfig(a.db);
  if (!c.ok) return NextResponse.json(c, { status: 503 });
  return NextResponse.json(c);
}
