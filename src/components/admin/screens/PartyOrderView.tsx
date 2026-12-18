"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { Fragment } from "react";
import { CITAS_ADMIN_ROUTE, MODALITY_LABEL, fmtMinutes, fmtWhen, type Modality } from "@/lib/agendas";
import { asset } from "@/lib/assets";
import { money, partyStatus } from "@/lib/admin/format";
import { useAdmin, useParty } from "../AdminContext";
import { useOrdersFromDb } from "../AdminOrders";
import { AdminPage, DemoNote } from "../AdminPage";
import { AICheck, AIInfo, AIWhatsApp } from "../AdminIcons";
import { waTo } from "./OrderView";
import { ArrangementOrderDetail } from "@/custom-pages/configurador-arreglos/OrderDetail";
import { AiTip } from "../ai/AiTip";
import { withBase } from "@/lib/basePath";

/** Detalle de un pedido para fiesta (cotización) o de un mensaje del formulario de Contacto. Vive dentro de Pedidos: /admin/pedidos/<id>. */
export function PartyOrderView({ id }: { id: string }) {
  const { bundle, toast } = useAdmin();
  const { tenant } = bundle;
  const { requests, update, hydrated } = useParty();
  const fromDb = useOrdersFromDb();
  const cur = requests.find((r) => r.id === id);
  const label = tenant.customOrder.adminShort ?? tenant.customOrder.adminLabel ?? tenant.customOrder.label;

  if (!cur) {
    return (
      <AdminPage title="Pedido" back={{ href: "/admin/pedidos", label: "Pedidos" }}>
        <h1 className="a-h1">{hydrated ? "No encontramos este pedido" : "Cargando…"}</h1>
      </AdminPage>
    );
  }

  const price = parseFloat(cur.price) || 0;
  const fee = parseFloat(cur.deliveryFee) || 0;
  const first = cur.name.split(" ")[0] ?? "";
  const [sl, sc] = partyStatus(cur);
  const ap = cur.appointment;
  const title = ap ? `Cita ${cur.id}` : cur.contact ? `Mensaje ${cur.id}` : cur.arrangement ? `Arreglo a medida ${cur.id}` : cur.quote ? `Cotización ${cur.id}` : `Pedido ${cur.id}`;
  const tag = ap ? "Cita" : cur.quote ? "Cotización" : label;

  return (
    <AdminPage title={title} back={ap ? { href: "/admin/citas", label: "Citas" } : cur.contact ? { href: "/admin/mensajes", label: "Mensajes" } : { href: "/admin/pedidos", label: "Pedidos" }}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">{title} <span className="st nuevo" style={{ verticalAlign: "middle" }}>{tag}</span></h1>
          <p className="a-sub">Recibido {cur.when}{ap ? ` · reservada en «${ap.agenda}»` : cur.quote ? ` · pedido de cotización de «${cur.quote.product}»` : ` · ${tenant.customOrder.description}`}</p>
        </div>
      </div>
      <div className="stack g5" style={{ maxWidth: 820 }}>
      <section className="stack g5" aria-label={`Detalle de ${cur.name}`}>
        <div className="a-card">
          <div className="a-card-h" style={{ alignItems: "flex-start" }}>
            <div className="stack g1"><p className="a-cap">{cur.id} · {cur.when}</p><h2 className="a-h2" style={{ fontSize: 20 }}>{cur.name}</h2><p className="a-cap">{cur.phone} · {cur.mail}</p></div>
            <span className={`st ${sc}`}>{sl}</span>
          </div>
          {ap ? (
            <dl className="kv">
              <dt>Cuándo</dt><dd>{ap.startsAt ? fmtWhen(ap.startsAt) : "—"}{ap.minutes ? ` · ${fmtMinutes(ap.minutes)}` : ""}</dd>
              <dt>Tipo de cita</dt><dd>{ap.type || "—"}</dd>
              <dt>Agenda</dt><dd>{ap.agenda}{ap.modality ? ` · ${MODALITY_LABEL[ap.modality as Modality] ?? ap.modality}` : ""}</dd>
              {ap.product && <><dt>Producto</dt><dd>{ap.product}</dd></>}
              <dt>Datos</dt><dd>Autorizó el uso de sus datos{ap.marketing ? " y quiere recibir novedades" : " (no quiere novedades)"}</dd>
            </dl>
          ) : cur.arrangement ? (
            <ArrangementOrderDetail req={cur} dbId={(cur as { dbId?: string }).dbId} />
          ) : cur.quote ? (
            <dl className="kv">
              <dt>Producto</dt><dd>{cur.quote.productId ? <a href={withBase(`/p/${cur.quote.productId}`)} target="_blank" rel="noreferrer">{cur.quote.product}</a> : cur.quote.product}</dd>
              {cur.quote.answers.map((a, i) => <Fragment key={i}><dt>{a.q}</dt><dd>{a.a}</dd></Fragment>)}
              <dt>Para cuándo</dt><dd>{cur.date || "—"}</dd>
              <dt>Presupuesto</dt><dd>{cur.quote.budget || "—"}</dd>
              <dt>Datos</dt><dd>Autorizó el uso de sus datos{cur.quote.marketing ? " y quiere recibir novedades" : " (no quiere novedades)"}</dd>
            </dl>
          ) : cur.contact ? (
            <dl className="kv">
              <dt>Motivo</dt><dd>{cur.reason || "—"}</dd>
            </dl>
          ) : (
          <dl className="kv">
            {cur.box && <><dt>Caja</dt><dd>{cur.box}</dd></>}
            <dt>Cantidad</dt><dd>{cur.qty}</dd>
            <dt>Cada caja</dt><dd>{cur.size}</dd>
            <dt>Extras</dt><dd>{cur.extras}</dd>
            {cur.theme && <><dt>Temática</dt><dd>{cur.theme}</dd></>}
            <dt>Fecha</dt><dd>{cur.date}</dd>
            <dt>Entrega</dt><dd>{cur.district}</dd>
          </dl>
          )}
          {cur.idea && <div style={{ background: "#F5F5F2", borderRadius: 10, padding: "12px 14px" }}><p className="a-label" style={{ marginBottom: 4 }}>{cur.contact || cur.quote || ap ? "Mensaje" : "Comentarios"}</p><p style={{ whiteSpace: "pre-wrap" }}>{cur.idea}</p></div>}
          {cur.refs.length > 0 && (
            <>
              <p className="a-label">Fotos de referencia ({cur.refs.length})</p>
              <div className="refs">{cur.refs.map((r, i) => <div key={i}><img src={asset(tenant.slug, r)} alt={`Referencia ${i + 1}`} /></div>)}</div>
            </>
          )}
          <div className="row g2 wrap-row">
            {waTo(cur.phone) ? <a className="a-btn wa" href={waTo(cur.phone, cur.contact ? `Hola ${first}, te escribimos de ${tenant.name} por tu mensaje.` : ap ? `Hola ${first}, te escribimos de ${tenant.name} por tu cita del ${ap.startsAt ? fmtWhen(ap.startsAt) : ""} (${cur.id}).` : cur.quote ? `Hola ${first}, te escribimos de ${tenant.name} por tu pedido de cotización de ${cur.quote.product} (${cur.id}).` : `Hola ${first}, te escribimos de ${tenant.name} por tu pedido ${cur.id}.`) ?? "#"} target="_blank" rel="noreferrer"><AIWhatsApp />Responder por WhatsApp</a> : null}
            {cur.contact && cur.status === "nueva" && <button className="a-btn" type="button" onClick={() => { update(cur.id, { status: "cotizada" }); toast("Marcado como respondido"); }}><AICheck size="sm" />Marcar como respondido</button>}
            {cur.contact && cur.status !== "nueva" && <button className="a-btn" type="button" onClick={() => update(cur.id, { status: "nueva" })}>Volver a «Nuevo»</button>}
            {ap && <Link className="a-btn primary" href={`${CITAS_ADMIN_ROUTE}?cita=${encodeURIComponent(cur.id)}`}>Abrir en Citas</Link>}
            {!ap && cur.status !== "descartada" && <button className="a-btn danger" type="button" onClick={() => { update(cur.id, { status: "descartada" }); toast("Descartado"); }}>Descartar</button>}
          </div>
        </div>

        {!cur.contact && !ap && (
        <div className="a-card">
          <h2 className="a-h2">Cotización</h2>
          <div className="a-grid2">
            <div className="a-field"><label htmlFor="q-p">Precio total</label><div className="a-prefix"><span>S/</span><input id="q-p" inputMode="decimal" value={cur.price} onChange={(e) => update(cur.id, { price: e.target.value })} /></div></div>
            <div className="a-field"><label htmlFor="q-d">Delivery estimado</label><div className="a-prefix"><span>S/</span><input id="q-d" inputMode="decimal" value={cur.deliveryFee} onChange={(e) => update(cur.id, { deliveryFee: e.target.value })} /></div></div>
          </div>
          <div className="a-field"><label htmlFor="q-n">Descripción de la propuesta</label><textarea id="q-n" className="a-textarea" value={cur.proposal} onChange={(e) => update(cur.id, { proposal: e.target.value })} /></div>
          {(cur as { dbId?: string }).dbId && <AiTip key={cur.id} kind="proposal" label="Armar la propuesta" busyLabel="Armando la propuesta…" input={{ ref: (cur as { dbId?: string }).dbId }} onDraft={(t) => update(cur.id, { proposal: t })} what="Tu Asesor IA lee el pedido y arma 2 o 3 alternativas con productos y precios reales de tu catálogo, más el mensaje listo para mandar por WhatsApp." />}
          {cur.status === "nueva" && (
            <button className="a-btn" type="button" disabled={!price} onClick={() => { update(cur.id, { status: "cotizada" }); toast("Marcado como cotizado"); }}>Marcar como cotizado y enviar por WhatsApp</button>
          )}
          {cur.status === "cotizada" && (
            <>
              <div className="a-banner info"><AIInfo size="sm" /><span>¿El cliente aceptó? Genera el link de pago por <b>{money(price + fee)}</b>.</span></div>
              <button className="a-btn primary" type="button" onClick={() => { update(cur.id, { status: "aceptada" }); toast("Link de pago generado"); }}>Aceptar y generar link de pago</button>
            </>
          )}
          {cur.status === "aceptada" && (
            <div className="a-banner ok"><AICheck size="sm" /><span>Aceptado. Link de pago: <b>{tenant.domain}/pagar/{cur.id}</b>. Pasa a «Nuevo» cuando se pague.</span></div>
          )}
          {cur.status === "descartada" && <button className="a-btn" type="button" onClick={() => update(cur.id, { status: "nueva" })}>Volver a «Nuevo»</button>}
        </div>
        )}
        {!fromDb && <DemoNote>Solicitudes de ejemplo. Los cambios se guardan en este navegador.</DemoNote>}
      </section>
      </div>
    </AdminPage>
  );
}
