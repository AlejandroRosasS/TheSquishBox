import type { Metadata } from "next";
import { AiAdvisorView } from "@/components/admin/screens/AiAdvisorView";

export const metadata: Metadata = { title: "Asesor IA de SEO y GEO" };

export default function AiAdvisorPage() {
  return <AiAdvisorView />;
}
