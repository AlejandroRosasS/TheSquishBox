import type { Metadata } from "next";
import { CitasAdminView } from "@/components/admin/screens/CitasAdminView";

export const metadata: Metadata = { title: "Citas" };

export default function Page() {
  return <CitasAdminView />;
}
