import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { AIBack } from "@/components/admin/AdminIcons";
import { serviceClient } from "@/lib/db/service";
import { isPeriod, reportFrom } from "@/lib/seo/report";
import { KeywordTable, SeoSummary } from "@/components/seo/SeoReport";
import { RecoItem, ScoreCard } from "@/components/seo/SeoReco";
import { SpeedTable } from "@/components/seo/SeoSpeed";
import { BingLinks, DataForSeoLinks } from "@/components/seo/SeoLinks";
import type { LinkRow } from "@/lib/seo/links";
import { SpeedButton } from "@/components/shopin/SpeedButton";
import { accessFrom } from "@/lib/seo/access";
import { brandAudit } from "@/lib/seo/brandAudit";
import { brandSpeed, homeScore } from "@/lib/seo/speedData";
import { seoInsights, INSIGHT_LABEL } from "@/lib/seo/insights";
import { changesFrom, salesFrom } from "@/lib/seo/deluxe";
import { ChangesList, SalesSummary } from "@/components/seo/SeoDeluxe";

type Params = Promise<{ slug: string }>;
type Search = Promise<{ p?: string }>;

export default function ShopinSeoPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <Suspense fallback={<Loading />}>
      <SeoAnalysis params={params} searchParams={searchParams} />
    </Suspense>
  );
}

