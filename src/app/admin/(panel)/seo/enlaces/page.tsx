import type { Metadata } from "next";
import { SeoLinksView } from "@/components/admin/screens/SeoLinksView";

export const metadata: Metadata = { title: "Enlaces" };

export default function SeoLinksPage() {
  return <SeoLinksView />;
}
