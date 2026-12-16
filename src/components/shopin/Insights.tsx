import type { GaInsights } from "@/lib/shopin/ga";
import type { Opportunity } from "@/lib/shopin/opportunities";

type Ok = Extract<GaInsights, { ok: true }>;

const pct = (n: number, of: number) => (of > 0 ? `${((n / of) * 100).toLocaleString("es-PE", { maximumFractionDigits: 1 })} %` : "—");

/** Embudo de compra de 30 días: personas que llegaron a cada paso, con lo que se pierde entre pasos. */
export function Funnel({ ins }: { ins: Ok }) {
  const e = ins.events;
  const steps = [
    { label: "Visitaron la tienda", n: ins.visitors },
    { label: "Vieron un producto", n: e.view_item.users },
    { label: "Agregaron al carrito", n: e.add_to_cart.users },
    { label: "Empezaron el pedido", n: e.begin_checkout.users },
    { label: "Registraron el pedido", n: e.add_payment_info.users },
    { label: "Pago confirmado", n: e.purchase.users },
  ];
  const top = Math.max(1, steps[0].n);
  return (
    <ol className="shp-funnel">
      {steps.map((s, i) => {
        const prev = i > 0 ? steps[i - 1].n : null;
        return (
          <li key={s.label}>
            <div className="shp-funnel-h">
              <span>{s.label}</span>
              <strong className="num">{s.n}</strong>
            </div>
            <div className="shp-bar" aria-hidden="true">
              <span style={{ width: `${Math.max(2, (s.n / top) * 100)}%` }} />
            </div>
            <span className="a-cap">
              {i === 0 ? "100 %" : `${pct(s.n, top)} del total`}
              {prev != null && prev > 0 && <> · pasa {pct(s.n, prev)} del paso anterior</>}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Visitas y pedidos por canal (Instagram, Google, directo…). */
export function Channels({ ins }: { ins: Ok }) {
  if (ins.channels.length === 0) return <p className="a-sub">Todavía no hay visitas en estos 30 días.</p>;
  return (
    <div className="a-table" role="table" aria-label="Fuentes de las visitas">
      <div className="a-tr head shp-ch" role="row">
        <span role="columnheader">Fuente</span>
        <span role="columnheader">Visitas</span>
        <span role="columnheader">% visitas</span>
        <span role="columnheader">Pedidos</span>
        <span role="columnheader">Pagos</span>
        <span role="columnheader">WhatsApp</span>
      </div>
      {ins.channels.map((c) => (
        <div key={c.channel} className="a-tr shp-ch" role="row">
          <span role="cell" className="stack">
            <strong>{c.label}</strong>
            <span className="c-m a-cap">
              {c.sessions} visitas · {c.orders} pedidos · {c.whatsapp} WhatsApp
            </span>
          </span>
          <span role="cell" className="c-d num">{c.sessions}</span>
          <span role="cell" className="c-d num">{pct(c.sessions, ins.sessions)}</span>
          <span role="cell" className="c-d num">{c.orders}</span>
          <span role="cell" className="c-d num">{c.paid}</span>
          <span role="cell" className="c-d num">{c.whatsapp}</span>
        </div>
      ))}
    </div>
  );
}

/** Lista de oportunidades, de la más importante a la menos. */
/** Servicio del catálogo que se ofrece junto a una oportunidad (Shopin › Servicios). */
export type OfferedService = { name: string; price: string; opportunities: string[] };

export function Opportunities({ list, services = [] }: { list: Opportunity[]; services?: OfferedService[] }) {
  if (list.length === 0) return <p className="a-sub">Nada por ahora: con los datos de estos 30 días no salta ninguna oportunidad.</p>;
  return (
    <ul className="shp-list">
      {list.map((o) => {
        const offer = services.filter((s) => s.opportunities.includes(o.key));
        return (
          <li key={o.title}>
            <span className="stack">
              <strong>{o.title}</strong>
              <span className="a-cap">{o.why}</span>
              {offer.length > 0 && (
                <span className="a-cap">
                  Ofrécele: {offer.map((s, i) => (
                    <span key={s.name}>
                      {i > 0 && " · "}
                      <b>{s.name}</b> ({s.price})
                    </span>
                  ))}
                </span>
              )}
            </span>
            <span className={`st ${o.kind === "venta" ? "activa" : "borrador"}`}>{o.kind === "venta" ? "Servicio" : "Configurar"}</span>
          </li>
        );
      })}
    </ul>
  );
}
