import type { Metadata } from "next";
import { LocalesAdminView } from "@/components/admin/screens/LocalesAdminView";

export const metadata: Metadata = { title: "Tiendas físicas" };

export default function Page() {
  return <LocalesAdminView />;
}
