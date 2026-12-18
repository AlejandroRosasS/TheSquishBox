"use client";

import Link from "next/link";
import { useState, useSyncExternalStore, type DragEvent } from "react";
import { money, ORDER_STATUS, partyStatus } from "@/lib/admin/format";
import type { DemoOrder, OrderStatus, PartyRequest, PartyStatus } from "@/lib/admin/types";
import { useAdmin, useOrders, useParty } from "../AdminContext";
import { deliveryState, orderTotal, partyKind, partySummary, partyWhen } from "./OrdersView";

/** Grupo de visibilidad: un estado del pedido, o «party» para toda la sección de mensajes/citas/cotizaciones. */
export type Group = OrderStatus | "party";

/** El flujo, de arriba hacia abajo: lo nuevo primero. */
export const LANE_ORDER: OrderStatus[] = ["nuevo", "prep", "listo", "espera", "transito", "entregado", "cancelado"];
const SHIP_ONLY: OrderStatus[] = ["espera", "transito"];
/** Carriles «cerrados»: muestran los más recientes y el resto a un toque. */
const CAP = 8;

const APPT_LANE: Record<string, PartyStatus> = { pending: "nueva", confirmed: "cotizada", done: "aceptada", no_show: "descartada", cancelled: "descartada" };
/** Carril de una solicitud (las citas siguen el estado de la cita). */
const partyLane = (r: PartyRequest): PartyStatus => (r.appointment ? APPT_LANE[r.appointment.status] ?? "nueva" : r.status);

/** Grupo de visibilidad de una solicitud: «Respondido» de Contacto cuenta como cerrado. */
export function partyGroup(r: PartyRequest): OrderStatus {
  const lane = partyLane(r);
  if (lane === "nueva") return "nuevo";
  if (lane === "descartada") return "cancelado";
  if (lane === "aceptada") return "entregado";
  return r.contact ? "entregado" : "prep";
}

const isPickup = (o: DemoOrder) => o.district.toLowerCase().includes("recojo");

type Props = {
  orders: DemoOrder[];
  parties: PartyRequest[];
  hidden: Group[];
  showParties: boolean;
  partyLabel: string;
  contactForm: boolean;
  itemsOf: (o: DemoOrder) => string;
};

type Drag = { kind: "order" | "party"; id: string } | null;

