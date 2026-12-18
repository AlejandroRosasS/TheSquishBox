"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "./AdminContext";
import { useDb } from "./DbContext";
import { noRenewAction, requestServiceAction } from "@/app/admin/service-actions";
import {
  BILLING_LABEL,
  OPEN_STATUSES,
  STATUS_CLASS,
  STATUS_LABEL,
  awaitingQuote,
  isQuote,
  deliveriesByMonth,
  minEnd,
  monthName,
  pluralLabel,
  priceText,
  safeUrl,
  limaMonth,
  tenantServicesFrom,
  type CatalogItem,
  type ServiceOrder,
  type TenantServices,
} from "@/lib/services";

const fmt = (ymd: string | null) => (ymd ? ymd.slice(0, 10).split("-").reverse().join("/") : "—");

/** Catálogo de servicios de su plan + sus servicios (función tenant_services, migración 0043). */
function useTenantServices(): { data: TenantServices | null; month: string; state: "loading" | "ok" | "missing" | "nodb"; reload: () => void } {
  const { bundle } = useAdmin();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const slug = bundle.tenant.slug;
  const [data, setData] = useState<TenantServices | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");
  const [tick, setTick] = useState(0);
  const [month, setMonth] = useState("");
  useEffect(() => {
    if (!client) return;
    client.rpc("tenant_services", { tenant_slug: slug }).then(({ data: d, error }) => {
      const v = error ? null : tenantServicesFrom(d);
      setMonth(limaMonth());
      setData(v);
      setState(v ? "ok" : "missing");
    });
  }, [client, slug, tick]);
  return { data, month, state: client ? state : "nodb", reload: () => setTick((t) => t + 1) };
}

/** Admin › Ajustes › Suscripción › Servicios: pedir servicios adicionales y ver lo entregado. */
export function ServicesPanel({ hasCard }: { hasCard: boolean }) {
  const { data, month, state, reload } = useTenantServices();
  if (state !== "ok" || !data) return null;
  return <ServicesView data={data} month={month} hasCard={hasCard} reload={reload} />;
}

/** La vista, sin base: catálogo + «Tus servicios». */
export function ServicesView({ data, month, hasCard, reload }: { data: TenantServices; month: string; hasCard: boolean; reload: () => void }) {
  const [done, setDone] = useState<string | null>(null);
  if (data.catalog.length === 0 && data.orders.length === 0) return null;
  const openBy = new Map(data.orders.filter((o) => OPEN_STATUSES.includes(o.status) && o.serviceId).map((o) => [o.serviceId!, o]));

  return (
    <>
      {data.orders.length > 0 && (
        <section className="a-card stack g3" aria-labelledby="aj-mis-servicios">
          <h2 className="a-h2" id="aj-mis-servicios">Tus servicios</h2>
          <ul className="srv-mine">
            {data.orders.map((o) => <MyService key={o.id} o={o} month={month} onChanged={(m) => { setDone(m); reload(); }} />)}
          </ul>
        </section>
      )}
      {done && <p className="a-note" role="status">{done}</p>}
      {data.catalog.length > 0 && (
        <section className="a-card stack g3" aria-labelledby="aj-servicios">
          <div className="stack g1">
            <h2 className="a-h2" id="aj-servicios">Servicios</h2>
            <p className="a-sub">Te ayudamos a vender más. Pídelo aquí y te escribimos para coordinar: no se cobra nada hasta que lo confirmemos.</p>
          </div>
          <ul className="plan-cards">
            {data.catalog.map((c) => (
              <CatalogCard key={c.id} c={c} open={openBy.get(c.id) ?? null} onDone={(m) => { setDone(m); reload(); }} />
            ))}
          </ul>
          <p className="a-cap">
            Precios con IGV incluido. Los que tienen precio «desde» se confirman antes de cobrar; los «por cotizar» empiezan con una reunión.
            {hasCard ? " Se cobran con la tarjeta que guardaste para tu plan, con su comprobante." : " Para pagar con tarjeta, guárdala en Pago; también puedes pagar por Yape o transferencia."}
          </p>
        </section>
      )}
    </>
  );
}

