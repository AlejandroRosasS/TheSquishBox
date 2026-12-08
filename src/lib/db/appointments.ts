import { publicClient } from "./public";
import { kickAlerts } from "./orders";
import type { AppointmentStatus, Busy, Modality } from "@/lib/agendas";

/**
 * Citas desde la tienda (sin sesión). La base revisa todo al reservar: horario, anticipación,
 * choques con otras citas y el tope del plan. Los mensajes de error de la base ya vienen en español.
 */

/** Horas ocupadas de una agenda entre dos instantes (sin datos de nadie). */
export async function fetchBusy(slug: string, agendaId: string, from: number, to: number): Promise<Busy[]> {
  const { data, error } = await publicClient().rpc("agenda_busy", {
    tenant_slug: slug, p_agenda: agendaId, p_from: new Date(from).toISOString(), p_to: new Date(to).toISOString(),
  });
  if (error) throw new Error(error.message);
  return ((data ?? []) as { starts_at: string; ends_at: string }[]).map((r) => ({ start: Date.parse(r.starts_at), end: Date.parse(r.ends_at) }));
}

export type BookInput = {
  agenda_id: string;
  type_id: string;
  starts_at: string;
  customer: { name: string; phone: string; email: string };
  note: string;
  product?: { id: string; name: string };
  consent: { data: true; marketing: boolean; at: string };
  /** Solo si el tipo de cita pide adelanto. */
  pay_method?: PayMethod;
};

export type PayMethod = "yape" | "tarjeta";

export type BookResult = { number: number; token: string; status: AppointmentStatus; startsAt: string; endsAt: string; deposit: number; payMethod: PayMethod | null };

export async function bookAppointment(slug: string, input: BookInput): Promise<BookResult> {
  const { data, error } = await publicClient().rpc("book_appointment", { tenant_slug: slug, p: input });
  if (error) throw new Error(error.message);
  kickAlerts();
  const r = data as Record<string, unknown>;
  return { number: Number(r.number), token: String(r.token), status: r.status as AppointmentStatus, startsAt: String(r.startsAt), endsAt: String(r.endsAt), deposit: Number(r.deposit) || 0, payMethod: (r.payMethod as PayMethod | null) ?? null };
}

export type PublicAppointment = {
  number: number;
  status: AppointmentStatus;
  startsAt: string;
  endsAt: string;
  typeName: string;
  minutes: number;
  /** Solo el primer nombre. */
  name: string;
  agenda: { id: string; name: string; modality: Modality; localId: string | null };
  /** Link de la videollamada (solo si la cita está confirmada). */
  videoLink: string | null;
  product: { id: string; name: string } | null;
  tenant: string;
  /** Adelanto (migración 0034). null = la cita no pide adelanto. */
  pay?: {
    deposit: number;
    status: "pending" | "paid" | "refunded" | "none";
    method: PayMethod | null;
    /** Hasta cuándo está separada la hora si se eligió tarjeta. */
    deadline: string | null;
    orderId: string;
    /** El plazo para pagar con tarjeta ya venció. */
    expired: boolean;
    /** Nombre y correo para la ventana de Culqi (solo mientras falta pagar). */
    payer: { name: string; email: string } | null;
  } | null;
};

export async function appointmentByToken(token: string): Promise<PublicAppointment | null> {
  const { data, error } = await publicClient().rpc("appointment_by_token", { p_token: token });
  if (error) throw new Error(error.message);
  return (data as PublicAppointment | null) ?? null;
}

export async function cancelAppointment(token: string): Promise<void> {
  const { error } = await publicClient().rpc("cancel_appointment_by_token", { p_token: token });
  if (error) throw new Error(error.message);
}
