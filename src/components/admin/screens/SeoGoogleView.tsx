"use client";

import { useEffect, useState } from "react";
import { useDb } from "../DbContext";
import { AdminPage } from "../AdminPage";
import { useSeoReport } from "../useSeoReport";
import { SeoTabs } from "../SeoTabs";
import { gateOf, useSeoAccess } from "../useSeoAccess";
import { PlanNote } from "./SeoImproveView";
import { SeoSummary, type ChartMark } from "@/components/seo/SeoReport";

/** Admin › SEO › Resumen de Google: cómo evoluciona la tienda en la búsqueda de Google (Search Console). */
export function SeoGoogleView() {
  const [days, setDays] = useState(28);
  const access = useSeoAccess();
  const gate = gateOf(access);
  const allowed = gate?.can.periods;
  const period = allowed && !allowed.includes(days) ? (allowed.includes(28) ? 28 : allowed[0]) : days;
  const { report, state } = useSeoReport(period);
  const marks = useChangeMarks(access?.can.history ? report?.from ?? null : null);
  return (
    <AdminPage title="Google" back={{ href: "/admin/seo", label: "SEO" }}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Tu tienda en Google</h1>
          <p className="a-sub">Cuántas veces Google mostró tu tienda, cuántos entraron y por qué búsquedas. Se actualiza solo cada mañana.</p>
        </div>
      </div>
      <SeoTabs current="/admin/seo/google" />
      <PlanNote access={access} />
      {state === "nodb" && <p className="a-banner warn">Disponible cuando la tienda está conectada a la base de datos.</p>}
      {state === "loading" && <p className="a-cap" role="status">Cargando…</p>}
      {state === "missing" && <p className="a-banner warn">Esta sección todavía no está activa para tu tienda.</p>}
      {report && <SeoSummary r={report} nav={{ period, onPeriod: setDays }} keywordsHref="/admin/seo/palabras" gate={gate} marks={marks} changesHref="/admin/seo/cambios" />}
    </AdminPage>
  );
}

/** Cambios de la tienda desde un día (para marcarlos en el gráfico). Solo con el historial del plan (Deluxe). */
function useChangeMarks(from: string | null): ChartMark[] {
  const db = useDb();
  const ready = db?.state.phase === "ready" ? db.state : null;
  const client = ready ? db!.client : null;
  const tenantId = ready?.tenantId ?? null;
  const [marks, setMarks] = useState<ChartMark[]>([]);
  useEffect(() => {
    if (!client || !tenantId || !from) return;
    let live = true;
    client
      .from("seo_changes")
      .select("at, label")
      .eq("tenant_id", tenantId)
      .gte("at", `${from}T05:00:00Z`)
      .order("at")
      .limit(500)
      .then(({ data }) => {
        if (!live) return;
        const day = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Lima" });
        setMarks(((data ?? []) as { at: string; label: string }[]).map((c) => ({ day: day(c.at), label: c.label })));
      });
    return () => {
      live = false;
    };
  }, [client, tenantId, from]);
  return from ? marks : [];
}