export function OrdersBoard({ orders, parties, hidden, showParties, partyLabel, contactForm, itemsOf }: Props) {
  const { toast } = useAdmin();
  const { orders: all, update } = useOrders();
  const { requests, update: updateParty } = useParty();
  const [drag, setDrag] = useState<Drag>(null);
  const [over, setOver] = useState<string>("");
  const [open, setOpen] = useState<string[]>([]);
  const now = useNow();

  const moveOrder = (id: string, k: OrderStatus) => {
    const o = all.find((x) => x.id === id);
    if (!o || o.status === k) return;
    if (isPickup(o) && SHIP_ONLY.includes(k)) { toast(`El pedido #${id} es de recojo: no pasa por delivery`); return; }
    if (k === "cancelado" && !window.confirm(`¿Cancelar el pedido #${id}? Si ya estaba pagado, recuerda registrar la devolución.`)) return;
    const t = k === "cancelado" ? "Pedido cancelado" : o.status === "cancelado" ? `Pedido reactivado · ${ORDER_STATUS[k][0]}` : `Estado cambiado a «${ORDER_STATUS[k][0]}»`;
    update(id, { status: k, log: [{ t, when: "Ahora" }, ...o.log] });
    toast(`Pedido #${id}: ${ORDER_STATUS[k][0]}`);
  };
  const moveParty = (id: string, k: PartyStatus) => {
    const r = requests.find((x) => x.id === id);
    if (!r || r.appointment || r.status === k) return;
    if (k === "descartada" && !window.confirm(`¿Descartar #${id}?`)) return;
    updateParty(id, { status: k });
    toast(`#${id}: ${partyStatus({ status: k, contact: r.contact })[0]}`);
  };

  const onDrop = (e: DragEvent, lane: string) => {
    e.preventDefault();
    setOver("");
    const d = drag;
    setDrag(null);
    if (!d) return;
    if (d.kind === "order" && !lane.startsWith("p:")) moveOrder(d.id, lane as OrderStatus);
    if (d.kind === "party" && lane.startsWith("p:")) moveParty(d.id, lane.slice(2) as PartyStatus);
  };
  /** ¿Se puede soltar lo que se está arrastrando en este carril? */
  const accepts = (lane: string) => {
    if (!drag) return false;
    if (drag.kind === "party") return lane.startsWith("p:");
    if (lane.startsWith("p:")) return false;
    const o = all.find((x) => x.id === drag.id);
    return !(o && isPickup(o) && SHIP_ONLY.includes(lane as OrderStatus));
  };
  const laneProps = (lane: string) => ({
    onDragOver: (e: DragEvent) => { if (accepts(lane)) { e.preventDefault(); e.dataTransfer.dropEffect = "move"; if (over !== lane) setOver(lane); } },
    onDragLeave: (e: DragEvent) => { if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((v) => (v === lane ? "" : v)); },
    onDrop: (e: DragEvent) => onDrop(e, lane),
  });
  const dragProps = (kind: "order" | "party", id: string) => ({
    draggable: true,
    onDragStart: (e: DragEvent) => { e.dataTransfer.effectAllowed = "move"; e.dataTransfer.setData("text/plain", `#${id}`); setDrag({ kind, id }); },
    onDragEnd: () => { setDrag(null); setOver(""); },
  });

  const ago = (iso?: string) => {
    if (!iso || !now) return "";
    const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
    if (m < 60) return m <= 1 ? "recién" : `hace ${m} min`;
    const h = Math.round(m / 60);
    if (h < 24) return `hace ${h} h`;
    const d = Math.round(h / 24);
    return d === 1 ? "ayer" : `hace ${d} días`;
  };
  const payPill = (o: DemoOrder & { paymentStatus?: string }): [string, string] => {
    const s = o.paymentStatus ?? (o.payment.startsWith("Pagado") ? "paid" : o.payment === "Devuelto" ? "refunded" : "pending");
    if (s === "paid") return ["Pagado", "pagado"];
    if (s === "refunded") return ["Devuelto", "devuelto"];
    if (s === "failed") return ["Pago fallido", "error"];
    return ["Pago por confirmar", "pend"];
  };

  const capped = <T,>(lane: string, list: T[], closed: boolean) => (closed && !open.includes(lane) ? list.slice(0, CAP) : list);
  const more = (lane: string, total: number, closed: boolean) =>
    closed && total > CAP && !open.includes(lane) ? (
      <button className="a-btn sm ghost kb-more" type="button" onClick={() => setOpen((v) => [...v, lane])}>Ver {total - CAP} más</button>
    ) : null;

  const storeLanes = LANE_ORDER.filter((k) => !hidden.includes(k));
  const partyLanes: [PartyStatus, string, OrderStatus][] = (
    [
      ["nueva", contactForm ? "Por responder" : "Nuevo", "nuevo"],
      ["cotizada", contactForm ? "Respondido" : "Cotizado", contactForm ? "entregado" : "prep"],
      ["aceptada", "Aceptado", "entregado"],
      ["descartada", "Descartado", "cancelado"],
    ] as [PartyStatus, string, OrderStatus][]
  ).filter(([k, , g]) => (!hidden.includes(g) || parties.some((r) => partyLane(r) === k)) && (k !== "aceptada" || !contactForm || parties.some((r) => partyLane(r) === k)));

  return (
    <div className="kb">
      <section className="kb-board" aria-label="Pedidos de la tienda">
        {storeLanes.map((k) => {
          const list = orders.filter((o) => o.status === k);
          const closed = k === "entregado" || k === "cancelado";
          const [label] = ORDER_STATUS[k];
          const lane = k;
          return (
            <section key={k} className={`kb-lane ${over === lane ? "over" : ""} ${drag && !accepts(lane) ? "no" : ""} ${list.length ? "" : "empty"}`} data-st={k} aria-label={`${label}: ${list.length}`} {...laneProps(lane)}>
              <h2 className="kb-lane-h"><span className="kb-dot" aria-hidden="true" />{label}<span className="n">{list.length}</span></h2>
              <div className="kb-cards">
                {capped(lane, list, closed).map((o) => {
                  const [pl, pc] = payPill(o);
                  const [dl, dc] = deliveryState(o);
                  const diff = dc === "pend" || dl.startsWith("Devolver");
                  const pickup = isPickup(o);
                  return (
                    <article key={o.id} className={`kb-card ${drag?.id === o.id ? "dragging" : ""}`} {...dragProps("order", o.id)}>
                      <div className="kb-top">
                        <Link className="kb-id" href={`/admin/pedidos/${o.id}`} draggable={false}>#{o.id}</Link>
                        <span className="a-cap">{ago((o as { createdIso?: string }).createdIso)}</span>
                      </div>
                      <b className="kb-name">{o.client}</b>
                      <span className="a-cap kb-items">{itemsOf(o)}</span>
                      <span className="a-cap">{pickup ? o.district : `Delivery · ${o.district}`}{o.date ? ` · ${o.date}` : ""}</span>
                      <div className="kb-meta">
                        <b className="money">{money(orderTotal(o))}</b>
                        {k !== "cancelado" && <span className={`st ${pc}`}>{pl}</span>}
                        {diff && k !== "cancelado" && <span className={`st ${dc}`}>{dl}</span>}
                      </div>
                      <label className="kb-move">
                        <span className="sr-only">Mover pedido #{o.id} a</span>
                        <select className={`st ${k}`} value={k} onChange={(e) => moveOrder(o.id, e.target.value as OrderStatus)}>
                          {LANE_ORDER.filter((s) => s === k || !(pickup && SHIP_ONLY.includes(s))).map((s) => <option key={s} value={s}>{ORDER_STATUS[s][0]}</option>)}
                        </select>
                      </label>
                    </article>
                  );
                })}
                {!list.length && <p className="kb-empty a-cap">{drag && accepts(lane) ? "Suelta aquí" : "Sin pedidos ahora"}</p>}
              </div>
              {more(lane, list.length, closed)}
            </section>
          );
        })}
      </section>

      {showParties && (
        <section className="kb-board" aria-labelledby="kb-party">
          <h2 className="a-h2 kb-sec" id="kb-party">{partyLabel}</h2>
          {partyLanes.map(([k, label, g]) => {
            const list = parties.filter((r) => partyLane(r) === k);
            const lane = `p:${k}`;
            const closed = g === "entregado" || g === "cancelado";
            return (
              <section key={k} className={`kb-lane ${over === lane ? "over" : ""} ${drag && !accepts(lane) ? "no" : ""} ${list.length ? "" : "empty"}`} data-st={g} aria-label={`${label}: ${list.length}`} {...laneProps(lane)}>
                <h3 className="kb-lane-h"><span className="kb-dot" aria-hidden="true" />{label}<span className="n">{list.length}</span></h3>
                <div className="kb-cards">
                  {capped(lane, list, closed).map((r) => {
                    const [sl, sc] = partyStatus(r);
                    const total = (parseFloat(r.price) || 0) + (parseFloat(r.deliveryFee) || 0);
                    const when = partyWhen(r);
                    return (
                      <article key={r.id} className={`kb-card ${drag?.id === r.id ? "dragging" : ""}`} {...(r.appointment ? {} : dragProps("party", r.id))}>
                        <div className="kb-top">
                          <Link className="kb-id" href={`/admin/pedidos/${r.id}`} draggable={false}>#{r.id}</Link>
                          <span className="a-cap">{r.when}</span>
                        </div>
                        <span className="row g2"><b className="kb-name">{r.name}</b><span className="st nuevo">{partyKind(r, partyLabel)}</span></span>
                        <span className="a-cap kb-items">{partySummary(r) || "—"}</span>
                        {when && <span className="a-cap">{when}</span>}
                        {total > 0 && <div className="kb-meta"><b className="money">{money(total)}</b></div>}
                        {r.appointment ? (
                          <span className={`st ${sc} kb-fixed`}>{sl}</span>
                        ) : (
                          <label className="kb-move">
                            <span className="sr-only">Mover #{r.id} a</span>
                            <select className={`st ${sc}`} value={r.status} onChange={(e) => moveParty(r.id, e.target.value as PartyStatus)}>
                              {(["nueva", "cotizada", ...(r.contact ? [] : ["aceptada"]), "descartada"] as PartyStatus[]).concat(r.contact && r.status === "aceptada" ? ["aceptada"] : []).map((s) => (
                                <option key={s} value={s}>{partyStatus({ status: s, contact: r.contact })[0]}</option>
                              ))}
                            </select>
                          </label>
                        )}
                      </article>
                    );
                  })}
                  {!list.length && <p className="kb-empty a-cap">{drag && accepts(lane) ? "Suelta aquí" : "Nada por aquí"}</p>}
                </div>
                {more(lane, list.length, closed)}
              </section>
            );
          })}
          <p className="a-cap">Las citas cambian de estado desde su ficha.</p>
        </section>
      )}
    </div>
  );
}

/** Hora actual (al minuto) solo en el navegador: en el prerender vale 0 y no se muestra «hace…». */
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;
const subscribeMinute = (cb: () => void) => { const t = setInterval(cb, 60_000); return () => clearInterval(t); };
function useNow() {
  return useSyncExternalStore(subscribeMinute, minuteNow, () => 0);
}
