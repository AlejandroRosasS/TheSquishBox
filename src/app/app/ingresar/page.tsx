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

/** Entrada oculta al panel: sin sesión, el resto de /app redirige a la landing de www.prep4sales.com/shopin. */
async function Ingresar() {
  const access = await shopinAccess();
  if (access.state === "ok") redirect("/app");
  return <ShopinLogin access={access} />;
}
