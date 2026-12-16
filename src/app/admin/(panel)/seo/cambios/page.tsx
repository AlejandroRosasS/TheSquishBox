import type { Metadata } from "next";
import { SeoChangesView } from "@/components/admin/screens/SeoChangesView";

export const metadata: Metadata = { title: "Cambios y Google" };

export default function SeoChangesPage() {
  return <SeoChangesView />;
}
