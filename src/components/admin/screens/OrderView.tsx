"use client";

/* eslint-disable @next/next/no-img-element */
import { detailLabel } from "@/lib/catalog";
import Link from "next/link";
import { useState } from "react";
import { asset } from "@/lib/assets";
import { whatsappLink } from "@/lib/format";
import { money, ORDER_STATUS } from "@/lib/admin/format";
import type { OrderStatus } from "@/lib/admin/types";
import { useAdmin, useAdminCatalog, useOrders } from "../AdminContext";
import { useOrdersFromDb } from "../AdminOrders";
import { AdminPage, BackLink, DemoNote } from "../AdminPage";
import { AIAlert, AICheck, AIInfo, AILink, AIWhatsApp } from "../AdminIcons";
import { deliveryState, orderTotal } from "./OrdersView";
import { OrderReview } from "../OrderReview";
import { AiOrderMessage } from "../ai/AiOrderMessage";

/** Pasos del pedido. «Esperando delivery» y «En tránsito» solo aplican cuando se envía (no en recojo). */
const FLOW: OrderStatus[] = ["nuevo", "prep", "listo", "espera", "transito", "entregado"];
const PICKUP_FLOW: OrderStatus[] = ["nuevo", "prep", "listo", "entregado"];

export function waTo(phone: string, text?: string) {
  const digits = phone.replace(/\D/g, "");
  return whatsappLink(digits.length === 9 ? `+51${digits}` : phone, text);
}

