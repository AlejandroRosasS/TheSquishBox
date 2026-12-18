import { Suspense } from "react";
import { redirect } from "next/navigation";
import { shopinAccess } from "@/lib/shopin/access";
import { Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";

export const metadata = { title: "Ingresar" };

export default function IngresarPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Ingresar />
    </Suspense>
  );
}

/** Login del panel: sin sesión, la raíz y todo /app llegan aquí. */
async function Ingresar() {
  const access = await shopinAccess();
  if (access.state === "ok") redirect("/app");
  return <ShopinLogin access={access} />;
}
