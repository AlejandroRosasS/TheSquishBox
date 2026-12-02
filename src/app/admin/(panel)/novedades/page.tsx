import type { Metadata } from "next";
import { TextsView } from "@/components/admin/screens/TextsView";

export const metadata: Metadata = { title: "Novedades" };

/** Acceso directo desde el menú: es Textos abierto en la sección Novedades. */
export default function NovedadesPage() {
  return <TextsView section="news" />;
}
