import Link from "next/link";
import { getTenantBundle } from "@/lib/tenant";
import { Header } from "@/components/Header";
import { NotFoundView } from "@/components/NotFoundView";
import { StoreShell } from "@/components/StoreShell";
import { shopinMode } from "@/lib/shopin/mode";

export default async function NotFound() {
  // En el despliegue de Shopin no hay tienda: 404 simple, sin datos de ninguna marca.
  if (shopinMode()) {
    return (
      <main id="contenido" style={{ padding: "72px 16px", textAlign: "center", fontFamily: "system-ui, sans-serif" }}>
        <h1>Esta página no existe</h1>
        <p><Link href="/shopin">Volver a Shopin</Link></p>
      </main>
    );
  }
  const bundle = await getTenantBundle();
  return (
    <StoreShell>
      <Header />
      <main id="contenido" className="wrap" style={{ paddingBlock: "72px 112px" }}>
        <NotFoundView bundle={bundle} />
      </main>
    </StoreShell>
  );
}
