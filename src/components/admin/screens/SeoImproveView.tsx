"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { AdminPage } from "../AdminPage";
import { useAdmin, useAdminCatalog } from "../AdminContext";
import { useDb } from "../DbContext";
import { useRole } from "../useRole";
import { isManager } from "@/lib/team/roles";
import { SeoTabs } from "../SeoTabs";
import { useSeoReport } from "../useSeoReport";
import { UpsellButton, useSeoAccess, useSeoRecos, type RecoStatus } from "../useSeoAccess";
import { inTrial, type SeoAccess } from "@/lib/seo/access";
import { seoAudit } from "@/lib/seo/audit";
import { seoInsights, INSIGHT_LABEL } from "@/lib/seo/insights";
import { fmtDay } from "@/lib/seo/report";
import { useToday } from "@/lib/useToday";
import { PLAN_LABEL } from "@/lib/plans";
import { Locked } from "@/components/seo/SeoReport";
import { LEVEL_ST, RecoItem, ScoreCard, type Reco } from "@/components/seo/SeoReco";
import { SpeedTable } from "@/components/seo/SeoSpeed";
import { speedFrom, type SpeedRow } from "@/lib/seo/speed";
import { AiFix } from "../ai/AiFix";
import { AiDiagnosisCard } from "../ai/AiDiagnosisCard";
import { AiGeoCheck } from "../ai/AiWebCards";

/** Aviso del plan arriba de cada pantalla de Inteligencia SEO. */
export function PlanNote({ access }: { access: SeoAccess | null }) {
  const today = useToday();
  if (!access || !today) return null;
  if (access.preview) return <p className="a-banner info" role="status">Vista {PLAN_LABEL[access.preview]} activada desde Shopin: así ve esta sección una tienda en plan {PLAN_LABEL[access.preview]}.</p>;
  if (access.previewFree) return <p className="a-banner info" role="status">Vista Free activada desde Shopin: así ve esta sección una tienda en plan Free.</p>;
  if (inTrial(access, today)) {
    return (
      <p className="a-banner info row between g2 wrap-row" role="status">
        <span>Estás probando Pro gratis hasta el {fmtDay(access.trialUntil, true)}. Después vuelves a Free, sin cobro.</span>
        <UpsellButton label="Quedarme con Pro" />
      </p>
    );
  }
  if (access.effective !== "free") return null;
  return (
    <p className="a-banner info row between g2 wrap-row" role="status">
      <span>Con tu plan Free ves lo principal. Con Pro ves todas tus búsquedas, todas las oportunidades con qué hacer, y recibes un informe semanal por Telegram.</span>
      <UpsellButton />
    </p>
  );
}

