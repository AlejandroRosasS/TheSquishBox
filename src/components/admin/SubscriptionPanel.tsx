"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "./AdminContext";
import { useDb } from "./DbContext";
import { PlanMeters, planName } from "@/components/PlanMeters";
import Link from "next/link";
import { cardText, fmtDate, PlanCheckout, useTenantBilling, type Billing } from "./PlanCheckout";
import { ReceiptFields, emptyReceipt } from "./ReceiptFields";
import { ServicesPanel } from "./ServicesPanel";
import { saveReceiptAction } from "@/app/admin/plan-actions";
import { docLabel, type ReceiptData } from "@/lib/invoicing/rules";
import type { PlanId } from "@/lib/plans";
import { hasOverage, nextPlan, overLimit, overageText, thisMonth, PLAN_IDS, PLAN_LABEL, soles, topPct, usageFromRpc, type OverageConfig, type PlanLimits, type Usage } from "@/lib/plans";

const cap = (n: number | null, unit: string) => (n == null ? "Sin límite" : `${n >= 1024 && unit === "MB" ? `${(n / 1024).toLocaleString("es-PE")} GB` : `${n.toLocaleString("es-PE")}${unit ? ` ${unit}` : ""}`}`);

function PlanCard({ id, p, current, onPick, next, overage }: { id: (typeof PLAN_IDS)[number]; p: PlanLimits; current: boolean; onPick?: () => void; next?: boolean; overage?: OverageConfig }) {
  return (
    <li className={`plan-card${current ? " on" : ""}`}>
      <div className="row between g2">
        <b>{PLAN_LABEL[id]}</b>
        {current && <span className="st publicado">Tu plan</span>}
      </div>
      <strong className="num" style={{ fontSize: 20 }}>{p.price > 0 ? `${soles(p.price)} al mes` : "Gratis"}</strong>
      <ul className="a-cap plan-feats">
        <li>Fotos: {cap(p.storageMb, "MB")}</li>
        <li>Visitas al mes: {cap(p.visits, "")}</li>
        <li>Pedidos web al mes: {cap(p.orders, "")}</li>
        <li>Avisos por correo al mes: {cap(p.emails, "")}</li>
        <li>Avisos por Telegram al mes: {cap(p.telegram, "")}</li>
        <li>Tiendas físicas: {cap(p.locales, "")}</li>
        <li>Agendas de citas: {cap(p.agendas, "")}</li>
        <li>Citas al mes: {cap(p.appointments, "")}</li>
        <li>{p.videoMb > 0 ? `Videos en productos: ${cap(p.videoMb, "MB")}` : "Sin videos en productos"}</li>
        {p.videoMb > 0 && overage && hasOverage(id, overage) && <li>Video visto al mes: {overage.videoIncludedGb.toLocaleString("es-PE")} GB</li>}
      </ul>
      {overage && overageText(id, p, overage) && <p className="a-cap">{overageText(id, p, overage)}</p>}
      {onPick && !current && (
        <button type="button" className={`a-btn sm${p.price > 0 ? " primary" : ""}`} onClick={onPick}>
          {next ? "Programado" : p.price > 0 ? `Pasar a ${PLAN_LABEL[id]}` : "Pasar a Free"}
        </button>
      )}
    </li>
  );
}

/** Plan y consumo de la marca (función tenant_usage). null = sin base, sin migración o sin permiso. */
export function useTenantUsage(): { usage: Usage | null; state: "loading" | "ok" | "missing" | "nodb"; reload: () => void } {
  const { bundle } = useAdmin();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const slug = bundle.tenant.slug;
  const [usage, setUsage] = useState<Usage | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!client) return;
    client.rpc("tenant_usage", { tenant_slug: slug }).then(({ data, error }) => {
      const u = error ? null : usageFromRpc(data);
      setUsage(u);
      setState(u ? "ok" : "missing");
    });
  }, [client, slug, tick]);
  return { usage, state: client ? state : "nodb", reload: () => setTick((t) => t + 1) };
}

/** Franja del Inicio del admin: cambio de plan programado, tope pasado o cerca del tope. */
export function PlanBanner() {
  const { usage: u } = useTenantUsage();
  const { billing } = useTenantBilling();
  if (!u || u.comped) return null;
  const cur = u.plans[u.plan];
  const to = nextPlan(u.plan);
  let text: string | null = null;
  if (billing?.enabled && billing.state === "grace" && billing.graceUntil) {
    text = `No pudimos cobrar tu plan ${PLAN_LABEL[u.plan]}. Tienes hasta el ${fmtDate(billing.graceUntil)} para ${billing.card ? "revisar tu tarjeta" : "agregar una tarjeta"}.`;
  } else if (u.planNext && u.planNextAt) {
    text = `Tu tienda despegó: desde el ${u.planNextAt.split("-").reverse().join("/")} pasa al plan ${PLAN_LABEL[u.planNext]} (${soles(u.plans[u.planNext].price)} al mes).`;
  } else if (overLimit(thisMonth(u), cur)) {
    text = `Este mes pasaste el tope de tu plan ${PLAN_LABEL[u.plan]}.${to ? ` Si pasa ${u.rules.overMonths} meses seguidos, tu tienda pasará al plan ${PLAN_LABEL[to]}.` : ""}`;
  } else if (topPct(u, cur) >= u.rules.nearPct) {
    text = `Tu tienda está creciendo: ya usaste más del ${u.rules.nearPct} % de tu plan ${PLAN_LABEL[u.plan]} este mes.`;
  }
  if (!text) return null;
  return (
    <div className="plan-next row between g2 wrap-row" role="status">
      <span>{text}</span>
      <Link className="a-btn sm" href="/admin/ajustes#suscripcion">Ver mi plan</Link>
    </div>
  );
}