function CatalogCard({ c, open, onDone }: { c: CatalogItem; open: ServiceOrder | null; onDone: (m: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const id = `srv-${c.id}`;
  return (
    <li className="plan-card">
      <b>{c.name}</b>
      <strong className="num" style={{ fontSize: 18 }}>{c.included ? "Incluido en tu plan" : isQuote(c) ? "Por cotizar" : priceText(c.price, c.billing, c.priceFrom, c.options)}</strong>
      <span className="a-cap">
        {BILLING_LABEL[c.billing]}
        {c.minMonths > 0 && ` · mínimo ${c.minMonths} ${c.minMonths === 1 ? "mes" : "meses"}`}
        {c.monthlyTarget ? ` · ${c.monthlyTarget} ${pluralLabel(c.deliveryLabel).toLowerCase()} al mes` : ""}
      </span>
      {c.summary && <p className="a-sub">{c.summary}</p>}
      {c.details && (
        <details className="srv-more">
          <summary>Ver detalle</summary>
          <p className="srv-text">{c.details}</p>
        </details>
      )}
      {c.options.length > 0 && !asking && (
        <ul className="srv-pack-list">
          {c.options.map((o) => (
            <li key={o.id}>
              <span><b>{o.name}</b>{o.details && <span className="a-cap"> · {o.details}</span>}</span>
              <span className="num">{c.included ? "Incluido" : priceText(o.price, c.billing)}</span>
            </li>
          ))}
        </ul>
      )}
      {open ? (
        <span className={`st ${STATUS_CLASS[open.status]}`} style={{ alignSelf: "flex-start" }}>{open.status === "requested" ? "Ya lo pediste" : STATUS_LABEL[open.status]}</span>
      ) : asking ? (
        <form
          className="stack g2"
          onSubmit={async (e) => {
            e.preventDefault();
            setBusy(true);
            setErr(null);
            if (c.options.length && !pick) return setErr("Elige un paquete.");
            const r = await requestServiceAction(c.id, note, pick).catch(() => ({ ok: false, message: "No se pudo enviar. Intenta de nuevo." }));
            setBusy(false);
            if (!r.ok) return setErr(r.message);
            setAsking(false);
            setPick(null);
            onDone(r.message);
          }}
        >
          {c.options.length > 0 && (
            <fieldset className="srv-packs">
              <legend className="a-label">Elige tu paquete</legend>
              {c.options.map((o) => (
                <label key={o.id} className={`srv-pack${pick === o.id ? " on" : ""}`}>
                  <input type="radio" name={`${id}-pack`} value={o.id} checked={pick === o.id} onChange={() => setPick(o.id)} />
                  <span className="stack">
                    <b>{o.name}</b>
                    {o.details && <span className="a-cap">{o.details}</span>}
                  </span>
                  <span className="num">{c.included ? "Incluido" : priceText(o.price, c.billing)}</span>
                </label>
              ))}
            </fieldset>
          )}
          <label className="stack g1" htmlFor={`${id}-note`}>
            <span className="a-label">{isQuote(c) ? "Cuéntanos de tu marca y qué necesitas (opcional)" : "¿Algo que debamos saber? (opcional)"}</span>
            <textarea id={`${id}-note`} className="a-textarea" rows={3} maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} />
          </label>
          {err && <p className="a-err" role="alert">{err}</p>}
          <div className="row g2 wrap-row">
            <button type="button" className="a-btn sm" onClick={() => setAsking(false)} disabled={busy}>Cancelar</button>
            <button type="submit" className="a-btn primary sm" disabled={busy}>{busy ? "Enviando…" : "Enviar pedido"}</button>
          </div>
        </form>
      ) : (
        <button type="button" className="a-btn primary sm" onClick={() => setAsking(true)} style={{ alignSelf: "flex-start" }}>{isQuote(c) ? "Quiero una reunión" : "Lo quiero"}</button>
      )}
    </li>
  );
}

function MyService({ o, month, onChanged }: { o: ServiceOrder; month: string; onChanged: (m: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const recurring = o.billing !== "once";
  const doneNow = o.deliveries.filter((d) => d.on.startsWith(month)).length;
  const min = minEnd(o.acceptedAt, o.minMonths);
  const toggle = async (value: boolean) => {
    setBusy(true);
    setErr(null);
    const r = await noRenewAction(o.id, value).catch(() => ({ ok: false, message: "No se pudo guardar." }));
    setBusy(false);
    if (!r.ok) return setErr(r.message);
    onChanged(r.message);
  };
  return (
    <li className="srv-mine-item stack g2">
      <div className="row between g2 wrap-row">
        <div className="stack g1">
          <b>{o.name}</b>
          <span className="a-cap">
            {o.included ? "Incluido en tu plan" : awaitingQuote(o) ? "Por cotizar" : priceText(o.price, o.billing)} · pedido el {fmt(o.requestedAt)}
            {recurring && o.paidUntil && o.status === "active" && (o.cancelAtEnd ? ` · termina el ${fmt(o.paidUntil)}` : ` · se renueva el ${fmt(o.paidUntil)}`)}
            {recurring && min && o.status === "active" && !o.cancelAtEnd && ` · mínimo hasta el ${fmt(min)}`}
          </span>
        </div>
        <span className={`st ${STATUS_CLASS[o.status]}`}>{STATUS_LABEL[o.status]}</span>
      </div>
      {o.status === "requested" && (
        <p className="a-cap">
          {awaitingQuote(o) ? "Te escribimos para agendar la reunión y armar tu propuesta con precio. No se cobra nada hasta que la apruebes." : `Te escribimos para coordinar${o.price > 0 ? " y confirmar el precio" : ""}. Todavía no se cobra nada.`}
        </p>
      )}
      {o.payState === "failed" && o.status === "active" && <p className="plan-next" role="alert">No pudimos cobrar la renovación. Revisa o cambia tu tarjeta en Pago.</p>}
      {o.status === "paused" && <p className="a-sub">Está en pausa porque no se pudo cobrar. Escríbenos para retomarlo.</p>}
      {o.adminNote && <p className="a-sub">Nota del equipo de Shopin: {o.adminNote}</p>}
      {(o.deliveries.length > 0 || (o.status === "active" && o.monthlyTarget)) && (
        <div className="stack g1">
          <h3 className="a-label">
            {pluralLabel(o.deliveryLabel)}
            {o.monthlyTarget && o.status === "active" ? ` · este mes ${doneNow} de ${o.monthlyTarget}` : ""}
          </h3>
          {o.deliveries.length === 0 ? (
            <p className="a-cap">Aquí verás cada {o.deliveryLabel.toLowerCase()} apenas la registremos.</p>
          ) : (
            deliveriesByMonth(o.deliveries).map((m, i) => (
              <details key={m.month} className="srv-more" open={i === 0}>
                <summary>{monthName(m.month)} · {m.items.length}</summary>
                <ul className="srv-deliveries">
                  {m.items.map((d) => (
                    <li key={d.id}>
                      {safeUrl(d.url) ? <a href={safeUrl(d.url)!} target="_blank" rel="noreferrer">{d.title}</a> : d.title}
                      <span className="a-cap"> · {fmt(d.on)}{d.note ? ` · ${d.note}` : ""}</span>
                    </li>
                  ))}
                </ul>
              </details>
            ))
          )}
        </div>
      )}
      {(o.status === "requested" || (recurring && o.status === "active")) && (
        <div className="row g2 wrap-row">
          {o.status === "requested" ? (
            <button type="button" className="a-btn sm" disabled={busy} onClick={() => toggle(true)}>Retirar pedido</button>
          ) : o.cancelAtEnd ? (
            <button type="button" className="a-btn sm" disabled={busy} onClick={() => toggle(false)}>Seguir renovando</button>
          ) : (
            <button type="button" className="a-btn sm" disabled={busy} onClick={() => toggle(true)}>No renovar</button>
          )}
        </div>
      )}
      {err && <p className="a-err" role="alert">{err}</p>}
    </li>
  );
}
