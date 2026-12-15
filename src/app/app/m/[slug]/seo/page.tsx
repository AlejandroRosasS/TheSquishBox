import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { AIBack } from "@/components/admin/AdminIcons";
import { serviceClient } from "@/lib/db/service";
import { isPeriod, reportFrom } from "@/lib/seo/report";
import { KeywordTable, SeoSummary } from "@/components/seo/SeoReport";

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
  const [{ data: t }, { data, error }] = await Promise.all([
    db.from("tenants").select("name").eq("slug", slug).maybeSingle(),
    db.rpc("seo_report", { tenant_slug: slug, n_days: days }),
  ]);
  const r = error ? null : reportFrom(data);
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
          <SeoSummary r={r} nav={{ period: days, linkBase: `/app/m/${slug}/seo` }} />
          <section className="a-card flush stack g3">
            <div className="a-card-h"><h2 className="a-h2">Palabras clave objetivo</h2></div>
            <KeywordTable r={r} />
          </section>
        </div>
      )}
    </ShopinShell>
  );
}
