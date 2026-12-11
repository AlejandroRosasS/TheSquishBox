import type { Brand } from "@/lib/shopin/data";
import type { VercelState } from "@/lib/shopin/vercelBrand";
import { SHARED_KEYS } from "@/lib/shopin/vercel";
import { TelegramTokenForm, VercelButtons, VercelConnect } from "./VercelActions";

const STATE: Record<string, string> = { READY: "listo", BUILDING: "construyendo", QUEUED: "en cola", INITIALIZING: "iniciando", ERROR: "con error", CANCELED: "cancelado" };

/** Proyecto de Vercel de la marca: crearlo o vincularlo, variables, dominios y despliegue, sin entrar a Vercel. */
export function VercelCard({ b, v, canEdit }: { b: Brand; v: VercelState; canEdit: boolean }) {
  if (!v.configured) {
    return (
      <section className="a-card stack g2">
        <h2 className="a-label">Vercel</h2>
        <p className="a-sub">
          Para crear y manejar el proyecto de cada marca desde aquí, pon <code>VERCEL_TOKEN</code> y <code>VERCEL_TEAM_ID</code> en el proyecto de Shopin en Vercel y haz Redeploy.
        </p>
      </section>
    );
  }
  const shared = v.shared;
  const missing = shared.ok ? shared.missing : [];
  const unlinked = shared.ok ? shared.unlinked : [];
  const own = new Set(v.envKeys);
  const dupes = SHARED_KEYS.filter((k) => own.has(k));

  return (
    <section className="a-card stack g3" aria-labelledby="vercel-h">
      <div className="shp-launch-h">
        <h2 className="a-label" id="vercel-h">
          Vercel
        </h2>
        {v.link && (
          <span className="a-cap">
            Proyecto <strong>{v.link.name}</strong>
            {v.deployment && ` · último despliegue ${STATE[v.deployment.state] ?? v.deployment.state.toLowerCase()}`}
          </span>
        )}
      </div>

      {missing.length > 0 && (
        <p className="shp-err">
          Faltan en el team estas variables compartidas: {missing.join(", ")}. Créalas en Vercel › Team Settings › Environment Variables.
        </p>
      )}

      {!v.link ? (
        canEdit ? (
          <VercelConnect slug={b.slug} />
        ) : (
          <p className="a-sub">Sin proyecto vinculado.</p>
        )
      ) : (
        <>
          {v.error && <p className="shp-err">{v.error}</p>}
          <dl className="shp-kv">
            <dt>Compartidas</dt>
            <dd>{!shared.ok ? shared.error : unlinked.length ? <span className="warn">Sin enlazar: {unlinked.join(", ")}</span> : "Todas enlazadas"}</dd>
            {dupes.length > 0 && (
              <>
                <dt>Repetidas</dt>
                <dd>
                  <span className="warn">
                    El proyecto también tiene su propia copia de {dupes.join(", ")}: esa gana sobre la compartida. Bórrala en Vercel cuando la compartida esté enlazada.
                  </span>
                </dd>
              </>
            )}
            <dt>Propias</dt>
            <dd>{["TENANT", "SITE_URL", "CRON_SECRET", "TELEGRAM_BOT_TOKEN", "STORE_LIVE"].map((k) => `${k} ${own.has(k) ? "✓" : "—"}`).join(" · ")}</dd>
          </dl>

          {v.domains.length > 0 && (
            <ul className="shp-steps">
              {v.domains.map((d) => {
                const ok = d.verified && d.dnsOk === true;
                const sub = d.name.split(".").length > 2 ? d.name.split(".")[0] : "@";
                return (
                  <li key={d.name} className={`shp-step ${ok ? "done" : "todo"}`}>
                    <span className="shp-step-i" aria-hidden="true">
                      {ok ? "✓" : "○"}
                    </span>
                    <span className="stack">
                      <span>
                        <span className="sr-only">{ok ? "Listo" : "Falta"}: </span>
                        {d.name}
                        {d.redirect && <span className="a-cap"> → {d.redirect}</span>}
                      </span>
                      {!ok && d.dnsOk === false && (
                        <span className="a-cap">
                          DNS: {sub === "@" ? `registro A con Host «@» y valor ${d.a ?? "76.76.21.21"}` : `CNAME con Host «${sub}» y valor ${d.cname ?? "cname.vercel-dns.com"}`}
                        </span>
                      )}
                      {d.txt.map((t) => (
                        <span key={t.value} className="a-cap">
                          Verificación: TXT con Host «{t.domain.replace(`.${b.domain?.replace(/^(www|demo)\./, "") ?? ""}`, "")}» y valor {t.value}
                        </span>
                      ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}

          {canEdit && (
            <>
              <VercelButtons slug={b.slug} kinds={["shared", "domains", "env", "redeploy"]} />
              <TelegramTokenForm slug={b.slug} hasToken={own.has("TELEGRAM_BOT_TOKEN")} />
            </>
          )}
        </>
      )}
    </section>
  );
}
