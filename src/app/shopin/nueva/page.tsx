import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { NewBrandForm } from "@/components/shopin/NewBrandForm";
import { AIBack } from "@/components/admin/AdminIcons";

export default function NuevaMarcaPage() {
  return (
    <Suspense fallback={<Loading />}>
      <NuevaMarca />
    </Suspense>
  );
}

/** Alta de una marca nueva: crea la marca desde la plantilla y te lleva a su ficha para seguir la lista de lanzamiento. */
async function NuevaMarca() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  return (
    <ShopinShell current="marcas" email={access.email}>
      <div className="shp-h">
        <div className="stack g2">
          <Link href="/shopin" className="a-cap" style={{ display: "inline-flex", alignItems: "center", gap: 4, minHeight: 44 }}>
            <AIBack size="sm" /> Marcas
          </Link>
          <h1 className="a-h1">Nueva marca</h1>
          <p className="a-sub">
            Crea la marca con textos base, te da acceso a su admin y, si pones el dominio, su cron de avisos. Lo que no sepas todavía queda como
            «por definir» y se completa después en su admin.
          </p>
        </div>
      </div>
      {access.role === "owner" ? (
        <section className="a-card">
          <NewBrandForm />
        </section>
      ) : (
        <p className="a-sub">Solo un dueño de Shopin puede crear marcas.</p>
      )}
    </ShopinShell>
  );
}
