"use client";

import { MODALITY_LABEL, fmtTime, limaDate, limaTime, type Modality } from "@/lib/agendas";
import { dayLabel } from "@/lib/db/orders";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { DELIVERY_STATUS, money, ORDER_STATUS, partyStatus } from "@/lib/admin/format";
import type { DemoOrder, OrderStatus, PartyRequest } from "@/lib/admin/types";
import { useAdmin, useAdminCatalog, useOrders, useParty } from "../AdminContext";
import { AdminPage } from "../AdminPage";
import { AIBell, AIPlus, AISearch } from "../AdminIcons";
import { useInventory } from "../AdminInventory";
import { useToday } from "@/lib/useToday";
import { OrdersBoard, LANE_ORDER, isStale, partyGroup, useNow, type Group } from "./OrdersBoard";
import { AiTip } from "../ai/AiTip";

export const orderTotal = (o: DemoOrder) => o.lines.reduce((s, l) => s + l.price * l.qty, 0) + o.deliveryFee;

/** Estado del delivery calculado a partir del costo real registrado. */
export function deliveryState(o: DemoOrder & { link?: string; refund?: string }): [string, string] {
  if (o.district.toLowerCase().includes("recojo")) return DELIVERY_STATUS.taller;
  if (o.deliveryToAgree) return ["Delivery a coordinar", "pend"];
  if (o.deliveryReal === null || o.deliveryReal === undefined) return DELIVERY_STATUS.pendconf;
  const diff = o.deliveryReal - o.deliveryFee;
  if (diff === 0) return DELIVERY_STATUS.ok;
  if (diff > 0) return o.link === "pagado" ? DELIVERY_STATUS.pagado : [`Cobrar ${money(diff)}`, "pend"];
  return o.refund === "devuelto" ? [`Devuelto ${money(-diff)}`, "devuelto"] : [`Devolver ${money(-diff)}`, "devuelto"];
}

/** Grupos de estado que se pueden mostrar u ocultar (los mensajes de Contacto, citas y cotizaciones caen en el grupo equivalente). */
const HIDE_KEY = "admin:orders-hide";
const VIEW_KEY = "admin:orders-view";
/** Por defecto se esconden los cancelados y descartados: la pantalla muestra lo que hay que atender. */
const DEFAULT_HIDDEN: Group[] = ["cancelado"];

/** Preferencia guardada en este navegador (localStorage), sin romper la hidratación. */
const prefListeners = new Set<() => void>();
function usePref(key: string, fallback: string): [string, (v: string) => void] {
  const subscribe = (cb: () => void) => { prefListeners.add(cb); return () => { prefListeners.delete(cb); }; };
  const read = () => { try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; } };
  const value = useSyncExternalStore(subscribe, read, () => fallback);
  const set = (v: string) => { try { localStorage.setItem(key, v); } catch { /* modo privado */ } prefListeners.forEach((cb) => cb()); };
  return [value, set];
}

