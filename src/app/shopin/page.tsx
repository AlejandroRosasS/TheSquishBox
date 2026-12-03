import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { listBrands, STATUS_LABEL, type Brand } from "@/lib/shopin/data";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { STATUS_CLASS, ago, money, serverNow } from "@/components/shopin/format";
import { plural } from "@/lib/format";

export default function MarcasPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Marcas />
    </Suspense>
  );
}

/** Marcas: todas las tiendas de la plataforma con su estado y movimiento de los últimos 30 días. */
async function Marcas() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const brands = await listBrands();
  const now = serverNow();
  const totals = brands.reduce((t, b) => ({ orders: t.orders + b.d30.orders, sales: t.sales + b.d30.sales }), { orders: 0, sales: 0 });
  const active = brands.filter((b) => b.status === "active").length;

  return (
    <ShopinShell current="marcas" email={access.email}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Marcas</h1>
          <p className="a-sub">
            {plural(brands.length, "marca", "marcas")}, {plural(active, "activa", "activas")}. Últimos 30 días:{" "}
            {plural(totals.orders, "pedido", "pedidos")} y {money(totals.sales)} en ventas.
          </p>
        </div>
        {access.role === "owner" && (
          <Link className="a-btn primary" href="/shopin/nueva">
            Nueva marca
          </Link>
        )}
      </div>

      <section className="a-card flush" aria-label="Lista de marcas">
        <div className="a-table" role="table">
          <div className="a-tr head brands" role="row">
            <span role="columnheader">Marca</span>
            <span role="columnheader">Estado</span>
            <span role="columnheader">Visitas 30 días</span>
            <span role="columnheader">Pedidos 30 días</span>
            <span role="columnheader">Ventas 30 días</span>
            <span role="columnheader">Último pedido</span>
            <span role="columnheader">Avisos fallidos</span>
          </div>
          {brands.map((b) => (
            <Link key={b.id} href={`/shopin/m/${b.slug}`} className="a-tr brands" role="row">
              <span role="cell" className="stack">
                <strong>{b.name}</strong>
                <span className="a-cap">{b.domain ?? "sin dominio"}</span>
                <span className="c-m a-cap">
                  {b.ga?.traffic.ok && <>{b.ga.traffic.d30.sessions} visitas · </>}
                  {plural(b.d30.orders, "pedido", "pedidos")} · {money(b.d30.sales)} en 30 días
                  {b.failedAlerts > 0 && <span className="warn"> · {b.failedAlerts} avisos fallidos</span>}
                </span>
              </span>
              <span role="cell">
                <span className={`st ${STATUS_CLASS[b.status]}`}>{STATUS_LABEL[b.status]}</span>
              </span>
              <span role="cell" className="c-d num" title={b.ga && !b.ga.traffic.ok ? b.ga.traffic.error : undefined}>
                {visits(b)}
              </span>
              <span role="cell" className="c-d num">{b.d30.orders}</span>
              <span role="cell" className="c-d num">{money(b.d30.sales)}</span>
              <span role="cell" className="c-d">{ago(b.lastOrderAt, now)}</span>
              <span role="cell" className={`c-d num ${b.failedAlerts > 0 ? "warn" : "muted"}`}>{b.failedAlerts}</span>
            </Link>
          ))}
        </div>
      </section>
      <p className="a-cap">Visitas = sesiones de Google Analytics hasta ayer (el ID de propiedad se carga en la ficha de cada marca). Ventas = pedidos web no cancelados ni devueltos (sin delivery) más ventas registradas a mano, igual que en Inicio de cada marca.</p>
    </ShopinShell>
  );
}

/** Visitas de 30 días según Google Analytics: «—» sin ID cargado, «error» si Google no respondió. */
function visits(b: Brand): string {
  if (!b.ga) return "—";
  return b.ga.traffic.ok ? String(b.ga.traffic.d30.sessions) : "error";
}
