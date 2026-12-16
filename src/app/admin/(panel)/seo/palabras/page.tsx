import type { Metadata } from "next";
import { SeoKeywordsView } from "@/components/admin/screens/SeoKeywordsView";

export const metadata: Metadata = { title: "Palabras clave" };

export default function SeoKeywordsPage() {
  return <SeoKeywordsView />;
}