export function OrdersView() {
  const { bundle } = useAdmin();
  const { customOrder } = bundle.tenant;
  const { orders } = useOrders();
  const { requests } = useParty();
  // Pedidos = compras, cotizaciones y pedidos a medida. Los mensajes de Contacto van en Mensajes y las citas en Citas.
  const parties: PartyRequest[] = requests.filter((r) => !r.contact && !r.appointment && (customOrder.enabled || !!r.quote || !!r.arrangement));
  const nMessages = customOrder.enabled ? requests.filter((r) => r.contact && r.status === "nueva").length : 0;
  const partyLabel = customOrder.adminShort ?? customOrder.label;
  const contactForm = customOrder.form === "contact";
  const partyTitle = contactForm ? "Cotizaciones y pedidos a medida" : partyLabel;
  const now = useNow();
  const { catalog } = useAdminCatalog();
  const [hiddenRaw, setHiddenRaw] = usePref(HIDE_KEY, DEFAULT_HIDDEN.join(","));
  const hidden = (hiddenRaw ? hiddenRaw.split(",") : []) as Group[];
  const [viewRaw, pickView] = usePref(VIEW_KEY, "board");
  const view = viewRaw === "list" ? "list" : "board";
  const [q, setQ] = useState("");
  const toggle = (g: Group) => setHiddenRaw((hidden.includes(g) ? hidden.filter((x) => x !== g) : [...hidden, g]).join(","));
  const items = (o: DemoOrder) => o.lines.map((l) => `${catalog.products.find((p) => p.id === l.productId)?.name ?? l.name ?? l.productId}${l.qty > 1 ? ` ×${l.qty}` : ""}`).join(" + ");
  const match = (text: string) => !q || text.toLowerCase().includes(q.toLowerCase().replace("#", ""));
  const pGroup = (r: PartyRequest) => partyGroup(r);
  const showParties = parties.length > 0 && !hidden.includes("party");

  const groups: [OrderStatus, string][] = [
    ["nuevo", "Nuevo"], ["prep", "En preparación"], ["listo", "Listo"], ["espera", "Esperando delivery"], ["transito", "En tránsito"], ["entregado", "Entregado"], ["cancelado", parties.length ? "Cancelado o descartado" : "Cancelado"],
  ];
  // En el tablero solo lo accionable: los entregados salen a la semana (ver DELIVERED_DAYS). En Lista está todo (historial).
  const live = view === "board" ? orders.filter((o) => !isStale(o, now)) : orders;
  const nStale = orders.length - live.length;
  const count = (g: OrderStatus) => live.filter((o) => o.status === g).length + parties.filter((r) => pGroup(r) === g).length;

  const orderRows = live.filter((o) => !hidden.includes(o.status) && match(`${o.id} ${o.client} ${o.phone}`));
  const partyRows = showParties ? parties.filter((r) => !hidden.includes(pGroup(r)) && match(`${r.id} ${r.name} ${r.phone}`)) : [];
  const nNew = orders.filter((o) => o.status === "nuevo").length;
  const nPay = orders.filter((o) => o.status !== "cancelado" && (o as AdminOrderLike).paymentStatus === "pending").length;
  const nParty = parties.filter((r) => pGroup(r) === "nuevo").length;
  const nDiff = orders.filter((o) => o.status !== "cancelado" && (deliveryState(o)[1] === "pend" || deliveryState(o)[0].startsWith("Devolver"))).length;
  const nHidden = live.length + parties.length - orderRows.length - partyRows.length;
  const cols = { gridTemplateColumns: "90px minmax(0, 1.4fr) minmax(0, 1fr) 110px 150px 130px" };
  // Con el inventario prendido, el cotizador queda a un toque (se conoce recién en el navegador).
  const mounted = !!useToday();
  const quotesOn = useInventory().data.enabled && mounted;
  // En la lista también van primero los nuevos, luego el resto del flujo.
  const rank = (g: OrderStatus) => LANE_ORDER.indexOf(g);
  const listOrders = [...orderRows].sort((a, b) => rank(a.status) - rank(b.status));
  const listParties = [...partyRows].sort((a, b) => rank(pGroup(a)) - rank(pGroup(b)));

  return (
    <AdminPage title="Pedidos" topRight={<Link className="a-btn ghost sm" href="/admin/notificaciones" aria-label="Notificaciones"><AIBell /></Link>}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Pedidos</h1>
          <p className="a-sub">
            {nNew} nuevos{nPay ? ` · ${nPay} con pago por confirmar` : ""}{nParty ? ` · ${nParty} por cotizar` : ""} · {nDiff} diferencias de delivery por resolver
            {nMessages > 0 && <> · <Link href="/admin/mensajes">{nMessages === 1 ? "1 mensaje" : `${nMessages} mensajes`} por responder</Link></>}
          </p>
        </div>
        <div className="row g2" style={{ flexWrap: "wrap" }}>
          {quotesOn && <Link className="a-btn" href="/admin/inventario#cotizador"><AIPlus size="sm" />Nueva cotización</Link>}
          <div className="a-search"><AISearch size="sm" /><input placeholder="Buscar por N.º, cliente o celular" aria-label="Buscar pedidos" value={q} onChange={(e) => setQ(e.target.value)} /></div>
        </div>
      </div>
      <div className="ai-tips"><AiTip kind="pending" label="Ordenar mis pendientes" busyLabel="Ordenando…" what="Tu Asesor IA ordena tus pedidos abiertos por urgencia (fecha, pago y estado) y te dice qué hacer primero con cada uno." /></div>
      <div className="kb-bar">
        <div className="kb-show" role="group" aria-label="Estados que se muestran">
          <span className="a-cap">Mostrar:</span>
          {groups.map(([g, label]) => (
            <button key={g} className={`a-chip kb-chip ${hidden.includes(g) ? "" : "on"}`} data-st={g} type="button" aria-pressed={!hidden.includes(g)} onClick={() => toggle(g)}>
              {label} <span className="n">{count(g)}</span>
            </button>
          ))}
          {parties.length > 0 && (
            <button className={`a-chip kb-chip ${hidden.includes("party") ? "" : "on"}`} data-st="party" type="button" aria-pressed={!hidden.includes("party")} onClick={() => toggle("party")}>
              {partyTitle} <span className="n">{parties.length}</span>
            </button>
          )}
        </div>
        <div className="kb-view" role="group" aria-label="Vista">
          <button className={`a-chip ${view === "board" ? "on" : ""}`} type="button" aria-pressed={view === "board"} onClick={() => pickView("board")}>Tablero</button>
          <button className={`a-chip ${view === "list" ? "on" : ""}`} type="button" aria-pressed={view === "list"} onClick={() => pickView("list")}>Lista</button>
        </div>
      </div>
      {nHidden > 0 && <p className="a-cap">{nHidden === 1 ? "1 pedido oculto" : `${nHidden} pedidos ocultos`} por los estados que no estás mostrando{q ? " o por la búsqueda" : ""}.</p>}

      {view === "board" ? (
        <>
          <OrdersBoard orders={orderRows} parties={partyRows} hidden={hidden} partyTitle={showParties ? partyTitle : null} partyLabel={partyLabel} contactLanes={false} itemsOf={items} />
          {nStale > 0 && (
            <p className="a-cap kb-archive">
              {nStale === 1 ? "1 pedido entregado hace más de una semana ya no aparece aquí." : `${nStale} pedidos entregados hace más de una semana ya no aparecen aquí.`}{" "}
              <button className="a-link" type="button" onClick={() => pickView("list")}>Ver el historial en Lista</button> o los números en <Link href="/admin/ventas">Ventas y márgenes</Link>.
            </p>
          )}
        </>
      ) : (
      <section className="a-card flush">
        <div className="a-table">
          <div className="a-tr head" style={cols}><span>Pedido</span><span>Cliente y productos</span><span>Entrega</span><span>Total</span><span>Delivery</span><span>Estado</span></div>
          {listOrders.map((o) => {
            const [sl, sc] = ORDER_STATUS[o.status];
            const [dl, dc] = deliveryState(o);
            return (
              <Link key={o.id} className="a-tr" href={`/admin/pedidos/${o.id}`} style={cols}>
                <span className="c-d" style={{ fontWeight: 700 }}>#{o.id}</span>
                <span className="stack"><b>{o.client}</b><span className="a-cap">{items(o)}</span><span className="c-m a-cap" style={{ marginTop: 2 }}>#{o.id} · {o.district} · {o.date}</span></span>
                <span className="c-d stack"><span>{o.district}</span><span className="a-cap">{o.date}</span></span>
                <span className="money" style={{ fontWeight: 700, textAlign: "right" }}>{money(orderTotal(o))}{o.deliveryToAgree && <span className="a-cap" style={{ display: "block", fontWeight: 500 }}>+ delivery a coordinar</span>}<span className="c-m" style={{ marginTop: 6 }}><span className={`st ${sc}`}>{sl}</span></span></span>
                <span className="c-d"><span className={`st ${dc}`}>{dl}</span></span>
                <span className="c-d"><span className={`st ${sc}`}>{sl}</span></span>
              </Link>
            );
          })}
          {listParties.map((r) => {
            const [sl, sc] = partyStatus(r);
            const total = (parseFloat(r.price) || 0) + (parseFloat(r.deliveryFee) || 0);
            return (
              <Link key={r.id} className="a-tr" href={`/admin/pedidos/${r.id}`} style={cols}>
                <span className="c-d" style={{ fontWeight: 700 }}>#{r.id}</span>
                <span className="stack">
                  <span className="row g2"><b>{r.name}</b><span className="st nuevo">{partyKind(r, partyLabel)}</span></span>
                  <span className="a-cap" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{partySummary(r)}</span>
                  <span className="c-m a-cap" style={{ marginTop: 2 }}>#{r.id}{partyWhen(r) ? ` · ${partyWhen(r)}` : ""}</span>
                </span>
                <span className="c-d stack">{r.appointment ? <><span>{MODALITY_LABEL[r.appointment.modality as Modality] ?? ""}</span><span className="a-cap">{apptWhen(r.appointment.startsAt)}</span></> : r.contact || (r.quote && !r.date) ? <span className="a-cap">—</span> : r.quote ? <span className="a-cap">{r.date}</span> : <><span>{r.district}</span><span className="a-cap">{r.date}</span></>}</span>
                <span className="money" style={{ fontWeight: 700, textAlign: "right" }}>
                  {total ? money(total) : <span className="a-cap">{r.appointment ? "Cita" : r.contact ? "Por responder" : "Por cotizar"}</span>}
                  <span className="c-m" style={{ marginTop: 6 }}><span className={`st ${sc}`}>{sl}</span></span>
                </span>
                <span className="c-d"><span className="a-cap">Recibido {r.when}</span></span>
                <span className="c-d"><span className={`st ${sc}`}>{sl}</span></span>
              </Link>
            );
          })}
          {!orderRows.length && !partyRows.length && <p className="a-cap" style={{ padding: 20 }}>No hay pedidos en los estados que estás mostrando.</p>}
        </div>
      </section>
      )}
    </AdminPage>
  );
}

