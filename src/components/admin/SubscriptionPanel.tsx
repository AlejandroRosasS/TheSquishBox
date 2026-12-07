"use client";

import { useEffect, useState } from "react";
import { useAdmin } from "./AdminContext";
import { useDb } from "./DbContext";
import { PlanMeters, planName } from "@/components/PlanMeters";
import { PLAN_IDS, PLAN_LABEL, soles, usageFromRpc, type PlanLimits, type Usage } from "@/lib/plans";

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
        <li>{p.videoMb > 0 ? `Videos en productos: ${cap(p.videoMb, "MB")}` : "Sin videos en productos"}</li>
      </ul>
    </li>
  );
}

/** Admin › Ajustes › Suscripción. Fase 1: plan y consumo del mes; cambiar de plan y pagar llega después. */
export function SubscriptionPanel() {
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

  if (!client) return <section className="a-card"><p className="a-sub">Conecta la base de datos para ver tu plan.</p></section>;
  if (state === "loading") return <section className="a-card"><p className="a-sub">Cargando tu plan…</p></section>;
  if (!usage) return <section className="a-card"><p className="a-sub">Todavía no podemos mostrar tu plan (falta una actualización de la base).</p></section>;

  return (
    <>
      <section className="a-card" aria-labelledby="aj-plan">
        <div className="row between g2 wrap-row">
          <h2 className="a-h2" id="aj-plan">Tu plan: {planName(usage)}</h2>
        </div>
        {usage.comped && <p className="a-sub">Tu tienda está en el plan {PLAN_LABEL[usage.plan]} sin costo. No se te cobra nada.</p>}
        <h3 className="a-label">Consumo de este mes</h3>
        <PlanMeters usage={usage} />
        <p className="a-cap">
          El espacio cuenta las fotos que tienes guardadas. Visitas y pedidos web se reinician el día 1 de cada mes (hora de Lima). No contamos robots ni las visitas de tu equipo con el admin abierto.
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
