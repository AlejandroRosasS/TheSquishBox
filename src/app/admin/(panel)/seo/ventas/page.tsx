import type { Metadata } from "next";
import { SeoSalesView } from "@/components/admin/screens/SeoSalesView";

export const metadata: Metadata = { title: "Ventas desde Google" };

export default function SeoSalesPage() {
  return <SeoSalesView />;
}
