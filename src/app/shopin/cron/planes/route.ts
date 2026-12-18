import { NextResponse, type NextRequest } from "next/server";
import { shopinMode } from "@/lib/shopin/mode";
import { serviceConfigured } from "@/lib/db/service";
import { reviewPlans } from "@/lib/shopin/planReview";
import { runBilling } from "@/lib/billing/server";
import { runServiceRenewals } from "@/lib/shopin/services";
import { rollIncludedWa } from "@/lib/whatsapp/server";
import { rollIncluded } from "@/lib/ai/billing";

/**
 * Revisión diaria de planes y cobros (vercel.json, 9:00 de Lima). Solo corre en el despliegue de Shopin;
 * en las tiendas responde 404. Vercel manda `Authorization: Bearer <CRON_SECRET>`.
 */
export const maxDuration = 300;

export async function GET(req: NextRequest) {
  if (!shopinMode()) return new NextResponse(null, { status: 404 });
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) return NextResponse.json({ ok: false }, { status: 401 });
  if (!serviceConfigured()) return NextResponse.json({ ok: false, error: "Falta SUPABASE_SECRET_KEY" }, { status: 500 });
  const lines = await reviewPlans();
  console.info(`[planes] ${lines.map((l) => `${l.slug}: ${l.actions.join(", ") || "sin cambios"}`).join(" | ")}`);
  // Después de la revisión (que aplica bajas y cambios programados): cobros vencidos, gracia y vuelta a Free.
  const billing = await runBilling();
  if (billing.length) console.info(`[cobros] ${billing.map((l) => `${l.slug}: ${l.line}`).join(" | ")}`);
  // Servicios adicionales mensuales o anuales vencidos (migración 0043).
  const services = await runServiceRenewals();
  if (services.length) console.info(`[servicios] ${services.map((l) => `#${l.order}: ${l.line}`).join(" | ")}`);
  // Asesor IA sin costo (pilotos): nuevo mes de créditos (migración 0046).
  const aiRolled = await rollIncluded().catch(() => 0);
  // Paquetes de WhatsApp sin costo (pilotos): nuevo mes de avisos (migración 0049).
  const waRolled = await rollIncludedWa().catch(() => 0);
  return NextResponse.json({ ok: true, lines, billing, services, aiRolled, waRolled });
}