/** Admin › Ajustes › Suscripción. Fase 1: plan y consumo del mes; cambiar de plan y pagar llega después. */
export function SubscriptionPanel() {
  const { usage, state, reload: reloadUsage } = useTenantUsage();
  const { billing, reload } = useTenantBilling();
  const [pick, setPick] = useState<PlanId | null | "card">(null);
  const [done, setDone] = useState<string | null>(null);

  if (state === "nodb") return <section className="a-card"><p className="a-sub">Conecta la base de datos para ver tu plan.</p></section>;
  if (state === "loading") return <section className="a-card"><p className="a-sub">Cargando tu plan…</p></section>;
  if (!usage) return <section className="a-card"><p className="a-sub">Todavía no podemos mostrar tu plan (falta una actualización de la base).</p></section>;

  const canPay = Boolean(billing?.enabled && !usage.comped);
  return (
    <>
      <section className="a-card" aria-labelledby="aj-plan">
        <div className="row between g2 wrap-row">
          <h2 className="a-h2" id="aj-plan">Tu plan: {planName(usage)}</h2>
        </div>
        {usage.comped && <p className="a-sub">Tu tienda está en el plan {PLAN_LABEL[usage.plan]} sin costo. No se te cobra nada.</p>}
        {usage.planNext && usage.planNextAt && (
          <p className="plan-next">Desde el {usage.planNextAt.split("-").reverse().join("/")} tu tienda pasa al plan <b>{PLAN_LABEL[usage.planNext]}</b> ({soles(usage.plans[usage.planNext].price)} al mes), porque pasó el tope de su plan {usage.rules.overMonths === 1 ? "un mes" : `${usage.rules.overMonths} meses seguidos`}.</p>
        )}
        <h3 className="a-label">Consumo de este mes</h3>
        <PlanMeters usage={usage} />
        <p className="a-cap">
          El espacio cuenta las fotos que tienes guardadas. Visitas, pedidos web y avisos se reinician el día 1 de cada mes (hora de Lima). No contamos robots ni las visitas de tu equipo con el admin abierto. {!usage.comped && hasOverage(usage.plan, usage.overage) ? "Si pasas lo incluido en visitas, avisos por correo o video, tu tienda sigue igual y el exceso se suma a tu siguiente cobro. Si llegas al tope de avisos por Telegram, ese canal se pausa hasta fin de mes; tus pedidos siguen entrando a Pedidos." : "Si llegas al tope de avisos por correo o por Telegram, ese canal se pausa hasta fin de mes y te avisamos por el otro; tus pedidos siguen entrando a Pedidos."}
          {!usage.comped && nextPlan(usage.plan) && ` Si pasas el tope de visitas, pedidos o avisos ${usage.rules.overMonths === 1 ? "en un mes" : `${usage.rules.overMonths} meses seguidos`}, tu tienda pasa al plan ${PLAN_LABEL[nextPlan(usage.plan)!]} con ${usage.rules.noticeDays} días de aviso por correo.`}
        </p>
      </section>
      {done && <p className="a-note" role="status">{done}</p>}
      {canPay && billing && <PaymentCard billing={billing} onCard={() => setPick("card")} onSaved={reload} />}
      <section className="a-card" aria-labelledby="aj-planes">
        <h2 className="a-h2" id="aj-planes">Planes</h2>
        <ul className="plan-cards">
          {PLAN_IDS.map((id) => (
            <PlanCard key={id} id={id} p={usage.plans[id]} current={usage.plan === id} next={usage.planNext === id} overage={usage.comped ? undefined : usage.overage} onPick={canPay ? () => { setDone(null); setPick(id); } : undefined} />
          ))}
        </ul>
        <p className="a-cap">
          Precios con IGV incluido.{" "}
          {canPay
            ? "Al subir de plan pagas hoy (o solo la diferencia por los días que quedan, si ya pagabas). Al bajar, el cambio se aplica cuando termina lo que ya pagaste."
            : usage.comped ? "" : "Muy pronto podrás cambiar de plan desde aquí."}
        </p>
      </section>
      <ServicesPanel hasCard={Boolean(billing?.enabled && billing.card)} />
      {pick !== null && (
        <PlanCheckout
          plan={pick === "card" ? null : pick}
          billing={billing}
          onClose={() => setPick(null)}
          onDone={(m) => { setPick(null); setDone(m); reload(); reloadUsage(); }}
        />
      )}
    </>
  );
}

