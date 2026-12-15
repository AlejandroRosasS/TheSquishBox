import type { Metadata } from "next";
import { SeoImproveView } from "@/components/admin/screens/SeoImproveView";

export const metadata: Metadata = { title: "Qué mejorar en Google" };

export default function SeoImprovePage() {
  return <SeoImproveView />;
}
