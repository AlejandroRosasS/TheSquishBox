import type { Metadata } from "next";
import { SeoGoogleView } from "@/components/admin/screens/SeoGoogleView";

export const metadata: Metadata = { title: "Tu tienda en Google" };

export default function SeoGooglePage() {
  return <SeoGoogleView />;
}
