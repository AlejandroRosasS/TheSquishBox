import type { Metadata } from "next";
import { Suspense } from "react";
import { AppointmentView } from "@/components/booking/AppointmentView";

export const metadata: Metadata = { title: "Tu cita", robots: { index: false, follow: false } };

async function Appointment({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <AppointmentView token={token} />;
}

/** Ver o cancelar una cita con el link que le llegó al cliente por correo. */
export default function AppointmentPage({ params }: { params: Promise<{ token: string }> }) {
  return (
    <Suspense fallback={<div style={{ minHeight: "60vh" }} />}>
      <Appointment params={params} />
    </Suspense>
  );
}
