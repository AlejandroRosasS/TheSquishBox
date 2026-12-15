import Link from "next/link";
import { serviceClient } from "@/lib/db/service";
import { ctr, fmtDay, fmtInt, fmtPct, fmtPos, fmtWhen, reportFrom, topBuckets } from "@/lib/seo/report";
import { SeoSyncButton } from "./SeoSyncButton";
import { SpeedButton } from "./SpeedButton";
import { FoldCard } from "./FoldCard";
import { SeoAccessControls } from "./SeoAccessControls";
import { accessFrom, inTrial } from "@/lib/seo/access";
import { brandAudit } from "@/lib/seo/brandAudit";
import { brandSpeed, homeScore } from "@/lib/seo/speedData";
import { seoInsights } from "@/lib/seo/insights";
import { PLAN_LABEL } from "@/lib/plans";
import { todayLima } from "@/lib/news";

/** Ficha de una marca › Google Search Console (Inteligencia SEO): estado, últimos 28 días y acceso al análisis completo. */
export async function SeoCard({ slug, serviceEmail }: { slug: string; serviceEmail: string | null }) {
  const db = serviceClient();
  const [{ data, error }, acc] = await Promise.all([db.rpc("seo_report", { tenant_slug: slug, n_days: 28 }), db.rpc("seo_access", { tenant_slug: slug })]);
  const r = error ? null : reportFrom(data);
  const g = r?.google ?? null;
  const a = acc.error || !acc.data ? null : accessFrom(acc.data);
  const speed = await brandSpeed(slug);
  const audit = await brandAudit(slug, g ? g.status === "ok" : null, homeScore(speed)).catch(() => null);
  const opps = r && a && g?.status === "ok" ? seoInsights(r, a.rules).length : null;
  return (
    <FoldCard id="search-console" title="Google Search Console (Inteligencia SEO)" meta={r && <><span className="grow" /><Link className="a-btn sm" href={`/app/m/${slug}/seo`}>Ver análisis completo</Link></>}>
      {!r ? (
        <p className="a-cap">Falta correr la migración 0037_seo_google.sql en Supabase.{error ? ` (${error.message})` : ""}</p>
      ) : !g || g.status === "pending" ? (
        <p className="a-sub">Sin sincronizar todavía. El cron corre cada mañana a las 6:00 (Lima); puedes adelantarlo.</p>
      ) : g.status === "no_access" ? (
        <p className="shp-err">{g.last_error} Agrega {serviceEmail ?? "la cuenta de servicio"} como usuario «Completo» en la propiedad de Search Console.</p>
      ) : (
        <>
          {g.status === "error" && <p className="shp-err">Último intento con error: {g.last_error}</p>}
          <p className="a-cap">{g.site_url} · datos hasta el {fmtDay(g.data_until, true)} · historia desde el {fmtDay(g.data_from, true)} · sincronizado {fmtWhen(g.last_sync_at)}</p>
          <div className="kpis">
            <div className="kpi"><span className="l">Veces mostrada · 28 días</span><strong className="num" style={{ fontSize: 24 }}>{fmtInt(r.totals.impressions)}</strong><span className="a-cap">antes {fmtInt(r.totals.prev_impressions)}</span></div>
            <div className="kpi"><span className="l">Clics · 28 días</span><strong className="num" style={{ fontSize: 24 }}>{fmtInt(r.totals.clicks)}</strong><span className="a-cap">CTR {fmtPct(ctr(r.totals.clicks, r.totals.impressions))}</span></div>
            <div className="kpi"><span className="l">Posición media</span><strong className="num" style={{ fontSize: 24 }}>{fmtPos(r.totals.position)}</strong><span className="a-cap">{(() => { const k = topBuckets(r.keywords); return `${k.withImpr} de ${k.active} palabras con datos · Top 10: ${k.top10}`; })()}</span></div>
          </div>
        </>
      )}
      {(a || audit) && (
        <div className="kpis">
          {audit && <div className="kpi"><span className="l">Puntaje SEO</span><strong className="num" style={{ fontSize: 24 }}>{audit.score}/100</strong><span className="a-cap">{audit.checks.length} cosas por mejorar</span></div>}
          <div className="kpi"><span className="l">Velocidad del inicio (celular)</span><strong className="num" style={{ fontSize: 24 }}>{homeScore(speed) ?? "—"}{homeScore(speed) != null ? "/100" : ""}</strong><span className="a-cap">{speed.length ? `${speed.length} páginas medidas · PageSpeed` : "Sin medir (lunes 7:00)"}</span></div>
          {opps != null && <div className="kpi"><span className="l">Oportunidades en Google</span><strong className="num" style={{ fontSize: 24 }}>{opps}</strong><span className="a-cap">últimos 28 días</span></div>}
          {a && (
            <div className="kpi">
              <span className="l">La marca lo ve como</span>
              <strong className="num" style={{ fontSize: 24 }}>{PLAN_LABEL[a.effective]}</strong>
              <span className="a-cap">{a.preview ? `«Ver como ${PLAN_LABEL[a.preview]}» activado` : a.previewFree ? "«Ver como Free» activado" : inTrial(a, todayLima()) ? `Prueba de Pro hasta el ${fmtDay(a.trialUntil, true)}` : a.trialUntil ? `Prueba usada (terminó el ${fmtDay(a.trialUntil, true)})` : `Plan ${PLAN_LABEL[a.plan]}${a.comped ? " gratis" : ""}`}</span>
            </div>
          )}
        </div>
      )}
      {a ? <SeoAccessControls slug={slug} preview={a.preview ?? (a.previewFree ? "free" : null)} trialUntil={inTrial(a, todayLima()) ? a.trialUntil : null} plan={a.plan} trialDays={a.rules.trialDays} /> : r && <p className="a-cap">Para candados por plan, prueba de Pro y «Ver como», corre la migración 0038_seo_intel.sql.</p>}
      <div className="row g2 wrap-row" style={{ alignItems: "flex-start" }}>
        <SeoSyncButton slug={slug} />
        <SpeedButton slug={slug} />
      </div>

    </FoldCard>
  );
}
