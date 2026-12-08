import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { getTenantBundle } from "@/lib/tenant";
import { BookingView } from "@/components/booking/BookingView";

/** Reservar una cita en una agenda (Admin › Citas). Agenda apagada o inexistente: 404. */
type Props = { params: Promise<{ agenda: string }> };

export async function generateStaticParams() {
  const list = (await getTenantBundle()).agendas ?? [];
  // Sin agendas, Next exige al menos un parámetro (este responde 404).
  return list.length ? list.map((a) => ({ agenda: a.id })) : [{ agenda: "_" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { agenda } = await params;
  const bundle = await getTenantBundle();
  const a = (bundle.agendas ?? []).find((x) => x.id === agenda);
  if (!a) return {};
  return { title: `Reserva tu cita · ${a.name}`, description: a.description || `Elige el día y la hora de tu cita con ${bundle.tenant.name}.`, robots: { index: false } };
}

export default async function BookPage({ params }: Props) {
  const { agenda } = await params;
  const bundle = await getTenantBundle();
  const a = (bundle.agendas ?? []).find((x) => x.id === agenda);
  if (!a) notFound();
  return (
    <Suspense fallback={<div style={{ minHeight: "60vh" }} />}>
      <BookingView agenda={a} />
    </Suspense>
  );
}