/** Admin › SEO › Qué mejorar: puntaje SEO propio + oportunidades de Google, con «Ir a editar». */
export function SeoImproveView() {
  const { bundle } = useAdmin();
  const { catalog } = useAdminCatalog();
  const db = useDb();
  const ready = db?.state.phase === "ready" ? db.state : null;
  const canEdit = isManager(useRole());
  const access = useSeoAccess();
  const { report, state, reload } = useSeoReport(28);
  const { status, set } = useSeoRecos();
  const [view, setView] = useState<"pending" | RecoStatus>("pending");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  // Velocidad en celular (PageSpeed, cron semanal de Shopin). Sin la migración 0040 queda vacía.
  const [speed, setSpeed] = useState<SpeedRow[] | null>(null);
  useEffect(() => {
    if (!ready || !db) return;
    let alive = true;
    db.client
      .from("seo_speed")
      .select("*")
      .eq("tenant_id", ready.tenantId)
      .eq("strategy", "mobile")
      .then(({ data, error }) => { if (alive) setSpeed(error ? [] : speedFrom(data)); });
    return () => { alive = false; };
  }, [ready, db]);
  const homeSpeed = speed?.find((r) => r.path === "/")?.score ?? null;
  const audit = useMemo(() => seoAudit({ ...bundle, catalog }, report ? report.google?.status === "ok" : null, homeSpeed), [bundle, catalog, report, homeSpeed]);
  const opps: Reco[] = useMemo(
    () =>
      report && access
        ? seoInsights(report, access.rules).map((i) => ({ key: `opp:${i.key}`, tag: INSIGHT_LABEL[i.kind], level: i.kind === "drop" || i.kind === "pagedrop" ? "error" : "warn", title: i.title, fact: i.fact, why: i.why, action: i.action, edit: i.edit, addKeyword: i.addKeyword }))
        : [],
    [report, access],
  );
  const checks: Reco[] = audit.checks.map((c) => ({ key: `audit:${c.key}`, tag: "Puntaje SEO", level: c.level, title: c.title, fact: c.fact, why: c.why, action: c.action, edit: c.edit, items: c.items }));

  const can = access?.effective === "free" ? access.can : null;
  const of = (list: Reco[]) => (view === "pending" ? list.filter((r) => !status.has(r.key)) : list.filter((r) => status.get(r.key) === view));
  const oppList = of(opps);
  const checkList = of(checks);
  const counts = { pending: [...opps, ...checks].filter((r) => !status.has(r.key)).length, done: [...opps, ...checks].filter((r) => status.get(r.key) === "done").length, dismissed: [...opps, ...checks].filter((r) => status.get(r.key) === "dismissed").length };

  async function mark(r: Reco, s: RecoStatus | null) {
    setBusy(true);
    const err = await set(r.key, s);
    setBusy(false);
    setMsg(err ? { ok: false, text: `No se pudo guardar: ${err}` } : { ok: true, text: s === "done" ? "Marcada como hecha." : s === "dismissed" ? "Descartada." : "Volvió a pendientes." });
  }

  async function addKeyword(phrase: string): Promise<boolean> {
    if (!ready || !db) return false;
    setBusy(true);
    const { error } = await db.client.from("seo_keywords").insert({ tenant_id: ready.tenantId, phrase, source: "suggested" });
    setBusy(false);
    if (error) {
      setMsg({ ok: false, text: error.code === "23505" ? "Esa palabra clave ya está en tu lista." : error.code === "P0001" ? error.message : `No se pudo agregar: ${error.message}` });
      return error.code === "23505";
    }
    setMsg({ ok: true, text: `«${phrase}» agregada a tus palabras clave.` });
    reload();
    return true;
  }

  const actionsFor = (r: Reco) => (
    <>
      {r.edit && view === "pending" && <Link className="a-btn sm primary" href={r.edit.href}>{r.edit.label === "Ir a editar" ? "Ir a editar" : r.edit.label}</Link>}
      {canEdit && r.addKeyword && view === "pending" && <button type="button" className="a-btn sm" disabled={busy} onClick={() => addKeyword(r.addKeyword!)}>Agregar a palabras clave</button>}
      {canEdit && view === "pending" && <AiFix reco={r} onKeyword={addKeyword} />}
      {canEdit && view === "pending" && (
        <>
          <button type="button" className="a-btn sm ghost" disabled={busy} onClick={() => mark(r, "done")}>Hecho</button>
          <button type="button" className="a-btn sm ghost" disabled={busy} onClick={() => mark(r, "dismissed")}>Descartar</button>
        </>
      )}
      {canEdit && view !== "pending" && <button type="button" className="a-btn sm ghost" disabled={busy} onClick={() => mark(r, null)}>Volver a pendientes</button>}
    </>
  );

  /** Lista con candado: las primeras `lim` completas; del resto, solo el título. */
  const renderList = (list: Reco[], lim: number | null, what: string) => {
    const open = view !== "pending" || lim == null ? list.length : Math.min(lim, list.length);
    const rest = list.slice(open);
    if (open === 0 && rest.length > 0) {
      // Plan sin detalle: solo el conteo; títulos y contenido quedan difusos (texto de muestra, no el real).
      return (
        <Locked label={`Tienes ${rest.length} ${rest.length === 1 ? what : `${what}s`} para mejorar: míralas en Pro`} upsell={<UpsellButton />} min={180}>
          {[0, 1, 2].slice(0, Math.min(3, rest.length)).map((n) => (
            <div key={n} className="seo-reco"><div className="row g2 wrap-row"><span className="st">Google</span><b>Búsqueda con potencial para subir en Google</b></div><dl><dt>Qué pasa</dt><dd>Posición media 12,4 con 230 impresiones en 28 días.</dd><dt>Qué hacer</dt><dd>Usa la búsqueda en el título y la descripción.</dd></dl></div>
          ))}
        </Locked>
      );
    }
    return (
      <div>
        {list.slice(0, open).map((r) => <RecoItem key={r.key} r={r} full actions={actionsFor(r)} />)}
        {rest.length > 0 && (
          <div style={{ borderTop: "1px solid var(--a-border)" }}>
            {rest.map((r) => (
              <div key={r.key} className="seo-reco"><div className="row g2 wrap-row"><span className={`st ${LEVEL_ST[r.level]}`}>{r.tag}</span><b>{r.title}</b></div></div>
            ))}
            <Locked label={`Qué pasa, por qué y qué hacer en ${rest.length === 1 ? `la otra ${what}` : `las otras ${rest.length} ${what}s`}: disponible en Pro`} upsell={<UpsellButton />} min={150}>
              <div className="seo-reco"><dl><dt>Qué pasa</dt><dd>Posición media 12,4 con 230 impresiones en 28 días.</dd><dt>Por qué</dt><dd>Casi nadie pasa a la página 2.</dd><dt>Qué hacer</dt><dd>Usa la búsqueda en el título y la descripción.</dd></dl></div>
            </Locked>
          </div>
        )}
      </div>
    );
  };

  return (
    <AdminPage title="Qué mejorar" back={{ href: "/admin/seo", label: "SEO" }}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Qué mejorar para salir en Google</h1>
          <p className="a-sub">Tu puntaje SEO se calcula con los datos de tu tienda; las oportunidades salen de lo que Google ve (Search Console). Nada se cambia solo: tú decides.</p>
        </div>
      </div>
      <SeoTabs current="/admin/seo/mejorar" />
      <PlanNote access={access} />
      <AiDiagnosisCard />
      <AiGeoCheck />
      {state === "nodb" && <p className="a-banner warn">Disponible cuando la tienda está conectada a la base de datos.</p>}
      {msg && <p className={msg.ok ? "a-cap" : "a-banner err"} role="status">{msg.text}</p>}

      <section className="a-card stack g3" aria-labelledby="sc-h">
        <h2 className="a-h2" id="sc-h">Puntaje SEO de tu tienda</h2>
        <ScoreCard audit={audit} />
        {audit.passed.length > 0 && (
          <details>
            <summary className="a-cap" style={{ cursor: "pointer" }}>Lo que ya está bien ({audit.passed.length})</summary>
            <p className="a-cap">{audit.passed.join(" · ")}</p>
          </details>
        )}
      </section>

      {speed && speed.length > 0 && (
        <section className="a-card flush" aria-labelledby="sp-h" id="velocidad">
          <div className="a-card-h"><h2 className="a-h2" id="sp-h">Velocidad en celular</h2></div>
          <SpeedTable rows={speed} full={!access || access.can.speed} upsell={<UpsellButton />} />
        </section>
      )}

      <div className="a-seg a-tabs" role="group" aria-label="Estado">
        {([["pending", `Pendientes (${counts.pending})`], ["done", `Hechas (${counts.done})`], ["dismissed", `Descartadas (${counts.dismissed})`]] as const).map(([k, label]) => (
          <button key={k} type="button" className={view === k ? "on" : ""} aria-pressed={view === k} onClick={() => setView(k)}>{label}</button>
        ))}
      </div>

      <section className="a-card flush" aria-labelledby="op-h">
        <div className="a-card-h"><h2 className="a-h2" id="op-h">Oportunidades en Google{oppList.length ? ` (${oppList.length})` : ""}</h2></div>
        {state === "loading" || !access ? (
          <p className="a-cap" style={{ padding: "12px 20px" }} role="status">Cargando…</p>
        ) : !report || report.google?.status !== "ok" ? (
          <p className="a-cap" style={{ padding: "12px 20px" }}>Cuando tu tienda esté conectada a Search Console, aquí verás por qué búsquedas puedes crecer.</p>
        ) : oppList.length === 0 ? (
          <p className="a-cap" style={{ padding: "12px 20px" }}>{view === "pending" ? "Nada urgente por ahora en los últimos 28 días. Con pocas visitas, Google necesita más tiempo para mostrar patrones." : "Ninguna todavía."}</p>
        ) : (
          renderList(oppList, can ? can.opportunities : null, "oportunidad")
        )}
      </section>

      <section className="a-card flush" aria-labelledby="ck-h">
        <div className="a-card-h"><h2 className="a-h2" id="ck-h">Para subir tu puntaje{checkList.length ? ` (${checkList.length})` : ""}</h2></div>
        {checkList.length === 0 ? (
          <p className="a-cap" style={{ padding: "12px 20px" }}>{view === "pending" ? "¡Todo en orden! Tu tienda cumple lo básico para Google." : "Ninguna todavía."}</p>
        ) : (
          renderList(checkList, can ? can.checks : null, "mejora")
        )}
      </section>
    </AdminPage>
  );
}
