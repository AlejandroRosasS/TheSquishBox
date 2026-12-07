import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { listBrands } from "@/lib/shopin/data";
import { costByBrand, loadCosts, usage30 } from "@/lib/shopin/costs";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { CostsEditor } from "@/components/shopin/CostsEditor";
import { money } from "@/components/shopin/format";

export default function CostosPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Costos />
    </Suspense>
  );
}

/** Costos de la plataforma y cuánto cuesta servir cada marca al mes, contra lo que paga. */
async function Costos() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const [brands, state, usage] = await Promise.all([listBrands(), loadCosts(), usage30()]);

  if (!state.ready) {
    return (
      <ShopinShell current="costos" email={access.email}>
        <h1 className="a-h1">Costos</h1>
        <p className="a-sub">Falta correr la migración <code>0024_shopin_costs.sql</code> en Supabase.</p>
      </ShopinShell>
    );
  }

  const per = costByBrand(brands, state, usage);
  const live = brands.filter((b) => b.status !== "closed");
  const total = live.reduce((t, b) => t + (per.get(b.id)?.total ?? 0), 0);
  const income = live.reduce((t, b) => t + (b.monthlyFee ?? 0), 0);
  const missingRate = [...per.values()].some((c) => c.missingRate);

  return (
    <ShopinShell current="costos" email={access.email}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Costos</h1>
          <p className="a-sub">
            La plataforma te cuesta {money(total)} al mes y cobras {money(income)}. {live.length > 0 && <>Piso por marca hoy: {money(total / live.length)} al mes.</>}
          </p>
          {missingRate && <p className="shp-err">Hay costos en dólares y falta el tipo de cambio: no están sumados.</p>}
        </div>
      </div>

      <section className="a-card flush" aria-label="Costo por marca">
        <div className="a-table" role="table">
          <div className="a-tr head shp-cost" role="row">
            <span role="columnheader">Marca</span>
            <span role="columnheader">WhatsApp 30 días</span>
            <span role="columnheader">Correos 30 días</span>
            <span role="columnheader">Te cuesta</span>
            <span role="columnheader">Paga</span>
            <span role="columnheader">Margen</span>
          </div>
          {brands.map((b) => {
            const c = per.get(b.id)!;
            const margin = (b.monthlyFee ?? 0) - c.total;
            return (
              <Link key={b.id} href={`/shopin/m/${b.slug}`} className="a-tr shp-cost" role="row">
                <span role="cell" className="stack">
                  <strong>{b.name}</strong>
                  <span className="c-m a-cap">
                    Cuesta {money(c.total)} · paga {b.monthlyFee == null ? "nada" : money(b.monthlyFee)}
                  </span>
                  {c.usage.videoPlays > 0 && (
                    <span className="a-cap">Videos 30 días: {c.usage.videoPlays} reproducciones · {c.usage.videoGb.toFixed(2)} GB</span>
                  )}
                </span>
                <span role="cell" className="c-d num">{c.usage.whatsapp}</span>
                <span role="cell" className="c-d num">{c.usage.email}</span>
                <span role="cell" className="c-d num">{money(c.total)}</span>
                <span role="cell" className="c-d num">{b.monthlyFee == null ? "—" : money(b.monthlyFee)}</span>
                <span role="cell" className={`c-d num ${margin < 0 ? "warn" : ""}`}>{money(margin)}</span>
              </Link>
            );
          })}
        </div>
      </section>

      <section className="a-card">
        <h2 className="a-label">Costos de la plataforma</h2>
        <p className="a-cap">
          Carga lo que pagas cada mes (Vercel, Supabase, dominio, correos, WhatsApp). Los fijos se reparten entre las marcas que no están de baja; WhatsApp y correo se cobran por
          cada aviso enviado en los últimos 30 días, y el video por cada GB servido (reproducciones × peso del video).
        </p>
        <CostsEditor costs={state.costs} usdPen={state.usdPen} canEdit={access.role === "owner"} />
      </section>
    </ShopinShell>
  );
}
