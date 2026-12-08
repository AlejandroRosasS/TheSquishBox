import type { SupabaseClient } from "@supabase/supabase-js";
import { getTenantBundle, tenantSlug } from "@/lib/tenant";
import { absoluteUrl } from "@/lib/seo";
import { sendTeamEmail, teamEmailReady } from "@/lib/team/email";
import { storeMailLook } from "@/lib/mail/look";
import { fullAddress, publicLocales } from "@/lib/locales";
import { APPOINTMENT_ROUTE, MODALITY_LABEL, fmtMinutes, fmtWhen, type Modality } from "@/lib/agendas";
import { partyCode } from "@/lib/db/orders";

const HOUR = 3_600_000;
const PER_RUN = 15;

type Row = {
  id: string;
  token: string;
  status: string;
  type_name: string;
  minutes: number;
  starts_at: string;
  created_at: string;
  customer: { name?: string; email?: string };
  cancelled_by: string | null;
  booked_email_at: string | null;
  confirmed_email_at: string | null;
  reminder_email_at: string | null;
  cancel_email_at: string | null;
  deposit?: number | string | null;
  pay_status?: string | null;
  pay_method?: string | null;
  agendas: { name: string; modality: string; local_id: string | null; video_link: string } | null;
  orders: { number: number } | null;
};

/**
 * Correos al cliente de sus citas (migración 0033), solo para la marca de este despliegue:
 * - reserva recibida (si el equipo la confirma a mano),
 * - cita confirmada (al reservar con confirmación automática, o cuando el equipo la confirma), con el link de la videollamada,
 * - recordatorio el día anterior (si se reservó con más de un día de anticipación),
 * - cancelación, si la cancela el equipo.
 * Cada uno una sola vez (columnas *_email_at). Lo llaman la tienda al reservar y el cron de alertas.
 */
