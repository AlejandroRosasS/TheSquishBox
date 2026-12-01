import type { Metadata } from "next";
import { ShopinSetPassword } from "@/components/shopin/ShopinSetPassword";

export const metadata: Metadata = { title: "Crear contraseña" };

export default function ShopinClavePage() {
  return <ShopinSetPassword />;
}
