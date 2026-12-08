import { createHash } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTenantBundle, tenantSlug } from "@/lib/tenant";
import { absoluteUrl } from "@/lib/seo";
import { sendTeamEmail, teamEmailReady } from "@/lib/team/email";
import { storeMailLook } from "@/lib/mail/look";
import { APPOINTMENT_ROUTE, bookPath, fmtWhen } from "@/lib/agendas";
import { LOCALES_ROUTE } from "@/lib/locales";

const DAY = 86_400_000;
/** Citas pasadas que se incluyen en el correo. */
export const LOOKUP_PAST_DAYS = 90;

type Row = { token: string; status: string; type_name: string; starts_at: string };

/** Lo que ve el cliente de cada cita en el correo (sin cuentas: no hay otra forma de saberlo). */
function stateOf(r: Row, now: number): string {
  const future = Date.parse(r.starts_at) > now;
  if (r.status === "cancelled") return "Cancelada";
  if (r.status === "done") return "Atendida";
  if (r.status === "no_show") return "No asististe";
  if (r.status === "pending") return future ? "Por confirmar" : "Ya pasó";
  return future ? "Confirmada" : "Ya pasó";
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/**
 * «¿Ya tienes una cita?»: busca las citas de este correo en la marca de este despliegue (próximas y de los
 * últimos 90 días) y se las manda en un correo, cada una con su link. Si no hay ninguna, no manda nada:
 * así nadie puede usar el formulario para mandar correos a cualquiera ni saber quién tiene citas.
 * Devuelve cuántas citas encontró.
 */
export async function sendMyAppointments(db: SupabaseClient, email: string, origin: string): Promise<number> {
  if (!teamEmailReady()) return 0;
  const { data: t } = await db.from("tenants").select("id").eq("slug", tenantSlug()).maybeSingle();
  if (!t) return 0;
  const now = Date.now();
  // ilike sin comodines = igual sin importar mayúsculas.
  const pattern = email.replace(/[\\%_]/g, (c) => `\\${c}`);
  const { data, error } = await db
    .from("appointments")
    .select("token, status, type_name, starts_at")
    .eq("tenant_id", t.id)
    .ilike("customer->>email", pattern)
    .gte("starts_at", new Date(now - LOOKUP_PAST_DAYS * DAY).toISOString())
    .order("starts_at")
    .limit(30);
  if (error || !data?.length) return 0;
  const rows = data as Row[];

  const bundle = await getTenantBundle();
  const brand = bundle.tenant.name;
  const url = (path: string) => absoluteUrl(bundle.tenant.domain, path) ?? `${origin}${path}`;
  const upcoming = rows.filter((r) => Date.parse(r.starts_at) > now && (r.status === "pending" || r.status === "confirmed"));
  const others = rows.filter((r) => !upcoming.includes(r)).reverse();
  const link = (r: Row) => ({ label: `${cap(fmtWhen(r.starts_at))} · ${r.type_name || "Cita"} · ${stateOf(r, now)}`, url: url(`${APPOINTMENT_ROUTE}/${r.token}`) });

  const lines = [
    upcoming.length
      ? upcoming.length === 1 ? "Tienes 1 cita próxima con nosotros." : `Tienes ${upcoming.length} citas próximas con nosotros.`
      : "No tienes citas próximas con nosotros.",
    others.length ? `Abajo también están tus citas de los últimos ${LOOKUP_PAST_DAYS} días. Toca una para ver el detalle.` : "Toca la cita para ver el detalle, agregarla a tu calendario o cancelarla.",
  ];
  const agenda = bundle.agendas?.[0];
  const book = agenda ? bookPath(agenda) : LOCALES_ROUTE;
  const r = await sendTeamEmail(
    {
      to: email,
      brand,
      look: await storeMailLook(origin),
      subject: upcoming.length ? `Tus citas con ${brand}` : `No tienes citas próximas con ${brand}`,
      lines,
      links: [...upcoming, ...others].map(link),
      button: upcoming.length ? "Ver mi próxima cita" : "Reservar una cita",
      url: upcoming.length ? url(`${APPOINTMENT_ROUTE}/${upcoming[0].token}`) : url(book),
      foot: `Te escribimos porque pediste tus citas en la tienda de ${brand}. Si no fuiste tú, ignora este correo.`,
    },
    // Un mismo correo como máximo una vez cada 10 minutos (Resend descarta el repetido).
    `appt-lookup-${tenantSlug()}-${createHash("sha256").update(email).digest("hex").slice(0, 24)}-${Math.floor(now / 600_000)}`,
  );
  return r.ok ? rows.length : 0;
}