export async function sendAppointmentEmails(db: SupabaseClient, origin: string): Promise<{ sent: number; failed: number }> {
  const out = { sent: 0, failed: 0 };
  if (!teamEmailReady()) return out;
  let look: ReturnType<typeof storeMailLook> | undefined;
  const { data: t } = await db.from("tenants").select("id").eq("slug", tenantSlug()).maybeSingle();
  if (!t) return out;
  const now = Date.now();
  const query = (extra: string) =>
    db
      .from("appointments")
      .select("id, token, status, type_name, minutes, starts_at, created_at, customer, cancelled_by, booked_email_at, confirmed_email_at, reminder_email_at, cancel_email_at, agendas(name, modality, local_id, video_link), orders(number)" + extra)
      .eq("tenant_id", t.id)
      .in("status", ["pending", "confirmed", "cancelled"])
      .gt("starts_at", new Date(now).toISOString())
      .order("starts_at")
      .limit(200);
  let { data, error } = await query(", deposit, pay_status, pay_method");
  // Sin la migración 0034 no existen las columnas del adelanto.
  if (error && /deposit|pay_status|pay_method/i.test(error.message)) ({ data, error } = await query(""));
  // Sin la migración 0033 la consulta falla: no hay citas.
  if (error || !data?.length) return out;

  type Job = { row: Row; kind: "booked" | "confirmed" | "reminder" | "cancel" };
  const jobs: Job[] = [];
  for (const row of data as unknown as Row[]) {
    if (!/^\S+@\S+\.\S+$/.test(row.customer?.email ?? "")) continue;
    const start = Date.parse(row.starts_at);
    const payDue = Number(row.deposit) > 0 && row.pay_status === "pending";
    // Con tarjeta, el cliente paga al toque (o la hora se libera en 30 minutos): solo va el correo de confirmación.
    if (row.status === "pending" && !row.booked_email_at && !(payDue && row.pay_method === "tarjeta")) jobs.push({ row, kind: "booked" });
    else if (row.status === "confirmed" && !row.confirmed_email_at) jobs.push({ row, kind: "confirmed" });
    else if (
      row.status === "confirmed" && !row.reminder_email_at && start - now <= 24 * HOUR && start - now > HOUR &&
      start - Date.parse(row.confirmed_email_at ?? row.created_at) > 24 * HOUR
    ) jobs.push({ row, kind: "reminder" });
    else if (row.status === "cancelled" && row.cancelled_by === "equipo" && !row.cancel_email_at) jobs.push({ row, kind: "cancel" });
  }
  if (!jobs.length) return out;

  const bundle = await getTenantBundle();
  const brand = bundle.tenant.name;
  const locales = publicLocales(bundle.tenant);
  for (const { row, kind } of jobs.slice(0, PER_RUN)) {
    try {
      const ag = row.agendas;
      const modality = (ag?.modality ?? "presencial") as Modality;
      const local = ag?.local_id ? locales.find((l) => l.id === ag.local_id) : undefined;
      const where = modality === "presencial" ? (local ? `${local.name}: ${fullAddress(local)}` : MODALITY_LABEL.presencial) : MODALITY_LABEL[modality];
      const code = row.orders ? partyCode(row.orders.number, { kind: "appointment" }) : "";
      const when = fmtWhen(row.starts_at);
      const nombre = (row.customer.name ?? "").trim().split(/\s+/)[0];
      const url = absoluteUrl(bundle.tenant.domain, `${APPOINTMENT_ROUTE}/${row.token}`) ?? `${origin}${APPOINTMENT_ROUTE}/${row.token}`;
      const detail = [`Cuándo: ${when} (hora de Lima)`, `${row.type_name}${row.minutes ? ` · ${fmtMinutes(row.minutes)}` : ""}`, `Dónde: ${where}`];
      const video = modality === "video" && ag?.video_link ? [`Link de la videollamada: ${ag.video_link}`] : [];
      const payDue = Number(row.deposit) > 0 && row.pay_status === "pending";
      const yape = bundle.tenant.payments.methods.includes("yape") ? bundle.tenant.payments.yape : undefined;
      const deposit = `S/ ${Number(row.deposit).toFixed(2)}`;
      const mail =
        kind === "booked" && payDue
          ? {
              subject: `Separamos tu hora: falta el adelanto${code ? ` · ${code}` : ""} · ${brand}`,
              lines: [
                `Hola ${nombre}, separamos tu hora. Para confirmar la cita falta el adelanto de ${deposit}.`,
                yape?.phone ? `Yapea ${deposit} al ${yape.phone}${yape.holder ? ` (${yape.holder})` : ""} y mándanos la captura por WhatsApp. También puedes pagar desde el link de tu cita.` : "Paga el adelanto desde el link de tu cita.",
                ...detail,
              ],
              field: "booked_email_at",
            }
          : kind === "booked"
          ? { subject: `Recibimos tu reserva${code ? ` ${code}` : ""} · ${brand}`, lines: [`Hola ${nombre}, recibimos tu reserva. Te confirmamos la hora lo antes posible.`, ...detail], field: "booked_email_at" }
          : kind === "confirmed"
            ? { subject: `Tu cita está confirmada: ${when}`, lines: [`Hola ${nombre}, tu cita${code ? ` ${code}` : ""} con ${brand} está confirmada.`, ...detail, ...video], field: "confirmed_email_at" }
            : kind === "reminder"
              ? { subject: `Recordatorio: tu cita es mañana · ${brand}`, lines: [`Hola ${nombre}, te recordamos tu cita con ${brand}.`, ...detail, ...video], field: "reminder_email_at" }
              : { subject: `Tu cita del ${when} fue cancelada · ${brand}`, lines: [`Hola ${nombre}, tuvimos que cancelar tu cita${code ? ` ${code}` : ""}. Disculpa las molestias: escríbenos para buscar otra hora.`, ...detail], field: "cancel_email_at" };
      const r = await sendTeamEmail(
        {
          to: row.customer.email as string,
          brand,
          look: await (look ??= storeMailLook(origin)),
          subject: mail.subject,
          lines: mail.lines,
          button: kind === "cancel" ? "Ver la cita" : kind === "booked" && payDue ? "Pagar o ver mi cita" : "Ver o cancelar mi cita",
          url,
          foot: `Te escribimos porque reservaste una cita con ${brand}.`,
        },
        `appt-${kind}-${row.id}`,
      );
      if (r.ok) {
        out.sent++;
        const stamp = new Date().toISOString();
        await db.from("appointments").update({ [mail.field]: stamp, ...(kind === "confirmed" && !row.booked_email_at ? { booked_email_at: stamp } : {}) }).eq("id", row.id);
      } else out.failed++;
    } catch {
      out.failed++;
    }
  }
  return out;
}