type AdminOrderLike = DemoOrder & { paymentStatus?: string };

/** Etiqueta corta del tipo de solicitud (cita, cotización, contacto, a medida). */
export const partyKind = (r: PartyRequest, partyLabel: string) => (r.appointment ? "Cita" : r.arrangement ? "A medida" : r.quote ? "Cotización" : r.contact ? "Contacto" : partyLabel);

/** Resumen de una línea: motivo y mensaje, o lo que pidió. */
export function partySummary(r: PartyRequest) {
  if (r.contact) return [r.reason, r.idea].filter(Boolean).join(" · ");
  if (r.appointment) return [r.appointment.type, r.appointment.agenda, r.appointment.product].filter(Boolean).join(" · ");
  if (r.quote) return [r.quote.product, r.quote.budget, r.idea].filter(Boolean).join(" · ");
  if (r.arrangement) return [r.arrangement.band, r.arrangement.estimate ? `aprox. ${money(r.arrangement.estimate)}` : ""].filter(Boolean).join(" · ");
  return [r.qty, r.size].filter(Boolean).join(" · ");
}

/** Cuándo es (cita o fecha pedida), si aplica. */
export function partyWhen(r: PartyRequest) {
  if (r.contact) return "";
  if (r.appointment) return apptWhen(r.appointment.startsAt);
  if (r.quote) return r.date ?? "";
  return [r.district, r.date].filter(Boolean).join(" · ");
}

export const apptWhen = (iso: string) => (iso ? `${dayLabel(limaDate(Date.parse(iso)))}, ${fmtTime(limaTime(Date.parse(iso)))}` : "");
