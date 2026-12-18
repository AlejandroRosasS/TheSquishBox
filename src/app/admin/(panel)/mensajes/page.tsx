import type { Metadata } from "next";
import { MessagesView } from "@/components/admin/screens/MessagesView";

export const metadata: Metadata = { title: "Mensajes" };

export default function MessagesPage() {
  return <MessagesView />;
}
