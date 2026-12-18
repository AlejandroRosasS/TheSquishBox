import { FoldCard } from "./FoldCard";
import type { Brand } from "@/lib/shopin/data";
import type { Launch, Step } from "@/lib/shopin/launch";
import { vercelEnv } from "@/lib/shopin/newBrand";
import { BaseDomainForm, ConfirmAction, CronButton, DemoMarkForm, EnvBlock, MarkStep, PlaceSearch, RecheckButton } from "./LaunchActions";
import { GoogleButton } from "./VercelActions";

const WHO: Record<Step["who"], string> = { shopin: "Shopin", alejandro: "Tú", marca: "La marca" };
const ICON: Record<Step["state"], string> = { done: "✓", todo: "○", unknown: "?", optional: "–" };
const SR: Record<Step["state"], string> = { done: "Hecho", todo: "Falta", unknown: "No se pudo comprobar", optional: "Opcional" };

/** Lista de lanzamiento: los pasos del plan con su estado detectado y los botones que reemplazan a los SQL. */
export function LaunchCard({ b, l, canEdit, vercelLinked = false, merchantReady = false }: { b: Brand; l: Launch; canEdit: boolean; vercelLinked?: boolean; merchantReady?: boolean }) {
  if (!l.ready) {
    return (
      <FoldCard id="lanzamiento" title="Lanzamiento">
        <p className="a-sub">Falta correr la migración <code>0025_shopin_onboarding.sql</code> en Supabase.</p>
      </FoldCard>
    );
  }
  const env = vercelEnv({
    slug: b.slug,
    host: l.wwwHost && b.status === "active" ? l.wwwHost : l.demoHost,
    supabaseUrl: process.env.NEXT_PUBLIC_SUPABASE_URL ?? "<igual que en thesquishbox>",
    publishableKey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "<igual que en thesquishbox>",
    cronSecret: null,
  });
  const pilot = b.status === "pilot";
  const done = l.phases.flatMap((p) => p.steps).filter((s) => s.state === "done").length;
  // Los opcionales no cuentan: no hacen falta para operar.
  const total = l.phases.flatMap((p) => p.steps).filter((s) => s.state !== "optional").length;
  const cronHost = l.cron?.url ? new URL(l.cron.url).host : null;
  const state = (id: string) => l.phases.flatMap((p) => p.steps).find((s) => s.id === id)?.state;

  return (
    <FoldCard
      id="lanzamiento"
      title="Lanzamiento"
      meta={
        <>
          <span className="a-cap">
            {done} de {total} pasos
          </span>
          <span className="grow" />
          <RecheckButton checkedAt={l.checkedAt} />
        </>
      }
    >
      {b.demo && (
        <p className="shp-ok" role="note">
          Marca demo: vive en{" "}
          <a href={b.demo.url} target="_blank" rel="noreferrer">
            {b.demo.url}
          </a>{" "}
          y se queda en piloto. No tiene dominio propio ni pase a producción; los módulos y el plan se prenden y apagan desde esta ficha como en cualquier marca.
        </p>
      )}
      <div className="shp-launch">
        {l.phases.map((p) => (
          <div key={p.title} className="stack g2">
            <h3 className="shp-launch-t">{p.title}</h3>
            <ul className="shp-steps">
              {p.steps.map((s) => (
                <li key={s.id} className={`shp-step ${s.state}`}>
                  <span className="shp-step-i" aria-hidden="true">
                    {ICON[s.state]}
                  </span>
                  <span className="stack">
                    <span>
                      <span className="sr-only">{SR[s.state]}: </span>
                      {s.label} <span className="a-cap">· {WHO[s.who]}</span>
                    </span>
                    {s.detail && <span className="a-cap">{s.detail}</span>}
                    {(s.how?.length || s.link) && s.state !== "done" && (
                      <details className="shp-how">
                        <summary>Cómo se hace</summary>
                        {s.how && (
                          <ol>
                            {s.how.map((h) => (
                              <li key={h}>{h}</li>
                            ))}
                          </ol>
                        )}
                        {s.link && (
                          <a className="a-cap" href={s.link.href} target="_blank" rel="noreferrer">
                            {s.link.label} ↗
                          </a>
                        )}
                      </details>
                    )}
                    {s.manual && canEdit && <MarkStep slug={b.slug} step={s.id} done={s.state === "done"} />}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>

      {canEdit && (
        <div className="shp-launch-acts">
          {!l.baseDomain && pilot && !b.demo && <BaseDomainForm slug={b.slug} />}
          {!l.baseDomain && pilot && !b.demo && <DemoMarkForm slug={b.slug} />}
          {l.baseDomain && state("ga4") !== "done" && <GoogleButton slug={b.slug} kind="ga" />}
          {l.baseDomain && state("gsc") !== "done" && <GoogleButton slug={b.slug} kind="gsc" />}
          {l.baseDomain && b.status === "active" && state("gsc-sitemap") !== "done" && state("gsc") === "done" && <GoogleButton slug={b.slug} kind="sitemap" />}
          {l.baseDomain && merchantReady && (
            <GoogleButton
              slug={b.slug}
              kind="merchant"
              label={state("merchant") === "done" ? "Completar o revisar Merchant Center" : undefined}
            />
          )}
          {l.baseDomain && (state("bing") !== "done" || (b.status === "active" && state("bing-sitemap") !== "done")) && (
            <GoogleButton slug={b.slug} kind="bing" label={state("bing") === "done" ? "Enviar sitemap y páginas a Bing" : undefined} />
          )}
          {state("gbp-reviews") && <PlaceSearch slug={b.slug} name={b.name} done={state("gbp-reviews") === "done"} />}
          {l.demoHost && !l.cron && pilot && <CronButton slug={b.slug} host={l.demoHost} hasSecret={l.hasCronSecret} label="Crear cron de avisos" />}
          {l.cron && l.hasCronSecret && l.wwwHost && b.status === "active" && cronHost !== l.wwwHost && (
            <CronButton slug={b.slug} host={l.wwwHost} hasSecret label="Mover el cron de avisos a www" />
          )}
          {pilot && l.testOrders > 0 && (
            <ConfirmAction
              slug={b.slug}
              kind="reset"
              label={`Borrar ${l.testOrders} pedidos de prueba`}
              warning="Borra todos los pedidos de esta marca (con sus avisos e historial) y el próximo pedido vuelve a ser el #0001. Queda un respaldo en el historial de Shopin."
            />
          )}
          {pilot && l.baseDomain && !b.demo && (
            <ConfirmAction
              slug={b.slug}
              kind="golive"
              label="Pasar a producción"
              warning={
                vercelLinked
                  ? `La marca pasa a usar ${l.wwwHost} en sus enlaces, queda «Activa», su cron de avisos apunta a www y Shopin pone STORE_LIVE=1 y SITE_URL en Vercel y vuelve a desplegar.`
                  : `La marca pasa a usar ${l.wwwHost} en sus enlaces, queda «Activa» y su cron de avisos apunta a www. Después cambia STORE_LIVE=1 y SITE_URL en Vercel y haz Redeploy.`
              }
            />
          )}
        </div>
      )}

      {canEdit && !vercelLinked && (pilot || !l.hasCronSecret) && (
        <details className="shp-env-d">
          <summary>Variables para el proyecto de Vercel</summary>
          <p className="a-cap">
            En Vercel › el proyecto de la marca › Settings › Environment Variables › Import .env, pega esto y completa lo que está entre &lt;&gt; con lo del
            proyecto thesquishbox.
          </p>
          <EnvBlock slug={b.slug} text={env} hasSecret={l.hasCronSecret} />
        </details>
      )}
    </FoldCard>
  );
}
