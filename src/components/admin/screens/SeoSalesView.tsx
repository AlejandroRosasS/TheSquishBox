"use client";

import { useEffect, useState } from "react";
import { AdminPage } from "../AdminPage";
import { useAdmin } from "../AdminContext";
import { useDb } from "../DbContext";
import { SeoTabs } from "../SeoTabs";
import { UpsellButton, useSeoAccess } from "../useSeoAccess";
import { PlanNote } from "./SeoImproveView";
import { Locked, PeriodPicker } from "@/components/seo/SeoReport";
import { SalesSample, SalesSummary } from "@/components/seo/SeoDeluxe";
import { salesFrom, type SalesReport } from "@/lib/seo/deluxe";

/** Admin › SEO › Ventas desde Google (Deluxe): visitas, pedidos y soles por página de entrada (GA4). */
export function SeoSalesView() {
  const { bundle } = useAdmin();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const access = useSeoAccess();
  const allowed = access ? access.can.sales : null;
  const periods = access?.can.periods ?? [7, 28, 90, 365];
  const [days, setDays] = useState(28);
  const period = periods.includes(days) ? days : periods.includes(28) ? 28 : periods[0];
  const [s, setS] = useState<SalesReport | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");
  const slug = bundle.tenant.slug;

  useEffect(() => {
    if (!client || !allowed) return;
    let live = true;
    client.rpc("seo_sales", { tenant_slug: slug, n_days: period }).then(({ data, error }) => {
      if (!live) return;
      if (error) console.warn("[seo] seo_sales:", error.message);
      setS(error ? null : salesFrom(data));
      setState(error ? "missing" : "ok");
    });
    return () => {
      live = false;
    };
  }, [client, slug, period, allowed]);

  return (
    <AdminPage title="Ventas desde Google" back={{ href: "/admin/seo", label: "SEO" }}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Cuánto vendes gracias a Google</h1>
          <p className="a-sub">Visitas que llegaron desde Google, cuántas terminaron en pedido y cuánto vendiste, por la página por la que entraron. Se actualiza cada mañana.</p>
        </div>
      </div>
      <SeoTabs current="/admin/seo/ventas" />
      <PlanNote access={access} />
      {!db && <p className="a-banner warn">Disponible cuando la tienda está conectada a la base de datos.</p>}
      {access && !allowed ? (
        <section className="a-card">
          <Locked label="Ventas en soles desde Google, por página: disponible en Deluxe" upsell={<UpsellButton label="Pasar a Deluxe" />} min={180}>
            <SalesSample />
          </Locked>
        </section>
      ) : access && !access.ga ? (
        <p className="a-banner info">Tu tienda todavía no tiene Google Analytics conectado. Escríbenos y lo dejamos listo: es gratis.</p>
      ) : state === "missing" ? (
        <p className="a-banner warn">Esta sección todavía no está activa para tu tienda.</p>
      ) : !s ? (
        <p className="a-cap" role="status">Cargando…</p>
      ) : !s.ga?.until ? (
        <p className="a-banner info">Estamos trayendo tus datos de Google Analytics. Vuelve mañana.</p>
      ) : (
        <SalesSummary s={s} nav={<PeriodPicker period={period} onPeriod={setDays} allowed={periods} />} />
      )}
    </AdminPage>
  );
}
