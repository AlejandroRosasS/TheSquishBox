"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useAdmin, useAdminCatalog } from "./AdminContext";
import { useSeoReport } from "./useSeoReport";
import { useSeoAccess, useSeoRecos } from "./useSeoAccess";
import { seoAudit } from "@/lib/seo/audit";
import { seoInsights } from "@/lib/seo/insights";
import { fmtInt } from "@/lib/seo/report";

/**
 * Franja en Inicio: oportunidades de Google pendientes o puntaje SEO bajo, con números reales.
 * Aparece para todos los planes (en Free es el gancho para ver el detalle en Pro).
 */
export function SeoHomeBanner() {
  const { bundle } = useAdmin();
  const { catalog } = useAdminCatalog();
  const access = useSeoAccess();
  const { report } = useSeoReport(28);
  const { status, loaded } = useSeoRecos();
  const data = useMemo(() => {
    if (!report || !access || !loaded) return null;
    const audit = seoAudit({ ...bundle, catalog }, report.google ? report.google.status === "ok" : null);
    const opps = report.google?.status === "ok" ? seoInsights(report, access.rules).filter((i) => !status.has(`opp:${i.key}`)) : [];
    return { score: audit.score, opps: opps.length, impressions: report.totals.impressions };
  }, [report, access, loaded, bundle, catalog, status]);
  if (!data || (data.opps === 0 && data.score >= 70)) return null;
  const parts = [
    data.opps > 0 ? `${data.opps} ${data.opps === 1 ? "oportunidad" : "oportunidades"} para crecer en Google` : null,
    data.impressions > 0 ? `Google te mostró ${fmtInt(data.impressions)} veces en 28 días` : null,
    `tu puntaje SEO es ${data.score}/100`,
  ].filter(Boolean);
  const text = parts.join(" · ");
  return (
    <div className="plan-next row between g2 wrap-row" role="status">
      <span>{text.charAt(0).toUpperCase() + text.slice(1)}.</span>
      <Link className="a-btn sm" href="/admin/seo/mejorar">Ver qué mejorar</Link>
    </div>
  );
}
