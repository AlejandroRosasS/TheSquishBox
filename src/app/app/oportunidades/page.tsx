import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { listBrands, STATUS_LABEL } from "@/lib/shopin/data";
import { gaInsights } from "@/lib/shopin/ga";
import { opportunities } from "@/lib/shopin/opportunities";
import { offeredServices } from "@/lib/shopin/services";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { Opportunities } from "@/components/shopin/Insights";
import { STATUS_CLASS } from "@/components/shopin/format";
import { plural } from "@/lib/format";

export default function OportunidadesPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Oportunidades />
    </Suspense>
  );
}

/** Qué servicio ofrecer a cada marca (y qué falta configurar), según sus datos de los últimos 30 días. */
async function Oportunidades() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const brands = (await listBrands()).filter((b) => b.status !== "closed");
  const services = await offeredServices();
  const rows = await Promise.all(brands.map(async (b) => ({ b, list: opportunities(b, b.ga ? await gaInsights(b.ga.propertyId) : null) })));
  const sales = rows.reduce((t, r) => t + r.list.filter((o) => o.kind === "venta").length, 0);

  return (
    <ShopinShell current="oportunidades" email={access.email}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Oportunidades</h1>
          <p className="a-sub">
            {plural(sales, "servicio que podrías ofrecer", "servicios que podrías ofrecer")} en {plural(brands.length, "marca", "marcas")}.
          </p>
        </div>
      </div>
      {rows.map(({ b, list }) => (
        <section key={b.id} className="a-card">
          <div className="shp-h">
            <h2 className="a-h2">
              <Link href={`/app/m/${b.slug}`}>{b.name}</Link>
            </h2>
            <span className={`st ${STATUS_CLASS[b.status]}`}>{STATUS_LABEL[b.status]}</span>
          </div>
          <Opportunities list={list} services={services} />
        </section>
      ))}
      <p className="a-cap">
        Son reglas simples sobre pedidos, Google Analytics (embudo y fuentes) y módulos de cada marca. «Servicio» = algo que le puedes vender; «Configurar» = falta para medir o
        cobrar bien. Los precios salen de <Link href="/app/servicios">Servicios</Link>, según las oportunidades que marcaste en cada uno.
      </p>
    </ShopinShell>
  );
}
