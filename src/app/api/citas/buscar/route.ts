import { NextResponse, type NextRequest } from "next/server";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { siteOrigin } from "@/lib/alerts/origin";
import { sendMyAppointments } from "@/lib/appointmentLookup";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
/** Freno simple por IP (por instancia): 5 búsquedas cada 10 minutos. */
const WINDOW = 600_000;
const hits = new Map<string, number[]>();

/**
 * «¿Ya tienes una cita?»: recibe un correo y, si tiene citas en esta marca, se las manda por correo.
 * Siempre responde lo mismo, haya o no citas, para no revelar quién reservó.
 */
export async function POST(req: NextRequest) {
  const body = (await req.json().catch(() => ({}))) as { email?: unknown; web?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  if (!EMAIL.test(email) || email.length > 200) return NextResponse.json({ ok: false, message: "Revisa tu correo." }, { status: 400 });
  // Campo trampa: los bots lo llenan, las personas no lo ven.
  if (body.web) return NextResponse.json({ ok: true });
  if (!serviceConfigured()) return NextResponse.json({ ok: false, message: "No pudimos buscar tus citas ahora." }, { status: 503 });

  const ip = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "?";
  const now = Date.now();
  const recent = (hits.get(ip) ?? []).filter((t) => now - t < WINDOW);
  if (recent.length >= 5) return NextResponse.json({ ok: false, message: "Ya hiciste varias búsquedas. Espera unos minutos." }, { status: 429 });
  hits.set(ip, [...recent, now]);
  if (hits.size > 5000) hits.clear();

  try {
    await sendMyAppointments(serviceClient(), email, siteOrigin(req));
  } catch {
    // Igual respondemos ok: el cliente no debe saber si hubo o no citas.
  }
  return NextResponse.json({ ok: true });
}