export function OrderView({ id }: { id: string }) {
  const { bundle, toast } = useAdmin();
  const { tenant } = bundle;
  const { orders, update, hydrated } = useOrders();
  const { catalog } = useAdminCatalog();
  const fromDb = useOrdersFromDb();
  const [note, setNote] = useState("");
  const [realText, setRealText] = useState<string | null>(null);
  const [agreeText, setAgreeText] = useState<string | null>(null);
  const [agreeError, setAgreeError] = useState(false);
  const o = orders.find((x) => x.id === id);

  if (!o) {
    return (
      <AdminPage title="Pedido" back={{ href: "/admin/pedidos", label: "Pedidos" }}>
        <h1 className="a-h1">{hydrated ? "No encontramos este pedido" : "Cargando…"}</h1>
      </AdminPage>
    );
  }

  const now = () => "Ahora";
  const addLog = (t: string) => [{ t, when: now() }, ...o.log];
  const [sl, sc] = ORDER_STATUS[o.status];
  const subtotal = o.lines.reduce((s, l) => s + l.price * l.qty, 0);
  const has = o.deliveryReal !== null && o.deliveryReal !== undefined;
  const diff = has ? Math.round(((o.deliveryReal as number) - o.deliveryFee) * 100) / 100 : 0;
  const abs = money(Math.abs(diff));
  const [dl, dc] = deliveryState(o);
  const first = o.client.split(" ")[0];
  const wa = waTo(o.phone, `Hola ${first}, te escribimos de ${tenant.name} por tu pedido #${o.id}.`);
  const isPickup = o.district.toLowerCase().includes("recojo");
  const toAgree = !isPickup && !!o.deliveryToAgree;
  // Un pedido de recojo que igual quedó en un paso de envío sigue mostrando todos los pasos.
  const flow = isPickup && !["espera", "transito"].includes(o.status) ? PICKUP_FLOW : FLOW;
  const idx = flow.indexOf(o.status);
  const payLink = `${tenant.domain}/pagar/${o.id}-dif`;

  const setReal = (v: string) => {
    setRealText(v);
    const n = parseFloat(v.replace(",", "."));
    update(o.id, { deliveryReal: v.trim() === "" || !Number.isFinite(n) ? null : n, link: "none", refund: "none" });
  };

  const product = (pid: string) => catalog.products.find((p) => p.id === pid);
  const lineLabel = (pid: string) => catalog.lines.find((l) => l.id === product(pid)?.line)?.name ?? "";

  return (
    <AdminPage title={`Pedido #${o.id}`} back={{ href: "/admin/pedidos", label: "Pedidos" }} topRight={<span className={`st ${sc}`}>{sl}</span>}>
      <div className="a-head">
        <div className="stack g1">
          <BackLink href="/admin/pedidos" label="Pedidos" />
          <div className="row g3 wrap-row"><h1 className="a-h1">Pedido #{o.id}</h1><span className={`st ${sc}`}>{sl}</span><span className={`st ${o.payment === "Devuelto" ? "devuelto" : o.payment.startsWith("Pagado") ? "pagado" : "pend"}`}>{o.payment}</span></div>
          <p className="a-sub">{o.createdAt} · {o.client}</p>
        </div>
        <div className="row g2 wrap-row">
          {wa ? <a className="a-btn wa" href={wa} target="_blank" rel="noreferrer"><AIWhatsApp />Escribir por WhatsApp</a> : <button className="a-btn" type="button" disabled>WhatsApp sin número</button>}
          {o.paymentStatus === "pending" && (
            <button className="a-btn" type="button" onClick={() => { update(o.id, { paymentStatus: "paid", log: addLog("Pago confirmado por el equipo") }); toast(`Pedido #${o.id}: pago recibido`); }}>Marcar pago recibido</button>
          )}
          <button className="a-btn" type="button" onClick={() => window.print()}>Imprimir tarjeta</button>
          {fromDb && "dbId" in o && typeof o.dbId === "string" && <AiOrderMessage orderId={o.dbId} phone={o.phone} />}
        </div>
      </div>

      <section className="a-card" aria-labelledby="o-st">
        <div className="a-card-h">
          <h2 className="a-h2" id="o-st">Estado del pedido</h2>
          {o.status !== "cancelado" ? (
            <button className="a-btn sm ghost danger" type="button" onClick={() => { update(o.id, { status: "cancelado", log: addLog("Pedido cancelado") }); toast("Pedido cancelado"); }}>Cancelar pedido</button>
          ) : (
            <button className="a-btn sm" type="button" onClick={() => update(o.id, { status: "nuevo", log: addLog("Pedido reactivado") })}>Reactivar</button>
          )}
        </div>
        <div className={`stepper n${flow.length}`} role="group" aria-label="Cambiar estado">
          {flow.map((k, i) => (
            <button key={k} type="button" className={i === idx ? "on" : i < idx ? "done" : ""} aria-pressed={i === idx}
              onClick={() => { update(o.id, { status: k, log: addLog(`Estado cambiado a «${ORDER_STATUS[k][0]}»`) }); toast(`Pedido #${o.id}: ${ORDER_STATUS[k][0]}`); }}>
              {ORDER_STATUS[k][0]}
            </button>
          ))}
        </div>
        {o.status === "entregado" && !fromDb && (
          <div className="a-banner ok"><AICheck size="sm" /><span><b>Pedido entregado.</b> Le enviamos a {first} un mensaje de agradecimiento con el link para compartir su unboxing y etiquetar a @{tenant.instagram}.</span></div>
        )}
        {o.status === "cancelado" && <div className="a-banner warn"><AIAlert size="sm" /><span>Pedido cancelado. Si ya estaba pagado, registra la devolución al cliente.</span></div>}
      </section>

      {o.status === "entregado" && fromDb && "dbId" in o && typeof o.dbId === "string" && (
        <OrderReview orderId={o.dbId} client={o.client} phone={o.phone} email={o.email ?? ""} productSlugs={o.lines.map((l) => l.productId).filter(Boolean)} />
      )}

      <div className="a-cols">
        <div className="stack g5">
          {!isPickup && (
            <section className="a-card" aria-labelledby="o-del">
              <div className="a-card-h"><h2 className="a-h2" id="o-del">Delivery</h2><span className={`st ${dc}`}>{dl}</span></div>
              {toAgree && (
                <form
                  className="stack g3"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const n = parseFloat((agreeText ?? "").replace(",", "."));
                    if (!Number.isFinite(n) || n < 0) { setAgreeError(true); return; }
                    update(o.id, { agreeDelivery: n, log: addLog(`Delivery acordado con ${first} · ${money(n)}`) });
                    setAgreeText(null);
                    setAgreeError(false);
                  }}
                >
                  <div className="a-banner warn"><AIAlert size="sm" /><span><b>Delivery a coordinar{o.courier ? ` · ${o.courier}` : ""}.</b> {o.district} no tiene tarifa fija: acuerda el costo con {first} por WhatsApp y anótalo aquí. Se suma al total del pedido.</span></div>
                  <div className="a-grid2" style={{ alignItems: "end" }}>
                    <div className="a-field"><label htmlFor="d-agree">Delivery acordado</label><div className="a-prefix"><span>S/</span><input id="d-agree" inputMode="decimal" placeholder="0.00" value={agreeText ?? ""} onChange={(e) => { setAgreeText(e.target.value); setAgreeError(false); }} aria-invalid={agreeError || undefined} aria-describedby={agreeError ? "d-agree-err" : undefined} /></div>{agreeError && <span id="d-agree-err" className="a-cap" style={{ color: "#B42318" }}>Escribe el monto acordado.</span>}</div>
                    <div className="row g2 wrap-row">
                      <button className="a-btn primary" type="submit">Guardar delivery</button>
                      {wa && <a className="a-btn wa" href={waTo(o.phone, `Hola ${first}, te escribimos de ${tenant.name} para coordinar el delivery de tu pedido #${o.id} a ${o.district}${o.courier ? ` por ${o.courier}` : ""}.`) ?? "#"} target="_blank" rel="noreferrer"><AIWhatsApp />Coordinar por WhatsApp</a>}
                    </div>
                  </div>
                </form>
              )}
              <div className="dl">
                <div><span className="a-cap">{toAgree ? "Delivery" : o.deliveryAgreed ? "Acordado con el cliente" : "Estimado cobrado"}</span><b className="money">{toAgree ? "A coordinar" : money(o.deliveryFee)}</b><span className="a-cap">{[o.district, o.courier].filter(Boolean).join(" · ")}</span></div>
                <div><span className="a-cap">Real</span><b className="money">{has ? money(o.deliveryReal as number) : "—"}</b><span className="a-cap">{has ? "Registrado" : "Pendiente"}</span></div>
                <div><span className="a-cap">Diferencia</span><b className={`money ${toAgree || !has ? "" : diff > 0 ? "delta-up" : diff < 0 ? "delta-down" : "delta-zero"}`}>{!toAgree && has ? `${diff > 0 ? "+ " : diff < 0 ? "− " : ""}${abs}` : "—"}</b><span className="a-cap">{toAgree ? "Primero acuerda el delivery" : !has ? "Registra el costo real" : diff > 0 ? "Cobrar al cliente" : diff < 0 ? "Devolver al cliente" : "Todo cuadra"}</span></div>
              </div>
              <div className="a-grid2" style={{ alignItems: "end" }}>
                <div className="a-field"><label htmlFor="d-real">Costo real del delivery</label><div className="a-prefix"><span>S/</span><input id="d-real" inputMode="decimal" placeholder="0.00" value={realText ?? (has ? String(o.deliveryReal) : "")} onChange={(e) => setReal(e.target.value)} onBlur={() => setRealText(null)} /></div></div>
                <div className="row g2 wrap-row"><span className="a-cap">Rápido:</span>
                  {(toAgree ? [] : [o.deliveryFee - 2, o.deliveryFee, o.deliveryFee + 5]).filter((n) => n >= 0).map((n) => (
                    <button key={n} className="a-chip" type="button" onClick={() => { setReal(String(n)); setRealText(null); }}>{money(n).replace(".00", "")}</button>
                  ))}
                </div>
              </div>
              {!toAgree && has && diff > 0 && o.link === "none" && (
                <div className="stack g3">
                  <div className="a-banner warn"><AIAlert size="sm" /><span>El delivery real salió <b>{abs} más</b> que lo cobrado. Genera un link para que {first} pague solo la diferencia.</span></div>
                  <button className="a-btn primary block" type="button" onClick={() => update(o.id, { link: "pend", log: addLog(`Link de pago por diferencia generado · ${abs}`) })}><AILink size="sm" />Generar link de pago por diferencia · {abs}</button>
                </div>
              )}
              {!toAgree && has && diff > 0 && o.link !== "none" && (
                <div className="stack g3">
                  <div className="linkbox"><AILink size="sm" /><span>{payLink}</span><button className="a-btn sm" type="button" onClick={() => { navigator.clipboard?.writeText(payLink); toast("Link copiado"); }}>Copiar</button></div>
                  <div className="row g2 wrap-row">
                    {wa && <a className="a-btn wa grow" href={waTo(o.phone, `Hola ${first}, el delivery de tu pedido #${o.id} costó ${abs} más. Puedes pagar la diferencia aquí: ${payLink}`) ?? "#"} target="_blank" rel="noreferrer"><AIWhatsApp />Enviar link por WhatsApp</a>}
                    {o.link === "pend" && <button className="a-btn grow" type="button" onClick={() => update(o.id, { link: "pagado", log: addLog(`Diferencia pagada · ${abs}`) })}>Simular pago recibido</button>}
                  </div>
                  <p className="a-cap">El estado cambia a «Pagado» solo cuando la pasarela confirma el pago, y te llega una alerta.</p>
                </div>
              )}
              {!toAgree && has && diff < 0 && o.refund !== "devuelto" && (
                <div className="stack g3">
                  <div className="a-banner info"><AIInfo size="sm" /><span>El delivery real salió <b>{abs} menos</b>. Registra la devolución a {first}.</span></div>
                  {o.refund === "none" && <button className="a-btn primary block" type="button" onClick={() => update(o.id, { refund: "pend", log: addLog(`Devolución registrada · ${abs}`) })}>Registrar devolución · {abs}</button>}
                  {o.refund === "pend" && <button className="a-btn block" type="button" onClick={() => update(o.id, { refund: "devuelto", log: addLog(`Devolución realizada · ${abs}`) })}>Marcar como devuelto</button>}
                </div>
              )}
              {!toAgree && has && diff === 0 && <div className="a-banner ok"><AICheck size="sm" /><span>El costo real coincide con lo cobrado. No hay diferencia.</span></div>}
            </section>
          )}

          <section className="a-card" aria-labelledby="o-prod">
            <h2 className="a-h2" id="o-prod">Productos</h2>
            {o.lines.map((l, i) => {
              const p = product(l.productId);
              const v = p?.variants.find((x) => x.id === l.variantId);
              return (
                <div className="row g3" key={i}>
                  <span className="av lg">{p?.images[0] && <img src={asset(tenant.slug, p.images[0])} alt="" />}</span>
                  <div className="grow"><b>{p?.name ?? l.name ?? l.productId}</b><p className="a-cap">{[lineLabel(l.productId), v?.label ?? l.variantLabel].filter(Boolean).join(" · ")} · x{l.qty}</p>{l.details?.map((d, j) => <p key={j} style={{ fontSize: 14 }}>{detailLabel(d.q)} <b>{d.a}</b></p>)}{l.campaign && <p className="a-cap">Precio de campaña «{l.campaign}»{l.listPrice ? ` · regular ${money(l.listPrice)}` : ""}</p>}</div>
                  <span className="money" style={{ fontWeight: 700 }}>{money(l.price * l.qty)}</span>
                </div>
              );
            })}
            <hr className="a-hr" />
            <dl className="kv" style={{ gridTemplateColumns: "minmax(0, 1fr) auto" }}>
              <dt>Subtotal</dt><dd className="money">{money(subtotal)}</dd>
              <dt>{isPickup ? "Recojo" : toAgree ? "Delivery" : o.deliveryAgreed ? "Delivery acordado" : "Delivery estimado"}</dt><dd className="money">{toAgree ? "A coordinar" : money(o.deliveryFee)}</dd>
              <dt><b style={{ color: "var(--a-text)" }}>Total cobrado</b></dt><dd className="money"><b>{money(orderTotal(o))}{toAgree ? " + delivery" : ""}</b></dd>
            </dl>
          </section>
        </div>

        <div className="stack g5">
          <section className="a-card" aria-labelledby="o-cli">
            <h2 className="a-h2" id="o-cli">Cliente y entrega</h2>
            <dl className="kv">
              <dt>Cliente</dt><dd>{o.client}</dd>
              <dt>Celular</dt><dd>{o.phone}</dd>
              {o.email && <><dt>Correo</dt><dd>{o.email}</dd></>}
              {o.marketing !== undefined && <><dt>Promociones</dt><dd>{o.marketing ? "Acepta recibirlas" : "No las pidió"}</dd></>}
              {o.address && <><dt>Dirección</dt><dd>{o.address}</dd></>}
              {o.reference && <><dt>Referencia</dt><dd>{o.reference}</dd></>}
              <dt>{isPickup ? "Entrega" : "Fecha preferida"}</dt><dd>{isPickup ? `${o.district} · ${o.date}` : o.date}</dd>
              <dt>Comprobante</dt><dd>{o.doc}</dd>
            </dl>
            {o.gift && <div className="gift-note"><p className="a-label" style={{ marginBottom: 4 }}>Mensaje para la tarjeta</p><p>“{o.gift}”</p></div>}
          </section>
          <section className="a-card" aria-labelledby="o-notes">
            <h2 className="a-h2" id="o-notes">Notas internas</h2>
            <textarea className="a-textarea" placeholder="Solo las ve el equipo" aria-label="Nueva nota interna" value={note} onChange={(e) => setNote(e.target.value)} />
            <button className="a-btn sm" type="button" style={{ alignSelf: "flex-start" }} disabled={!note.trim()} onClick={() => { update(o.id, { notes: [{ who: "Equipo", when: "ahora", text: note.trim() }, ...o.notes] }); setNote(""); }}>Agregar nota</button>
            <div className="log">
              {o.notes.map((n, i) => <div key={i}><i /><span><b>{n.who}</b> · {n.when}<br />{n.text}</span></div>)}
            </div>
          </section>
          <section className="a-card" aria-labelledby="o-log">
            <h2 className="a-h2" id="o-log">Actividad</h2>
            <div className="log">
              {o.log.map((l, i) => <div key={i}><i className="on" /><span>{l.t}<br /><span className="a-cap">{l.when}</span></span></div>)}
              {!o.log.length && <p className="a-cap">Sin actividad registrada.</p>}
            </div>
          </section>
          {!fromDb && <DemoNote>Pedido de ejemplo. Los cambios se guardan en este navegador.</DemoNote>}
          <Link className="a-btn ghost sm" href="/admin/pedidos" style={{ alignSelf: "flex-start" }}>← Volver a pedidos</Link>
        </div>
      </div>
    </AdminPage>
  );
}
