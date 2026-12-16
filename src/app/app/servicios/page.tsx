import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { listOrders, listServices } from "@/lib/shopin/services";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { ServicesEditor } from "@/components/shopin/ServicesEditor";
import { ServiceOrders } from "@/components/shopin/ServiceOrders";
import { plural } from "@/lib/format";
import { limaMonth } from "@/lib/services";

export default function ServiciosPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Servicios />
    </Suspense>
  );
}

/** Servicios adicionales: catálogo (lo que ven las marcas) y pedidos de cada marca. */
async function Servicios() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const [catalog, orders] = await Promise.all([listServices(), listOrders()]);
  const canEdit = access.role === "owner";
  const month = limaMonth();
  const pending = orders.list.filter((o) => o.status === "requested").length;
  const running = orders.list.filter((o) => o.status === "active" || o.status === "paused");
  const closed = orders.list.filter((o) => !["requested", "active", "paused"].includes(o.status));

  return (
    <ShopinShell current="servicios" email={access.email} role={access.role}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Servicios</h1>
          <p className="a-sub">
            Lo que le vendes a las marcas además del plan. Cada marca ve los activos en Ajustes › Suscripción › Servicios y los pide con «Lo quiero»; tú los aceptas aquí y se cobran con su tarjeta guardada o a mano.
          </p>
        </div>
      </div>
      {!catalog.ready || !orders.ready ? (
        <p className="shp-err">Falta correr la migración 0043_services.sql en Supabase.</p>
      ) : (
        <>
          <section className="a-card stack g2" aria-labelledby="srv-req">
            <h2 className="a-h2" id="srv-req">Pedidos por aceptar{pending ? ` (${pending})` : ""}</h2>
            <ServiceOrders list={orders.list.filter((o) => o.status === "requested")} canEdit={canEdit} month={month} empty="Ninguna marca pidió un servicio nuevo." />
          </section>
          <section className="a-card stack g2" aria-labelledby="srv-run">
            <h2 className="a-h2" id="srv-run">En curso</h2>
            <p className="a-cap">{plural(running.length, "servicio", "servicios")}. Las entregas (por ejemplo, cada mención del Plan de autoridad) las ve la marca en su admin, por mes.</p>
            <ServiceOrders list={running} canEdit={canEdit} month={month} empty="Todavía no hay servicios en curso." />
          </section>
          <ServicesEditor list={catalog.list} canEdit={canEdit} />
          {closed.length > 0 && (
            <details className="a-card a-details">
              <summary>Terminados, cancelados y no aceptados ({closed.length})</summary>
              <ServiceOrders list={closed} canEdit={false} month={month} empty="" />
            </details>
          )}
        </>
      )}
    </ShopinShell>
  );
}
