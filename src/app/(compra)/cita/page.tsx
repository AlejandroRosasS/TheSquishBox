import type { Metadata } from "next";
import { MyAppointments } from "@/components/booking/MyAppointments";

export const metadata: Metadata = { title: "Mis citas", robots: { index: false, follow: true } };

/** «¿Ya tienes una cita?»: el cliente pide sus citas por correo (no hay cuentas de cliente). */
export default function MyAppointmentsPage() {
  return <MyAppointments />;
}