/** Shopin › Marca › Google: el mismo análisis que ve la marca, completo (sin candados), para acompañarla y vender. */
async function SeoAnalysis({ params, searchParams }: { params: Params; searchParams: Search }) {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const { slug } = await params;
  const sp = await searchParams;
  const n = Number(sp.p);
  const days = isPeriod(n) ? n : 28;
  const db = serviceClient();
  const [{ data: t }, { data, error }, acc, base, ch, sales] = await Promise.all([
    db.from("tenants").select("name").eq("slug", slug).maybeSingle(),
    db.rpc("seo_report", { tenant_slug: slug, n_days: days }),
    db.rpc("seo_access", { tenant_slug: slug }),
    db.rpc("seo_report", { tenant_slug: slug, n_days: 28 }),
    db.rpc("seo_changes_report", { tenant_slug: slug, n_days: 486 }),
    db.rpc("seo_sales", { tenant_slug: slug, n_days: days }),
  ]);
  // Fases 3 y 4 (migración 0039): Shopin ve todo, sin importar el plan de la marca.
  const changes = ch.error ? null : changesFrom(ch.data);
  const s = sales.error ? null : salesFrom(sales.data);
  const r = error ? null : reportFrom(data);
  const r28 = base.error ? null : reportFrom(base.data);
  const a = accessFrom(acc.error ? null : acc.data);
  const speed = await brandSpeed(slug);
  const links = await brandLinks(slug);
  const audit = await brandAudit(slug, r?.google ? r.google.status === "ok" : null, homeScore(speed)).catch(() => null);
  const opps = r28 && r28.google?.status === "ok" ? seoInsights(r28, a.rules) : [];
  return (
    <ShopinShell current="marcas" email={access.email}>
      <div className="stack g2">
        <Link href={`/app/m/${slug}`} className="a-cap" style={{ display: "inline-flex", alignItems: "center", gap: 4, minHeight: 44 }}>
          <AIBack size="sm" /> {(t as { name?: string } | null)?.name ?? slug}
        </Link>
        <h1 className="a-h1">Google · {(t as { name?: string } | null)?.name ?? slug}</h1>
      </div>
      {!r ? (
        <p className="shp-err">No hay informe: {error?.message ?? "la marca no existe o falta la migración 0037."}</p>
      ) : (
        <div className="stack g5">
          <section className="a-card stack g3">
            <h2 className="a-h2">Puntaje SEO y qué mejorar</h2>
            {audit ? <ScoreCard audit={audit} /> : <p className="a-cap">No se pudo calcular el puntaje (la marca no está en la base).</p>}
            <p className="a-cap">Lo mismo que la marca ve en Admin › SEO › Qué mejorar, completo y sin candados. Úsalo para acompañarla o para ofrecerle un servicio.</p>
          </section>
          {opps.length > 0 && (
            <section className="a-card flush">
              <div className="a-card-h"><h2 className="a-h2">Oportunidades en Google ({opps.length}) · 28 días</h2></div>
              {opps.map((i) => <RecoItem key={i.key} full r={{ key: i.key, tag: INSIGHT_LABEL[i.kind], level: i.kind === "drop" || i.kind === "pagedrop" ? "error" : "warn", title: i.title, fact: i.fact, why: i.why, action: i.action }} />)}
            </section>
          )}
          {audit && audit.checks.length > 0 && (
            <section className="a-card flush">
              <div className="a-card-h"><h2 className="a-h2">Para subir el puntaje ({audit.checks.length})</h2></div>
              {audit.checks.map((c) => <RecoItem key={c.key} full r={{ key: c.key, tag: "Puntaje SEO", level: c.level, title: c.title, fact: c.fact, why: c.why, action: c.action }} />)}
            </section>
          )}
          <section className="a-card flush" id="enlaces">
            <div className="a-card-h"><h2 className="a-h2">Enlaces hacia la tienda</h2></div>
            {links.dfs ? <DataForSeoLinks row={links.dfs} /> : <p className="a-cap" style={{ padding: "0 20px" }}>DataForSEO: sin mediciones (actívalo y mide desde la Ficha).</p>}
            {links.bing[0] ? <BingLinks row={links.bing[0]} prev={links.bing[1] ?? null} /> : <p className="a-cap" style={{ padding: "12px 20px" }}>Bing: sin mediciones (falta la llave o la tienda en Bing Webmaster Tools).</p>}
          </section>
          <section className="a-card flush" id="velocidad">
            <div className="a-card-h row between g2 wrap-row"><h2 className="a-h2">Velocidad en celular</h2><SpeedButton slug={slug} /></div>
            <SpeedTable rows={speed} full />
          </section>
          <SeoSummary r={r} nav={{ period: days, linkBase: `/app/m/${slug}/seo` }} marks={changes?.changes.filter((c) => c.day >= r.from).map((c) => ({ day: c.day, label: c.label }))} />
          <section className="a-card stack g3">
            <h2 className="a-h2">Ventas desde Google (GA4) · Deluxe</h2>
            {!s ? (
              <p className="a-cap">Corre la migración 0039_seo_deluxe.sql para ver las ventas desde Google.</p>
            ) : !s.connected ? (
              <p className="a-cap">La marca no tiene ID de propiedad de GA4 en su Ficha.</p>
            ) : !s.ga?.until ? (
              <p className="a-cap">{s.ga?.status === "error" ? `GA4: ${s.ga.error}` : "Todavía no se sincroniza GA4: usa «Sincronizar ahora» en la Ficha o espera al cron de la mañana."}</p>
            ) : (
              <SalesSummary s={s} />
            )}
          </section>
          <section className="a-card flush">
            <div className="a-card-h"><h2 className="a-h2">Cambios y qué hizo Google · Deluxe</h2></div>
            {changes ? <ChangesList r={changes} origin={r.pages[0]?.page ? new URL(r.pages[0].page).origin : null} /> : <p className="a-cap" style={{ padding: "12px 20px" }}>Corre la migración 0039_seo_deluxe.sql para ver el historial de cambios.</p>}
          </section>
          <section className="a-card flush stack g3">
            <div className="a-card-h"><h2 className="a-h2">Palabras clave objetivo</h2></div>
            <KeywordTable r={r} />
          </section>
        </div>
      )}
    </ShopinShell>
  );
}

async function brandLinks(slug: string): Promise<{ bing: LinkRow[]; dfs: LinkRow | null }> {
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { bing: [], dfs: null };
  const { data, error } = await db.from("seo_links").select("*").eq("tenant_id", t.id).order("checked_at", { ascending: false }).limit(20);
  const rows = error ? [] : ((data ?? []) as LinkRow[]);
  return { bing: rows.filter((r) => r.source === "bing"), dfs: rows.find((r) => r.source === "dataforseo") ?? null };
}
