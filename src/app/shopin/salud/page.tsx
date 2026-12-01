import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { checkDomain, listBrands, type Brand, type DomainCheck } from "@/lib/shopin/data";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { ago, serverNow } from "@/components/shopin/format";

export default function SaludPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Salud />
    </Suspense>
  );
}

type Check = { label: string; ok: boolean; text: string };

const IG_STALE_H = 36; // el cron de Instagram corre una vez al día

function checks(b: Brand, dom: DomainCheck | null, now: number): Check[] {
  const igAge = b.ig?.lastSyncAt ? (now - Date.parse(b.ig.lastSyncAt)) / 3_600_000 : Infinity;
  return [
    {
      label: "Dominio",
      ok: Boolean(dom?.ok),
      text: !b.domain ? "Sin dominio" : dom?.ok ? `${b.domain} responde` : `${b.domain} no responde${dom?.status ? ` (${dom.status})` : ""}`,
    },
    {
      label: "Avisos de pedidos",
      ok: b.failedAlerts === 0,
      text: b.failedAlerts === 0 ? "Sin fallas en 7 días" : `${b.failedAlerts} fallaron en 7 días`,
    },
    {
      label: "Instagram",
      ok: b.ig?.status === "ok" && igAge < IG_STALE_H,
      text: !b.ig ? "No conectado" : b.ig.status !== "ok" ? `@${b.ig.username}: ${b.ig.status}` : `@${b.ig.username}, sync ${ago(b.ig.lastSyncAt, now)}`,
    },
  ];
}

/** Salud: lo que puede estar fallando en cada marca, lo que falla primero. */
async function Salud() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const brands = (await listBrands()).filter((b) => b.status !== "closed");
  const doms = await Promise.all(brands.map((b) => (b.domain ? checkDomain(b.domain) : Promise.resolve(null))));
  const now = serverNow();
  const rows = brands
    .map((b, i) => ({ b, list: checks(b, doms[i], now) }))
    .map((r) => ({ ...r, bad: r.list.filter((c) => !c.ok).length }))
    .sort((x, y) => y.bad - x.bad);
  const allOk = rows.every((r) => r.bad === 0);

  return (
    <ShopinShell current="salud" email={access.email}>
      <div className="stack g1">
        <h1 className="a-h1">Salud</h1>
        <p className="a-sub">{allOk ? "Todo en orden en todas las marcas." : "Primero las marcas con algo que revisar."}</p>
      </div>
      <div className="a-grid2">
        {rows.map(({ b, list, bad }) => (
          <section key={b.id} className="a-card">
            <div className="a-card-h">
              <h2 className="a-label" style={{ fontSize: 14 }}>{b.name}</h2>
              <span className={`st ${bad ? "error" : "publicado"}`}>{bad ? `${bad} por revisar` : "OK"}</span>
            </div>
            <ul className="shp-list">
              {list.map((c) => (
                <li key={c.label}>
                  <strong>{c.label}</strong>
                  <span className={c.ok ? "muted" : "warn"}>{c.text}</span>
                </li>
              ))}
            </ul>
            <Link className="a-btn" href={`/shopin/m/${b.slug}`}>Ver ficha</Link>
          </section>
        ))}
      </div>
      <p className="a-cap">El estado del último deploy en Vercel se suma más adelante (necesita un token de Vercel en este proyecto).</p>
    </ShopinShell>
  );
}
