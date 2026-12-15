"use client";

import type { ReactNode } from "react";
import { delta, fmtDay, fmtInt, fmtPos, fmtWhen, posDelta } from "@/lib/seo/report";
import {
  CHANNEL_LABEL,
  KIND_LABEL,
  MIN_IMPACT_DAYS,
  fmtSoles,
  inspectLink,
  type ChangeRow,
  type ChangesReport,
  type Impact,
  type SalesReport,
} from "@/lib/seo/deluxe";
import { Delta, Kpi } from "./SeoReport";

/**
 * Inteligencia SEO · fases 3 y 4 (Deluxe): historial de cambios con antes y después y ventas desde Google.
 * Lo usan el admin de la marca y Shopin. Solo muestra: no llama a Google ni a la base.
 */

const fmtLimaDay = (iso: string) => {
  const t = new Date(iso).toLocaleDateString("es-PE", { timeZone: "America/Lima", weekday: "long", day: "numeric", month: "long", year: "numeric" });
  return t.charAt(0).toUpperCase() + t.slice(1);
};
const plural = (n: number, one: string, many: string) => `${fmtInt(n)} ${n === 1 ? one : many}`;

function ImpactLine({ i, day, until }: { i: Impact | null; day: string; until: string | null }) {
  if (!i || i.days < MIN_IMPACT_DAYS) {
    const n = i?.days ?? 0;
    return (
      <p className="a-cap">
        Antes y después: {until && until > day ? `lleva ${n} ${n === 1 ? "día" : "días"} con datos de Google; ` : ""}se compara cuando pasen {MIN_IMPACT_DAYS} días (Google tarda en reflejar los cambios).
      </p>
    );
  }
  const scope = i.scope === "site" ? "toda la tienda" : "esta página";
  return (
    <div className="seo-impact" role="group" aria-label="Antes y después del cambio">
      <span className="a-cap">{i.days} días antes vs {i.days} días después, en {scope}:</span>
      <span>Clics <b>{fmtInt(i.before.clicks)} → {fmtInt(i.after.clicks)}</b> <Delta d={delta(i.after.clicks, i.before.clicks)} /></span>
      <span>Veces mostrada <b>{fmtInt(i.before.impressions)} → {fmtInt(i.after.impressions)}</b> <Delta d={delta(i.after.impressions, i.before.impressions)} /></span>
      <span>Posición <b>{fmtPos(i.before.position)} → {fmtPos(i.after.position)}</b> <Delta d={posDelta(i.after.position, i.before.position)} /></span>
    </div>
  );
}

function SeenLine({ c, site }: { c: ChangeRow; site: string | null }) {
  if (!c.path) return null;
  const k = c.check;
  const link = inspectLink(site, k?.url ?? null);
  let text: ReactNode;
  if (!k) text = <>¿Google ya lo vio? Lo revisamos en la próxima sincronización (cada mañana).</>;
  else if (k.seen) text = <><span className="st pagado">Google ya lo vio</span> Visitó la página el {fmtWhen(k.last_crawl)}{k.coverage ? ` · ${k.coverage}` : ""}.</>;
  else if (k.error) text = <><span className="st pend">Sin revisar</span> Google no respondió: {k.error}</>;
  else text = <><span className="st pend">Aún no</span> Última visita de Google: {k.last_crawl ? fmtWhen(k.last_crawl) : "nunca"}{k.coverage ? ` · ${k.coverage}` : ""}. Lo volvemos a revisar mañana.</>;
  return (
    <p className="a-cap row g2 wrap-row" style={{ alignItems: "center" }}>
      <span>{text}</span>
      {link && !k?.seen && <a href={link} target="_blank" rel="noreferrer">Pedir a Google que la revise</a>}
    </p>
  );
}

