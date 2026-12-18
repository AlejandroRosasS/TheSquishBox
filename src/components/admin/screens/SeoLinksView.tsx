"use client";

import { useEffect, useMemo, useState } from "react";
import { AdminPage } from "../AdminPage";
import { useAdmin } from "../AdminContext";
import { useDb } from "../DbContext";
import { useRole } from "../useRole";
import { isManager } from "@/lib/team/roles";
import { SeoTabs } from "../SeoTabs";
import { UpsellButton, useSeoAccess, useSeoRecos } from "../useSeoAccess";
import { PlanNote } from "./SeoImproveView";
import { Locked } from "@/components/seo/SeoReport";
import { BingLinks, DataForSeoLinks, LinksSample } from "@/components/seo/SeoLinks";
import { offSiteSteps, type LinkRow } from "@/lib/seo/links";
import { presenceOf } from "@/lib/presence";
import { quoteLinksAction, refreshLinksAction } from "@/app/admin/links-actions";
import type { RefreshQuote } from "@/lib/seo/linksSync";
import { AiMentions } from "../ai/AiWebCards";

/** Admin › SEO › Enlaces: checklist «Fuera de tu web» (todos), referencia de Bing (Pro) y DataForSEO (Deluxe). */
export function SeoLinksView() {
  const { bundle } = useAdmin();
  const db = useDb();
  const ready = db?.state.phase === "ready" ? db.state : null;
  const client = ready ? db!.client : null;
  const canEdit = isManager(useRole());
  const access = useSeoAccess();
  const { status, set } = useSeoRecos();
  const level = access?.can.links ?? "none";
  const [rows, setRows] = useState<LinkRow[] | null>(null);
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [quote, setQuote] = useState<RefreshQuote | null>(null);
  const [tick, setTick] = useState(0);
  const slug = bundle.tenant.slug;

  useEffect(() => {
    if (!client || !ready) return;
    let live = true;
    Promise.all([
      client.from("seo_links").select("*").eq("tenant_id", ready.tenantId).order("checked_at", { ascending: false }).limit(20),
      client.rpc("seo_links_enabled", { tenant_slug: slug }),
    ]).then(([l, e]) => {
      if (!live) return;
      setRows(l.error ? [] : ((l.data ?? []) as LinkRow[]));
      setEnabled(e.error ? false : Boolean(e.data));
    });
    return () => {
      live = false;
    };
  }, [client, ready, slug, tick]);

  const bing = rows?.filter((r) => r.source === "bing") ?? [];
  const dfs = rows?.find((r) => r.source === "dataforseo") ?? null;
  const steps = useMemo(() => offSiteSteps(presenceOf(bundle.tenant).mode, bundle.tenant.instagram || null), [bundle.tenant]);
  const done = steps.filter((s) => status.get(`off:${s.id}`) === "done").length;

  async function mark(id: string, s: "done" | "dismissed" | null) {
    setBusy(true);
    const err = await set(`off:${id}`, s);
    setBusy(false);
    if (err) setMsg({ ok: false, text: `No se pudo guardar: ${err}` });
  }

  async function askRefresh() {
    setBusy(true);
    setMsg(null);
    const q = await quoteLinksAction();
    setBusy(false);
    if (!q.ok) return setMsg({ ok: false, text: q.message });
    if (q.quote.blocked) return setMsg({ ok: false, text: q.quote.blocked });
    if (q.quote.included || q.quote.feePen === 0) return run(null);
    setQuote(q.quote);
  }

  async function run(fee: number | null) {
    setBusy(true);
    setQuote(null);
    const r = await refreshLinksAction(fee);
    setBusy(false);
    setMsg(r.ok ? { ok: true, text: r.text } : { ok: false, text: r.message });
    if (r.ok) setTick((t) => t + 1);
  }

  return (
    <AdminPage title="Enlaces" back={{ href: "/admin/seo", label: "SEO" }}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Quién habla de tu tienda</h1>
          <p className="a-sub">Google confía más en las tiendas que otras webs mencionan y enlazan. Aquí ves qué hacer fuera de tu web y, según tu plan, quién te enlaza.</p>
        </div>
      </div>
      <SeoTabs current="/admin/seo/enlaces" />
      <PlanNote access={access} />
      <AiMentions />
      {msg && <p className={msg.ok ? "a-cap" : "a-banner err"} role="status">{msg.text}</p>}

      <section className="a-card flush" aria-labelledby="off-h">
        <div className="a-card-h"><h2 className="a-h2" id="off-h">Fuera de tu web ({done} de {steps.length} hechos)</h2></div>
        {steps.map((s) => {
          const st = status.get(`off:${s.id}`);
          return (
            <article key={s.id} className="seo-reco" aria-label={s.title} style={st ? { opacity: 0.65 } : undefined}>
              <div className="row g2 wrap-row">
                <span className={`st ${st === "done" ? "pagado" : st === "dismissed" ? "cancelado" : "pend"}`}>{st === "done" ? "Hecho" : st === "dismissed" ? "No aplica" : "Pendiente"}</span>
                <b>{s.title}</b>
              </div>
              {!st && (
                <dl>
                  <dt>Por qué</dt><dd>{s.why}</dd>
                  <dt>Cómo</dt><dd>{s.how}{s.href && <> <a href={s.href} target="_blank" rel="noopener noreferrer">Abrir</a></>}</dd>
                </dl>
              )}
              {canEdit && (
                <div className="row g2 wrap-row">
                  {st ? (
                    <button type="button" className="a-btn sm ghost" disabled={busy} onClick={() => mark(s.id, null)}>Volver a pendiente</button>
                  ) : (
                    <>
                      <button type="button" className="a-btn sm" disabled={busy} onClick={() => mark(s.id, "done")}>Hecho</button>
                      <button type="button" className="a-btn sm ghost" disabled={busy} onClick={() => mark(s.id, "dismissed")}>No aplica</button>
                    </>
                  )}
                </div>
              )}
            </article>
          );
        })}
      </section>

      <section className="a-card flush" aria-labelledby="bing-h">
        <div className="a-card-h"><h2 className="a-h2" id="bing-h">Enlaces según Bing (referencia)</h2></div>
        {!access || rows === null ? (
          <p className="a-cap" style={{ padding: "12px 20px" }} role="status">Cargando…</p>
        ) : level === "none" ? (
          <Locked label="Cuántas webs enlazan a tu tienda: disponible en Pro" upsell={<UpsellButton />} min={150}>
            <LinksSample />
          </Locked>
        ) : bing.length ? (
          <BingLinks row={bing[0]} prev={bing[1] ?? null} />
        ) : (
          <p className="a-cap" style={{ padding: "12px 20px" }}>Todavía no hay datos de Bing para tu tienda. Se miden cada lunes; primero hay que agregar la tienda a Bing Webmaster Tools (paso «Agrega tu tienda a Bing» de arriba).</p>
        )}
      </section>

      <section className="a-card flush" aria-labelledby="dfs-h">
        <div className="a-card-h row between g2 wrap-row">
          <h2 className="a-h2" id="dfs-h">Quién te enlaza (completo)</h2>
          {level === "full" && enabled && canEdit && (
            <button type="button" className="a-btn sm" disabled={busy} onClick={askRefresh}>{busy ? "Midiendo…" : "Actualizar ahora"}</button>
          )}
        </div>
        {quote && (
          <div className="a-banner info row between g2 wrap-row" role="alertdialog" aria-label="Medición extra" style={{ margin: "0 20px 12px" }}>
            <span>Ya usaste las mediciones incluidas de este mes. Esta medición extra cuesta S/ {quote.feePen.toFixed(2)} (IGV incluido) y se suma a tu próximo cobro.</span>
            <span className="row g2">
              <button type="button" className="a-btn sm primary" disabled={busy} onClick={() => run(quote.feePen)}>Medir por S/ {quote.feePen.toFixed(2)}</button>
              <button type="button" className="a-btn sm ghost" onClick={() => setQuote(null)}>Cancelar</button>
            </span>
          </div>
        )}
        {!access || rows === null ? (
          <p className="a-cap" style={{ padding: "12px 20px" }} role="status">Cargando…</p>
        ) : level !== "full" ? (
          <Locked label="Qué webs te enlazan, tu autoridad y los enlaces nuevos y perdidos: disponible en Deluxe" upsell={<UpsellButton label="Pasar a Deluxe" />} min={150}>
            <LinksSample />
          </Locked>
        ) : !enabled ? (
          <p className="a-cap" style={{ padding: "12px 20px" }}>Disponible en tu plan. Escríbenos para activarlo: se mide una vez al mes, y puedes pedir mediciones extra.</p>
        ) : dfs ? (
          <DataForSeoLinks row={dfs} />
        ) : (
          <p className="a-cap" style={{ padding: "12px 20px" }}>Todavía no hay mediciones. La primera se hace el próximo lunes, o ahora con «Actualizar ahora».</p>
        )}
      </section>
    </AdminPage>
  );
}
