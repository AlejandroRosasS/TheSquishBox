"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "./AdminContext";
import { useDb } from "./DbContext";
import { PlanMeters, planName } from "@/components/PlanMeters";
import Link from "next/link";
import { nextPlan, overLimit, thisMonth, PLAN_IDS, PLAN_LABEL, soles, topPct, usageFromRpc, type PlanLimits, type Usage } from "@/lib/plans";

const cap = (n: number | null, unit: string) => (n == null ? "Sin límite" : `${n >= 1024 && unit === "MB" ? `${(n / 1024).toLocaleString("es-PE")} GB` : `${n.toLocaleString("es-PE")}${unit ? ` ${unit}` : ""}`}`);

function PlanCard({ id, p, current }: { id: (typeof PLAN_IDS)[number]; p: PlanLimits; current: boolean }) {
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
        <li>{p.videoMb > 0 ? `Videos en productos: ${cap(p.videoMb, "MB")}` : "Sin videos en productos"}</li>
      </ul>
    </li>
  );
}

/** Plan y consumo de la marca (función tenant_usage). null = sin base, sin migración o sin permiso. */
export function useTenantUsage(): { usage: Usage | null; state: "loading" | "ok" | "missing" | "nodb" } {
  const { bundle } = useAdmin();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const slug = bundle.tenant.slug;
  const [usage, setUsage] = useState<Usage | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");
  useEffect(() => {
    if (!client) return;
    client.rpc("tenant_usage", { tenant_slug: slug }).then(({ data, error }) => {
      const u = error ? null : usageFromRpc(data);
      setUsage(u);
      setState(u ? "ok" : "missing");
    });
  }, [client, slug]);
  return { usage, state: client ? state : "nodb" };
}

/** Franja del Inicio del admin: cambio de plan programado, tope pasado o cerca del tope. */
export function PlanBanner() {
  const { usage: u } = useTenantUsage();
  if (!u || u.comped) return null;
  const cur = u.plans[u.plan];
  const to = nextPlan(u.plan);
  let text: string | null = null;
  if (u.planNext && u.planNextAt) {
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
  const { usage, state } = useTenantUsage();

  if (state === "nodb") return <section className="a-card"><p className="a-sub">Conecta la base de datos para ver tu plan.</p></section>;
  if (state === "loading") return <section className="a-card"><p className="a-sub">Cargando tu plan…</p></section>;
  if (!usage) return <section className="a-card"><p className="a-sub">Todavía no podemos mostrar tu plan (falta una actualización de la base).</p></section>;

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
          El espacio cuenta las fotos que tienes guardadas. Visitas, pedidos web y avisos se reinician el día 1 de cada mes (hora de Lima). No contamos robots ni las visitas de tu equipo con el admin abierto. Si llegas al tope de avisos por correo o por Telegram, ese canal se pausa hasta fin de mes y te avisamos por el otro; tus pedidos siguen entrando a Pedidos.
          {!usage.comped && nextPlan(usage.plan) && ` Si pasas el tope de visitas, pedidos o avisos ${usage.rules.overMonths === 1 ? "en un mes" : `${usage.rules.overMonths} meses seguidos`}, tu tienda pasa al plan ${PLAN_LABEL[nextPlan(usage.plan)!]} con ${usage.rules.noticeDays} días de aviso por correo.`}
        </p>
      </section>
      <section className="a-card" aria-labelledby="aj-planes">
        <h2 className="a-h2" id="aj-planes">Planes</h2>
        <ul className="plan-cards">
          {PLAN_IDS.map((id) => <PlanCard key={id} id={id} p={usage.plans[id]} current={usage.plan === id} />)}
        </ul>
        <p className="a-cap">Precios con IGV incluido. Muy pronto podrás cambiar de plan desde aquí.</p>
      </section>
    </>
  );
}
