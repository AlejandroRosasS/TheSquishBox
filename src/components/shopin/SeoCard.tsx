import Link from "next/link";
import { serviceClient } from "@/lib/db/service";
import { ctr, fmtDay, fmtInt, fmtPct, fmtPos, fmtWhen, reportFrom, topBuckets } from "@/lib/seo/report";
import { SeoSyncButton } from "./SeoSyncButton";

/** Ficha de una marca › Google Search Console (Inteligencia SEO): estado, últimos 28 días y acceso al análisis completo. */
export async function SeoCard({ slug, serviceEmail }: { slug: string; serviceEmail: string | null }) {
  const { data, error } = await serviceClient().rpc("seo_report", { tenant_slug: slug, n_days: 28 });
  const r = error ? null : reportFrom(data);
  const g = r?.google ?? null;
  return (
    <section className="a-card stack g2">
      <div className="row between g2 wrap-row">
        <h2 className="a-label">Google Search Console (Inteligencia SEO)</h2>
        {r && <Link className="a-btn sm" href={`/app/m/${slug}/seo`}>Ver análisis completo</Link>}
      </div>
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
      <SeoSyncButton slug={slug} />
    </section>
  );
}
