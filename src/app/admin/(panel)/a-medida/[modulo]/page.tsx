import type { Metadata } from "next";
import { Suspense } from "react";
import { CUSTOM_PAGE_MODULES } from "@/lib/customPages";
import { CustomPageAdminView } from "@/components/admin/screens/CustomPageAdminView";

type Props = { params: Promise<{ modulo: string }> };

// Metadata estática (como en Pedido): un generateMetadata que lee params bloquea el prerender en producción.
export const metadata: Metadata = { title: "A medida" };

export function generateStaticParams() {
  return CUSTOM_PAGE_MODULES.map((m) => ({ modulo: m.key }));
}

async function View({ params }: Props) {
  const { modulo } = await params;
  return <CustomPageAdminView moduleKey={modulo} />;
}

export default function Page({ params }: Props) {
  return (
    <Suspense fallback={<main className="a-main" id="contenido"><p className="a-sub">Cargando…</p></main>}>
      <View params={params} />
    </Suspense>
  );
}
