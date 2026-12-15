"use client";

import { useState } from "react";
import { AdminPage } from "../AdminPage";
import { useSeoReport } from "../useSeoReport";
import { SeoTabs } from "../SeoTabs";
import { gateOf, useSeoAccess } from "../useSeoAccess";
import { PlanNote } from "./SeoImproveView";
import { SeoSummary } from "@/components/seo/SeoReport";

/** Admin › SEO › Resumen de Google: cómo evoluciona la tienda en la búsqueda de Google (Search Console). */
export function SeoGoogleView() {
  const [days, setDays] = useState(28);
  const access = useSeoAccess();
  const gate = gateOf(access);
  const allowed = gate?.can.periods;
  const period = allowed && !allowed.includes(days) ? (allowed.includes(28) ? 28 : allowed[0]) : days;
  const { report, state } = useSeoReport(period);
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
      {report && <SeoSummary r={report} nav={{ period, onPeriod: setDays }} keywordsHref="/admin/seo/palabras" gate={gate} />}
    </AdminPage>
  );
}
