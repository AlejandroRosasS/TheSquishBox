"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { deliveryAction, orderAction } from "@/app/app/service-actions";
import { soles } from "@/lib/plans";
import { BILLING_LABEL, PAY_LABEL, STATUS_CLASS, STATUS_LABEL, awaitingQuote, deliveriesByMonth, monthName, pluralLabel, priceText, safeUrl } from "@/lib/services";
import type { OrderView } from "@/lib/shopin/services";

const fmt = (ymd: string | null) => (ymd ? ymd.slice(0, 10).split("-").reverse().join("/") : "—");
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" });

/** Pedidos de servicios adicionales: aceptar, cobrar, registrar entregas y cerrar. */
/** month: mes actual (AAAA-MM, hora de Lima), calculado en el servidor para contar las entregas del mes. */
export function ServiceOrders({ list, canEdit, month, showBrand = true, empty }: { list: OrderView[]; canEdit: boolean; month: string; showBrand?: boolean; empty: string }) {
  if (list.length === 0) return <p className="a-sub">{empty}</p>;
  return (
    <ul className="srv-orders">
      {list.map((o) => <OrderItem key={o.id} o={o} canEdit={canEdit} showBrand={showBrand} month={month} />)}
    </ul>
  );
}

function OrderItem({ o, canEdit, showBrand, month }: { o: OrderView; canEdit: boolean; showBrand: boolean; month: string }) {
  const [mode, setMode] = useState<"" | "accept" | "reject" | "deliver" | "note">("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const run = (fn: () => Promise<{ ok: boolean; message?: string }>) =>
    start(async () => {
      setMsg(null);
      const r = await fn();
      setMsg({ ok: r.ok, text: r.message ?? (r.ok ? "Listo." : "No se pudo.") });
      if (r.ok) {
        setMode("");
        router.refresh();
      }
    });
  const recurring = o.billing !== "once";
  const open = o.status === "requested" || o.status === "active" || o.status === "paused";
  const doneThisMonth = o.deliveries.filter((d) => d.on.startsWith(month)).length;

  return (
    <li className="a-card srv-order">
      <div className="row between g2 wrap-row">
        <div className="stack g1">
          <strong>
            {showBrand && <><Link href={`/app/m/${o.tenant.slug}`}>{o.tenant.name}</Link> · </>}
            {o.name}
          </strong>
          <span className="a-cap">
            {o.included ? "Incluido en su plan" : awaitingQuote(o) ? "Por cotizar" : priceText(o.price, o.billing)} · {BILLING_LABEL[o.billing]}
            {o.minMonths > 0 && ` · mínimo ${o.minMonths} ${o.minMonths === 1 ? "mes" : "meses"}`} · pedido el {fmt(o.requestedAt)}
            {o.payMethod && ` · ${PAY_LABEL[o.payMethod]}`}
            {recurring && o.paidUntil && ` · cubierto hasta el ${fmt(o.paidUntil)}`}
            {o.cancelAtEnd && " · no se renueva"}
            {o.payState === "failed" && <span className="warn"> · cobro fallido</span>}
          </span>
        </div>
        <span className={`st ${STATUS_CLASS[o.status]}`}>{STATUS_LABEL[o.status]}</span>
      </div>
      {o.note && <p className="a-sub">Nota de la marca: {o.note}</p>}
      {o.adminNote && <p className="a-cap">Tu nota (la marca la ve): {o.adminNote}</p>}

      {(o.status === "active" || o.deliveries.length > 0) && (
        <div className="stack g1">
          <h3 className="a-label">
            {pluralLabel(o.deliveryLabel)}
            {o.monthlyTarget ? ` · este mes ${doneThisMonth} de ${o.monthlyTarget}` : ""}
          </h3>
          {o.deliveries.length === 0 ? (
            <p className="a-cap">Todavía no registras ninguna.</p>
          ) : (
            deliveriesByMonth(o.deliveries).map((m) => (
              <div key={m.month} className="stack g1">
                <span className="a-cap"><b>{monthName(m.month)}</b> · {m.items.length}</span>
                <ul className="shp-list">
                  {m.items.map((d) => (
                    <li key={d.id}>
                      <span className="stack">
                        <span>{safeUrl(d.url) ? <a href={safeUrl(d.url)!} target="_blank" rel="noreferrer">{d.title}</a> : d.title}</span>
                        <span className="a-cap">{fmt(d.on)}{d.note ? ` · ${d.note}` : ""}</span>
                      </span>
                      {canEdit && (
                        <button type="button" className="a-btn sm" disabled={pending} onClick={() => run(() => deliveryAction(o.id, { kind: "delete", id: d.id }))} aria-label={`Borrar ${d.title}`}>
                          Borrar
                        </button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            ))
          )}
        </div>
      )}

      {canEdit && open && mode === "" && (
        <div className="row g2 wrap-row">
          {(o.status === "requested" || o.status === "paused") && <button type="button" className="a-btn primary sm" onClick={() => setMode("accept")}>{o.status === "paused" ? "Reactivar" : "Aceptar"}</button>}
          {o.status === "requested" && <button type="button" className="a-btn sm" onClick={() => setMode("reject")}>No aceptar</button>}
          {o.status === "active" && <button type="button" className="a-btn primary sm" onClick={() => setMode("deliver")}>Registrar {o.deliveryLabel.toLowerCase()}</button>}
          {o.status === "active" && !recurring && <button type="button" className="a-btn sm" disabled={pending} onClick={() => run(() => orderAction(o.id, { kind: "done" }))}>Marcar entregado</button>}
          {recurring && o.status !== "requested" && o.payMethod !== "card" && o.payMethod !== "included" && (
            <button type="button" className="a-btn sm" disabled={pending} onClick={() => run(() => orderAction(o.id, { kind: "extend" }))}>Registrar pago de {o.billing === "yearly" ? "un año" : "un mes"} ({soles(o.price)})</button>
          )}
          <button type="button" className="a-btn sm" onClick={() => setMode("note")}>Nota para la marca</button>
          {o.status !== "requested" && <CancelButton pending={pending} onConfirm={() => run(() => orderAction(o.id, { kind: "cancel" }))} />}
        </div>
      )}

      {mode === "accept" && <AcceptForm o={o} pending={pending} onCancel={() => setMode("")} onSubmit={(a) => run(() => orderAction(o.id, { kind: "accept", ...a }))} />}
      {mode === "reject" && <NoteForm label="Por qué no (la marca lo ve)" button="No aceptar" pending={pending} onCancel={() => setMode("")} onSubmit={(note) => run(() => orderAction(o.id, { kind: "reject", note }))} />}
      {mode === "note" && <NoteForm label="Nota para la marca (la ve en su admin)" initial={o.adminNote ?? ""} button="Guardar nota" pending={pending} onCancel={() => setMode("")} onSubmit={(note) => run(() => orderAction(o.id, { kind: "note", note }))} />}
      {mode === "deliver" && <DeliveryForm o={o} pending={pending} onCancel={() => setMode("")} onSubmit={(d) => run(() => deliveryAction(o.id, { kind: "add", ...d }))} />}
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
    </li>
  );
}

function CancelButton({ pending, onConfirm }: { pending: boolean; onConfirm: () => void }) {
  const [sure, setSure] = useState(false);
  return (
    <button type="button" className="a-btn danger sm" disabled={pending} onClick={() => (sure ? onConfirm() : setSure(true))}>
      {sure ? "Sí, cancelar desde hoy" : "Cancelar servicio"}
    </button>
  );
}

function AcceptForm({ o, pending, onCancel, onSubmit }: { o: OrderView; pending: boolean; onCancel: () => void; onSubmit: (a: { price: string; method: string; note: string }) => void }) {
  const [price, setPrice] = useState(awaitingQuote(o) ? "" : String(o.price));
  const [method, setMethod] = useState(o.included ? "included" : "card");
  const [note, setNote] = useState("");
  const id = `acc-${o.id}`;
  return (
    <form className="stack g2" onSubmit={(e) => { e.preventDefault(); onSubmit({ price, method, note }); }}>
      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor={`${id}-price`}>Precio final (S/ con IGV)</label>
          <input id={`${id}-price`} className="a-input" inputMode="decimal" value={method === "included" ? "0" : price} disabled={method === "included"} onChange={(e) => setPrice(e.target.value)} />
        </div>
        <div className="a-field">
          <label htmlFor={`${id}-method`}>Cómo paga</label>
          <select id={`${id}-method`} className="a-select" value={method} onChange={(e) => setMethod(e.target.value)}>
            <option value="card">Cobrar ahora a su tarjeta guardada</option>
            <option value="manual">Pago manual (ya pagó por Yape o transferencia)</option>
            <option value="included">Incluido, sin costo</option>
          </select>
        </div>
        <div className="a-field">
          <label htmlFor={`${id}-note`}>Nota para la marca (opcional)</label>
          <input id={`${id}-note`} className="a-input" value={note} maxLength={600} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: empezamos el lunes" />
        </div>
      </div>
      <p className="a-cap">
        {method === "card"
          ? `Se cobra hoy${o.billing !== "once" ? ` y se renueva solo cada ${o.billing === "yearly" ? "año" : "mes"}` : ""} con la tarjeta que la marca guardó en Ajustes › Suscripción. Sale con comprobante, como los planes.`
          : method === "manual"
            ? `Queda pagado${o.billing !== "once" ? ` por ${o.billing === "yearly" ? "un año" : "un mes"}; cada renovación la registras con «Registrar pago»` : ""}. No genera comprobante automático.`
            : "No se cobra nada."}
      </p>
      <div className="row g2">
        <button type="button" className="a-btn" onClick={onCancel} disabled={pending}>Volver</button>
        <button type="submit" className="a-btn primary" disabled={pending}>{pending ? "Procesando…" : method === "card" ? `Aceptar y cobrar` : "Aceptar"}</button>
      </div>
    </form>
  );
}

function NoteForm({ label, initial = "", button, pending, onCancel, onSubmit }: { label: string; initial?: string; button: string; pending: boolean; onCancel: () => void; onSubmit: (note: string) => void }) {
  const [note, setNote] = useState(initial);
  return (
    <form className="stack g2" onSubmit={(e) => { e.preventDefault(); onSubmit(note); }}>
      <div className="a-field">
        <label>
          {label}
          <textarea className="a-textarea" rows={3} value={note} maxLength={600} onChange={(e) => setNote(e.target.value)} />
        </label>
      </div>
      <div className="row g2">
        <button type="button" className="a-btn" onClick={onCancel} disabled={pending}>Volver</button>
        <button type="submit" className="a-btn primary" disabled={pending}>{button}</button>
      </div>
    </form>
  );
}

function DeliveryForm({ o, pending, onCancel, onSubmit }: { o: OrderView; pending: boolean; onCancel: () => void; onSubmit: (d: { title: string; url: string; on: string; note: string }) => void }) {
  const [d, setD] = useState({ title: "", url: "", on: today(), note: "" });
  const id = `dl-${o.id}`;
  return (
    <form className="stack g2" onSubmit={(e) => { e.preventDefault(); onSubmit(d); }}>
      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor={`${id}-t`}>{o.deliveryLabel}: qué se hizo o dónde salió</label>
          <input id={`${id}-t`} className="a-input" value={d.title} maxLength={160} required onChange={(e) => setD({ ...d, title: e.target.value })} placeholder="Ej.: Directorio de tiendas de Lima" />
        </div>
        <div className="a-field">
          <label htmlFor={`${id}-u`}>Link (opcional)</label>
          <input id={`${id}-u`} className="a-input" type="url" value={d.url} onChange={(e) => setD({ ...d, url: e.target.value })} placeholder="https://" />
        </div>
        <div className="a-field">
          <label htmlFor={`${id}-d`}>Fecha</label>
          <input id={`${id}-d`} className="a-input" type="date" value={d.on} onChange={(e) => setD({ ...d, on: e.target.value })} />
        </div>
      </div>
      <div className="a-field">
        <label htmlFor={`${id}-n`}>Nota (opcional, la marca la ve)</label>
        <input id={`${id}-n`} className="a-input" value={d.note} maxLength={400} onChange={(e) => setD({ ...d, note: e.target.value })} />
      </div>
      <div className="row g2">
        <button type="button" className="a-btn" onClick={onCancel} disabled={pending}>Volver</button>
        <button type="submit" className="a-btn primary" disabled={pending}>Guardar</button>
      </div>
    </form>
  );
}