const KIND: Record<string, string> = { start: "Alta", upgrade: "Cambio de plan", renewal: "Renovación" };

/** Estado del pago, tarjeta y recibos (solo cuando el cobro está prendido en Shopin). */
function invoiceText(c: Billing["charges"][number]) {
  if (c.status === "processing") return "Por confirmar";
  if (c.status !== "paid") return "Rechazado";
  if (c.receipt_url) return <a href={c.receipt_url} target="_blank" rel="noreferrer">Pagado · comprobante</a>;
  const i = c.invoice;
  if (i?.status === "issued") return <>Pagado<span className="a-cap" style={{ display: "block" }}>{docLabel(i.type, i.series, i.number)}</span></>;
  if (i && i.status !== "skipped") return <>Pagado<span className="a-cap" style={{ display: "block" }}>{i.type === "factura" ? "Factura" : "Boleta"} en emisión</span></>;
  return "Pagado";
}

/** Datos del comprobante para los próximos cobros (boleta o factura). */
function ReceiptEditor({ billing, onSaved }: { billing: Billing; onSaved: () => void }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState<ReceiptData>(() => emptyReceipt(billing.receipt, { ruc: billing.ruc, name: billing.businessName }));
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const now = emptyReceipt(billing.receipt, { ruc: billing.ruc, name: billing.businessName });
  if (!open) {
    return (
      <div className="row between g2 wrap-row">
        <p className="a-sub">Comprobante: {now.type === "factura" ? `Factura a ${now.name || "—"} (RUC ${now.doc || "—"})` : `Boleta${now.name ? ` a ${now.name}` : ""}`}</p>
        <button type="button" className="a-btn sm" onClick={() => { setV(now); setOpen(true); setMsg(null); }}>Cambiar datos</button>
        {msg && <p className={msg.ok ? "a-note" : "a-err"} role="status">{msg.text}</p>}
      </div>
    );
  }
  return (
    <form className="stack g2" onSubmit={async (e) => {
      e.preventDefault();
      setBusy(true);
      const r = await saveReceiptAction(v).catch(() => ({ ok: false as const, message: "No se pudo guardar." }));
      setBusy(false);
      if (!r.ok) return setMsg({ ok: false, text: r.message });
      setOpen(false);
      setMsg({ ok: true, text: "Listo: los próximos comprobantes salen con estos datos." });
      onSaved();
    }}>
      <ReceiptFields value={v} onChange={setV} />
      <p className="a-cap">Solo cambia los comprobantes de los próximos cobros.</p>
      {msg && !msg.ok && <p className="a-err" role="alert">{msg.text}</p>}
      <div className="row g2">
        <button type="button" className="a-btn" onClick={() => setOpen(false)} disabled={busy}>Cancelar</button>
        <button type="submit" className="a-btn primary" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
      </div>
    </form>
  );
}

function PaymentCard({ billing, onCard, onSaved }: { billing: Billing; onCard: () => void; onSaved: () => void }) {
  return (
    <section className="a-card" aria-labelledby="aj-pago">
      <div className="row between g2 wrap-row">
        <h2 className="a-h2" id="aj-pago">Pago</h2>
        <button type="button" className="a-btn sm" onClick={onCard}>{billing.card ? "Cambiar tarjeta" : "Agregar tarjeta"}</button>
      </div>
      {billing.state === "grace" && billing.graceUntil && (
        <p className="plan-next" role="alert">No pudimos cobrar tu plan. Tienes hasta el {fmtDate(billing.graceUntil)} para {billing.card ? "revisar o cambiar tu tarjeta" : "agregar una tarjeta"}; si no, tu tienda vuelve a las reglas del plan Free. Tu tienda sigue funcionando.</p>
      )}
      {billing.state === "lapsed" && <p className="a-sub">Tu tienda volvió al plan Free porque no se pudo cobrar. Elige un plan para volver.</p>}
      {billing.state === "active" && billing.paidUntil && <p className="a-sub">Pagado hasta el {fmtDate(billing.paidUntil)}. Se renueva solo ese día.</p>}
      <p className="a-sub">{billing.card ? `Tarjeta: ${cardText(billing.card)}` : "Sin tarjeta guardada."}{billing.email ? ` · Recibos a ${billing.email}` : ""}</p>
      <ReceiptEditor billing={billing} onSaved={onSaved} />
      {billing.charges.length > 0 && (
        <table className="a-table">
          <caption className="a-label" style={{ textAlign: "left" }}>Cobros</caption>
          <thead><tr><th>Fecha</th><th>Concepto</th><th>Monto</th><th>Estado</th></tr></thead>
          <tbody>
            {billing.charges.map((c) => (
              <tr key={c.id}>
                <td>{new Date(c.created_at).toLocaleDateString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "2-digit", year: "numeric" })}</td>
                <td>{KIND[c.kind] ?? c.kind} · {PLAN_LABEL[c.plan as PlanId] ?? c.plan}<span className="a-cap" style={{ display: "block" }}>{fmtDate(c.period_start)} al {fmtDate(c.period_end)}</span></td>
                <td className="num">{soles(Number(c.amount))}</td>
                <td>{invoiceText(c)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