/** Lista de cambios agrupada por día. */
export function ChangesList({ r, origin, actions }: { r: ChangesReport; origin?: string | null; actions?: (c: ChangeRow) => ReactNode }) {
  if (!r.changes.length) {
    return <p className="a-cap" style={{ padding: "12px 20px" }}>Todavía no hay cambios registrados. Desde ahora, cada cambio en nombres, descripciones, direcciones y textos SEO queda anotado solo.</p>;
  }
  const days = new Map<string, ChangeRow[]>();
  for (const c of r.changes) {
    const k = c.day;
    if (!days.has(k)) days.set(k, []);
    days.get(k)!.push(c);
  }
  return (
    <div>
      {[...days.entries()].map(([day, list]) => (
        <section key={day} className="seo-day" aria-label={fmtLimaDay(list[0].at)}>
          <h3 className="a-label seo-day-h">{fmtLimaDay(list[0].at)}</h3>
          {list.map((c) => (
            <article key={c.id} className="seo-reco stack g1">
              <div className="row g2 wrap-row">
                <span className="st nuevo">{KIND_LABEL[c.kind]}</span>
                <b>{c.label}</b>
                {c.path && (origin ? <a href={origin + c.path} target="_blank" rel="noreferrer" className="a-cap">{c.path}</a> : <span className="a-cap">{c.path}</span>)}
              </div>
              {(c.before || c.after) && c.kind !== "note" && (
                <details>
                  <summary className="a-cap" style={{ cursor: "pointer" }}>Ver antes y después del texto</summary>
                  <dl className="seo-diff">
                    <dt>Antes</dt><dd>{c.before ?? <i>(vacío)</i>}</dd>
                    <dt>Ahora</dt><dd>{c.after ?? <i>(vacío)</i>}</dd>
                  </dl>
                </details>
              )}
              {c.kind === "note" && c.after && <p>{c.after}</p>}
              {c.path && <ImpactLine i={c.impact} day={c.day} until={r.until} />}
              <SeenLine c={c} site={r.site_url} />
              {actions?.(c)}
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}

/** Ejemplo difuso para la vista con candado (texto de muestra, no datos reales). */
export function ChangesSample() {
  return (
    <div>
      {["Descripción de «Producto»", "Título SEO de la línea «Regalos»"].map((t) => (
        <article key={t} className="seo-reco stack g1">
          <div className="row g2"><span className="st nuevo">Producto</span><b>{t}</b></div>
          <div className="seo-impact"><span className="a-cap">28 días antes vs 28 días después:</span><span>Clics <b>12 → 31</b></span><span>Posición <b>14,2 → 8,6</b></span></div>
          <p className="a-cap"><span className="st pagado">Google ya lo vio</span> Visitó la página el 3 de diciembre.</p>
        </article>
      ))}
    </div>
  );
}

const COLS_SALES = "minmax(0,2.2fr) repeat(5, minmax(0,1fr))";

/** Ventas desde Google (GA4): visitas, pedidos y soles por página de entrada. */
export function SalesSummary({ s, nav }: { s: SalesReport; nav?: ReactNode }) {
  const t = s.totals;
  const orders = t.orders + t.whatsapp;
  const prevOrders = s.prev.orders + s.prev.whatsapp;
  const top = s.pages.find((p) => p.revenue > 0 || p.orders + p.whatsapp > 0);
  return (
    <div className="stack g4">
      <div className="row between g2 wrap-row">
        <p className="a-cap">
          Del {fmtDay(s.from, true)} al {fmtDay(s.to, true)}, comparado con el {fmtDay(s.prev_from)} al {fmtDay(s.prev_to, true)}.
          {s.ga?.synced_at ? ` Actualizado el ${fmtWhen(s.ga.synced_at)}` : ""}
        </p>
        {nav}
      </div>
      {s.ga?.status === "error" && <p className="a-banner warn">No pudimos leer Google Analytics: {s.ga.error}</p>}
      <div className="kpis">
        <Kpi label="Visitas que llegaron desde Google" value={fmtInt(t.sessions)} d={delta(t.sessions, s.prev.sessions)} />
        <Kpi label="Pedidos y consultas por WhatsApp" value={fmtInt(orders)} d={delta(orders, prevOrders)} sub={`${fmtInt(t.orders)} pedidos web · ${fmtInt(t.whatsapp)} WhatsApp`} />
        <Kpi label="Pagos confirmados" value={fmtInt(t.purchases)} d={delta(t.purchases, s.prev.purchases)} />
        <Kpi label="Ventas desde Google" value={fmtSoles(t.revenue)} d={delta(t.revenue, s.prev.revenue)} />
        <Kpi label="Agregaron al carrito" value={fmtInt(t.carts)} sub={t.sessions ? `${Math.round((t.carts / t.sessions) * 100)}% de las visitas` : undefined} />
        <Kpi label="Visitas por pedido" value={orders ? (t.sessions / orders).toLocaleString("es-PE", { maximumFractionDigits: 1 }) : "—"} sub="menos es mejor" />
      </div>
      {top && (
        <p className="a-banner info">
          <span>Tu mejor puerta de entrada desde Google es <b>{top.path}</b>: {plural(top.sessions, "visita", "visitas")}, {plural(top.orders + top.whatsapp, "pedido o consulta", "pedidos o consultas")}{top.revenue > 0 ? ` y ${fmtSoles(top.revenue)} en ventas` : ""}.</span>
        </p>
      )}
      {s.channels.length > 1 && (
        <section className="a-card stack g2" aria-label="Por canal de Google">
          {s.channels.map((c) => (
            <p key={c.channel} className="row between g2"><span>{CHANNEL_LABEL[c.channel] ?? c.channel}</span><span className="a-cap">{plural(c.sessions, "visita", "visitas")} · {plural(c.orders, "pedido", "pedidos")} · {fmtSoles(c.revenue)}</span></p>
          ))}
        </section>
      )}
      <section className="a-card flush" aria-labelledby="sales-pages">
        <div className="a-card-h"><h2 className="a-h2" id="sales-pages">Por página de entrada</h2></div>
        {s.pages.length === 0 ? (
          <p className="a-cap" style={{ padding: "12px 20px" }}>Todavía no hay visitas desde Google en este período.</p>
        ) : (
          <div className="a-table">
            <div className="a-tr head" style={{ gridTemplateColumns: COLS_SALES }}><span>Página</span><span>Clics en Google</span><span>Visitas</span><span>Carritos</span><span>Pedidos</span><span>Ventas</span></div>
            {s.pages.map((p) => (
              <div key={p.path} className="a-tr" style={{ gridTemplateColumns: COLS_SALES }}>
                <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                  <span style={{ overflowWrap: "anywhere" }}>{p.path}</span>
                  <span className="c-m a-cap">{fmtInt(p.clicks)} clics en Google · {fmtInt(p.sessions)} visitas · {fmtInt(p.carts)} carritos · {fmtInt(p.orders + p.whatsapp)} pedidos · {fmtSoles(p.revenue)}</span>
                </span>
                <span className="c-d">{fmtInt(p.clicks)}</span>
                <span className="c-d">{fmtInt(p.sessions)}</span>
                <span className="c-d">{fmtInt(p.carts)}</span>
                <span className="c-d">{fmtInt(p.orders + p.whatsapp)}</span>
                <span className="c-d">{fmtSoles(p.revenue)}</span>
              </div>
            ))}
          </div>
        )}
      </section>
      <p className="a-cap">
        Cuenta las visitas que llegaron desde la búsqueda de Google y Google Shopping, según Google Analytics. «Pedidos» son los pedidos hechos en la web más los clics a WhatsApp; las ventas en soles son los pagos confirmados en Pedidos. Una venta cerrada solo por WhatsApp o Instagram, sin pasar por la web, no aparece aquí. Los clics en Google (Search Console) y las visitas (Analytics) se miden distinto, así que no siempre coinciden.
      </p>
    </div>
  );
}

/** Ejemplo difuso para la vista con candado. */
export function SalesSample() {
  return (
    <div className="kpis">
      <Kpi label="Visitas que llegaron desde Google" value="248" />
      <Kpi label="Pedidos y consultas por WhatsApp" value="17" />
      <Kpi label="Ventas desde Google" value="S/ 1,180.00" />
    </div>
  );
}
