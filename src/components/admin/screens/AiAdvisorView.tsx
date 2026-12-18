"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AdminPage } from "../AdminPage";
import { useAdmin, useAdminCatalog } from "../AdminContext";
import { SeoTabs } from "../SeoTabs";
import { MaturityCard } from "../MaturityCard";
import { useStoredDoc } from "@/lib/admin/useStoredDoc";
import type { Seo } from "@/lib/types";
import type { Role } from "@/lib/team/roles";
import { soles } from "@/lib/plans";
import {
  AI_MODE_LABEL,
  LEVEL_LABEL,
  creditsLeft,
  exitFee,
  packPrice,
  type AiItem,
  type AiMode,
  type AiPackId,
  type AiProfileData,
  type ProductDraft,
  type ReportDraft,
  titleOptionsOf,
  diagnosisCredit,
  diagnosisPending,
} from "@/lib/ai/config";
import type { AiState } from "@/lib/ai/server";
import {
  aiAnswersAction,
  aiBuyAction,
  aiDiagnosisAction,
  aiCancelAction,
  aiChangePackAction,
  aiEvaluateAction,
  aiExitAction,
  aiItemAction,
  aiOverageAction,
  aiProductAction,
  aiProfileAction,
  aiReportAction,
  aiStateAction,
} from "@/app/admin/ai-actions";

const fmt = (ymd: string | null) => (ymd ? ymd.split("-").reverse().join("/") : "");
const LEVEL_ST = { alta: "prio-alta", media: "prio-media", baja: "prio-baja" } as const;

/** Admin › SEO › Asesor IA: contratar, bienvenida (evaluación + preguntas + perfil), textos de productos e informes. */
export function AiAdvisorView() {
  const [state, setState] = useState<AiState | null>(null);
  const [role, setRole] = useState<Role>("staff");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<AiMode>("annual");

  const load = useCallback(async () => {
    const r = await aiStateAction();
    if (r.ok) {
      setState(r.state);
      setRole(r.role);
      setErr(null);
    } else setErr(r.message);
  }, []);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- leer el estado del asesor desde el servidor al abrir
    void load();
  }, [load]);
  // Llegada desde otra pantalla («Ver packs anuales / mes a mes»): elegir la modalidad y bajar a los packs.
  const ready = Boolean(state?.ready);
  useEffect(() => {
    if (!ready) return;
    const m = new URLSearchParams(window.location.search).get("modo");
    // eslint-disable-next-line react-hooks/set-state-in-effect -- modalidad que viene en el link
    if (m === "annual" || m === "monthly") setMode(m);
    if (window.location.hash === "#ai-packs") requestAnimationFrame(() => document.getElementById("ai-packs")?.scrollIntoView({ block: "start" }));
  }, [ready]);

  const run = async (key: string, fn: () => Promise<{ ok: boolean; message: string }>) => {
    setBusy(key);
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) await load();
    } catch {
      setMsg({ ok: false, text: "No pudimos completar la acción. Inténtalo de nuevo." });
    } finally {
      setBusy(null);
    }
  };

  const owner = role === "owner";
  const canUse = role !== "staff";

  return (
    <AdminPage title="Asesor IA" back={{ href: "/admin/seo", label: "SEO" }}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Asesor IA de SEO y GEO</h1>
          <p className="a-sub">Un asesor con inteligencia artificial que conoce tu tienda: llena tus textos para Google e interpreta tus resultados, para que te encuentren en Google y en las IAs como ChatGPT. Nada se publica solo: tú decides.</p>
        </div>
      </div>
      <SeoTabs current="/admin/seo/asesor" />
      {err && <p className="a-banner err" role="alert">{err}</p>}
      {msg && <p className={msg.ok ? "a-banner info" : "a-banner err"} role="status">{msg.text}</p>}
      {!state && !err && <p className="a-cap" role="status">Cargando…</p>}
      {state && !state.ready && <p className="a-banner warn">El Asesor IA estará disponible pronto.</p>}
      {state?.ready && (
        <>
          {!state.status.orderId && <BuyBanner state={state} owner={owner} busy={busy} run={run} setMode={setMode} />}
          {state.maturity && <MaturityCard m={state.maturity} cfg={state.config.maturity} />}
          {state.status.orderId ? (
            <Subscription state={state} owner={owner} busy={busy} run={run} />
          ) : (
            <>
              {state.profile.diagnosis.paidAt && canUse && <Welcome key={state.profile.evaluatedAt ?? "none"} state={state} busy={busy} run={run} />}
              <Packs state={state} owner={owner} busy={busy} run={run} mode={mode} setMode={setMode} />
            </>
          )}
          {state.status.orderId && canUse && (
            <>
              <Welcome key={state.profile.evaluatedAt ?? "none"} state={state} busy={busy} run={run} />
              {state.profile.status === "ready" && <Tools state={state} busy={busy} run={run} />}
              <Items items={state.items} busy={busy} run={run} />
            </>
          )}
          {(state.status.orderId || state.profile.diagnosis.paidAt) && !canUse && <p className="a-cap">El Asesor IA lo usan el Dueño y los Administradores de la tienda.</p>}
        </>
      )}
    </AdminPage>
  );
}

type RunFn = (key: string, fn: () => Promise<{ ok: boolean; message: string }>) => Promise<void>;
type P = { state: AiState; busy: string | null; run: RunFn };

// ─────────── Diagnóstico de pago único (sin suscripción) ───────────

/** Siempre arriba (sin pack): diagnóstico de pago único (comprar o actualizar) y acceso a los packs mensual y anual. */
function BuyBanner({ state, owner, busy, run, setMode }: P & { owner: boolean; setMode: (m: AiMode) => void }) {
  const { config, profile } = state;
  const d = config.diagnosis;
  if (!config.enabled) return <p className="a-banner info">El Asesor IA estará a la venta pronto. Te avisaremos.</p>;
  const pending = diagnosisPending(profile);
  const refresh = Boolean(profile.evaluation);
  const from = Math.min(...config.packs.map((p) => p.annual));
  const fromMonthly = Math.min(...config.packs.map((p) => p.monthly));
  const goPacks = (m: AiMode) => {
    setMode(m);
    document.getElementById("ai-packs")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };
  const noCard = <Link className="a-btn" href="/admin/ajustes">Agrega una tarjeta para comprar</Link>;
  return (
    <section className="ai-buy" aria-label="Comprar el Asesor IA">
      {d.enabled && (
        <div className="ai-buy-opt">
          <div className="row g2 wrap-row" style={{ justifyContent: "space-between" }}>
            <b>{refresh ? "Actualiza tu diagnóstico" : "Diagnóstico de tu tienda"}</b>
            <span><b>{soles(d.price)}</b> <span className="a-cap">pago único</span></span>
          </div>
          <span className="a-cap">
            {refresh
              ? `Volvemos a revisar toda tu tienda con tus datos de hoy, te hacemos las preguntas y actualizamos tu perfil y tu plan de 30 días. Cada actualización es un pago único de ${soles(d.price)}.`
              : "Revisamos toda tu tienda (productos, textos, SEO, Google y zonas de entrega), te decimos qué mejorar por prioridad y armamos el perfil de tu marca con un plan de 30 días."}
            {d.creditDays > 0 && ` Si contratas un pack en los ${d.creditDays} días siguientes, te lo descontamos del primer mes.`}
          </span>
          <div>
            {pending ? (
              <a className="a-btn" href="#ai-w">Ya lo pagaste: empieza la evaluación</a>
            ) : !owner ? (
              <span className="a-cap">Solo el Dueño de la tienda puede comprarlo.</span>
            ) : !state.hasCard ? (
              noCard
            ) : (
              <button type="button" className="a-btn primary" disabled={busy !== null} onClick={() => run("diag", aiDiagnosisAction)}>
                {busy === "diag" ? "Cobrando…" : `${refresh ? "Actualizar" : "Comprar"} diagnóstico por ${soles(d.price)}`}
              </button>
            )}
          </div>
        </div>
      )}
      <div className="ai-buy-opt">
        <div className="row g2 wrap-row" style={{ justifyContent: "space-between" }}>
          <b>Asesor IA con créditos</b>
          <span><span className="a-cap">desde</span> <b>{soles(from)}</b> <span className="a-cap">al mes</span></span>
        </div>
        <span className="a-cap">Incluye el diagnóstico y lo actualiza con tus créditos cuando quieras, además de textos para tus productos e informes de Google. Anual con pago mensual desde {soles(from)}, o mes a mes desde {soles(fromMonthly)}.</span>
        <div className="row g2 wrap-row">
          <button type="button" className="a-btn primary" onClick={() => goPacks("annual")}>Ver packs anuales</button>
          <button type="button" className="a-btn" onClick={() => goPacks("monthly")}>Ver packs mes a mes</button>
        </div>
      </div>
    </section>
  );
}

// ─────────── Packs (sin suscripción) ───────────

function Packs({ state, owner, busy, run, mode, setMode }: P & { owner: boolean; mode: AiMode; setMode: (m: AiMode) => void }) {
  const { config } = state;
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Lima" });
  const credit = (price: number) => diagnosisCredit(config, state.profile.diagnosis, today, price);
  if (!config.enabled) return null;
  return (
    <section className="a-card stack g3" aria-labelledby="ai-packs-h" id="ai-packs" style={{ scrollMarginTop: 80 }}>
      <div className="a-card-h wrap-row">
        <h2 className="a-h2" id="ai-packs-h">Elige tu pack</h2>
        <div className="a-seg" role="group" aria-label="Modalidad">
          {(["annual", "monthly"] as const).map((m) => (
            <button key={m} type="button" className={mode === m ? "on" : ""} aria-pressed={mode === m} onClick={() => setMode(m)}>{AI_MODE_LABEL[m]}</button>
          ))}
        </div>
      </div>
      <p className="a-cap">
        Cada acción del asesor usa créditos: por ejemplo, los textos de un producto usan unos {config.estimate.product} y un informe unos {config.estimate.report}. Los créditos se renuevan cada mes.
        {config.freeOnboarding && !state.profile.diagnosis.paidAt && " La evaluación inicial de tu tienda es gratis la primera vez."}
        {mode === "annual"
          ? ` Anual: pagas cada mes durante ${config.commitmentMonths} meses y se renueva solo. Si sales antes, se cobran ${config.exitMonths} cuotas.`
          : " Mes a mes: se renueva solo cada mes y lo cancelas cuando quieras (sigue activo hasta el fin del mes pagado)."}
      </p>
      <ul className="plan-cards">
        {config.packs.map((p) => (
          <li key={p.id} className="plan-card">
            <b>Pack {p.name}</b>
            <span className="a-h2">{soles(packPrice(p, mode))} <span className="a-cap">al mes</span></span>
            <span className="a-cap">{p.credits.toLocaleString("es-PE")} créditos al mes · {soles(packPrice(p, mode) / p.credits)} por crédito</span>
            {mode === "annual" && <span className="a-cap">Mes a mes costaría {soles(p.monthly)}.</span>}
            {credit(packPrice(p, mode)) > 0 && <span className="a-cap"><b>Primer mes: {soles(packPrice(p, mode) - credit(packPrice(p, mode)))}</b> (descontamos tu diagnóstico).</span>}
            {owner ? (
              state.hasCard ? (
                <button type="button" className="a-btn primary" disabled={busy !== null} onClick={() => run(`buy-${p.id}`, () => aiBuyAction(p.id, mode))}>
                  {busy === `buy-${p.id}` ? "Cobrando…" : `Contratar por ${soles(packPrice(p, mode))}`}
                </button>
              ) : (
                <Link className="a-btn" href="/admin/ajustes">Agrega una tarjeta para contratar</Link>
              )
            ) : null}
          </li>
        ))}
      </ul>
      <p className="a-cap">
        Si se acaban tus créditos, eliges si el asesor se pausa hasta el próximo mes o sigue con exceso: {soles(config.overagePrice)} por cada {config.overageBlock} créditos, con un tope que tú pones. Precios con IGV.
        {!owner && " Solo el Dueño de la tienda puede contratarlo."}
      </p>
    </section>
  );
}

// ─────────── Suscripción activa ───────────

function Subscription({ state, owner, busy, run }: P & { owner: boolean }) {
  const { config, status: s } = state;
  const pack = config.packs.find((p) => p.id === s.pack);
  const left = creditsLeft(s);
  const pct = s.credits ? Math.min(100, Math.round((s.used / s.credits) * 100)) : 0;
  const [packTo, setPackTo] = useState<AiPackId>(s.pack ?? "s");
  const [ovMode, setOvMode] = useState(s.overageMode);
  const [cap, setCap] = useState(String(s.overageCap || config.defaultOverageCap));
  const inCommitment = s.mode === "annual" && Boolean(s.commitmentEnd) && (s.paidUntil ?? "") < (s.commitmentEnd ?? "");
  const fee = exitFee({ price: s.price, exitMonths: config.exitMonths, paidUntil: s.paidUntil, commitmentEnd: s.commitmentEnd });
  return (
    <section className="a-card stack g3" aria-labelledby="ai-sub">
      <div className="a-card-h wrap-row">
        <h2 className="a-h2" id="ai-sub">Tu Asesor IA · Pack {pack?.name ?? ""}</h2>
        <span className={`st ${s.paused ? "pend" : s.cancelAtEnd ? "cancelado" : "listo"}`}>{s.paused ? "En pausa" : s.cancelAtEnd ? "No se renovará" : "Activo"}</span>
      </div>
      <ul className="plan-meters">
        <li className={`plan-meter ${s.used > s.credits ? "over" : pct >= 80 ? "near" : ""}`}>
          <span className="plan-meter-l">Créditos de este mes</span>
          <span className="plan-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
          <span className="a-cap">Usaste {s.used} de {s.credits}{s.overageCredits ? ` (+${s.overageCredits} de exceso permitido)` : ""}. Te quedan {left}. Se renuevan el {fmt(s.paidUntil) || "próximo mes"}.</span>
        </li>
      </ul>
      <p className="a-cap">
        {s.included
          ? "Lo tienes sin costo (piloto de Shopin)."
          : `${AI_MODE_LABEL[s.mode ?? "monthly"]} · ${soles(s.price)} al mes. ${s.cancelAtEnd ? `Sigue activo hasta el ${fmt(s.paidUntil)} y no se vuelve a cobrar.` : `Próximo cobro: ${fmt(s.paidUntil)}.`}${s.mode === "annual" && s.commitmentEnd ? ` Compromiso hasta el ${fmt(s.commitmentEnd)}; luego se renueva solo.` : ""}`}
      </p>
      {owner && !s.included && (
        <details>
          <summary className="a-cap" style={{ cursor: "pointer" }}>Cambiar pack, exceso o cancelar</summary>
          <div className="stack g3" style={{ marginTop: 12 }}>
            <div className="a-field">
              <label htmlFor="ai-pack">Pack</label>
              <div className="row g2 wrap-row">
                <select id="ai-pack" className="a-select" style={{ maxWidth: 320 }} value={packTo} onChange={(e) => setPackTo(e.target.value as AiPackId)}>
                  {config.packs.map((p) => <option key={p.id} value={p.id}>{p.name}: {p.credits} créditos, {soles(packPrice(p, s.mode ?? "monthly"))} al mes</option>)}
                </select>
                <button type="button" className="a-btn" disabled={busy !== null || packTo === s.pack} onClick={() => run("pack", () => aiChangePackAction(packTo))}>Cambiar</button>
              </div>
              <span className="a-cap">Subir cobra hoy la diferencia por los días que faltan. Bajar aplica desde el próximo cobro{s.mode === "annual" ? " (en el anual, al terminar el compromiso)" : ""}.</span>
            </div>
            <fieldset className="a-field" style={{ border: 0, padding: 0 }}>
              <legend className="a-field-legend">Cuando se acaben los créditos</legend>
              <label className="row g2"><input type="radio" name="ai-ov" checked={ovMode === "pause"} onChange={() => setOvMode("pause")} /> Pausar hasta el próximo mes</label>
              <label className="row g2"><input type="radio" name="ai-ov" checked={ovMode === "continue"} onChange={() => setOvMode("continue")} /> Seguir con exceso ({soles(config.overagePrice)} por {config.overageBlock} créditos)</label>
              {ovMode === "continue" && (
                <label className="a-field" style={{ maxWidth: 240 }}>
                  <span>Tope al mes (S/)</span>
                  <input className="a-input" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
                </label>
              )}
              <div><button type="button" className="a-btn" disabled={busy !== null} onClick={() => run("ov", () => aiOverageAction(ovMode, Number(cap.replace(",", "."))))}>Guardar</button></div>
              <span className="a-cap">El exceso se suma a tu próximo cobro.</span>
            </fieldset>
            <div className="stack g2">
              {s.cancelAtEnd ? (
                <div><button type="button" className="a-btn" disabled={busy !== null} onClick={() => run("cancel", () => aiCancelAction(false))}>Seguir renovando</button></div>
              ) : inCommitment ? (
                <>
                  <span className="a-cap">Tu plan anual va hasta el {fmt(s.commitmentEnd)}. Para salir antes se cobran {fee.months} cuotas ({soles(fee.amount)}) y sigues con el asesor hasta el {fmt(s.paidUntil)}.</span>
                  <div><button type="button" className="a-btn ghost" disabled={busy !== null} onClick={() => { if (window.confirm(`¿Salir del plan anual? Se cobran ${soles(fee.amount)} hoy.`)) void run("exit", aiExitAction); }}>Salir del plan anual</button></div>
                </>
              ) : (
                <div><button type="button" className="a-btn ghost" disabled={busy !== null} onClick={() => run("cancel", () => aiCancelAction(true))}>Cancelar la renovación</button></div>
              )}
            </div>
          </div>
        </details>
      )}
    </section>
  );
}

// ─────────── Bienvenida ───────────

function Welcome({ state, busy, run }: P) {
  const { profile, config } = state;
  const ev = profile.evaluation;
  const [answers, setAnswers] = useState<Record<string, string>>(profile.answers);
  const paidDiag = diagnosisPending(profile);
  const free = config.freeOnboarding && !profile.freeUsed;

  if (profile.status === "none" || !ev) {
    return (
      <section className="a-card stack g2" aria-labelledby="ai-w">
        <h2 className="a-h2" id="ai-w">Bienvenida: evaluemos tu tienda</h2>
        <p>El asesor revisa toda tu tienda (productos, textos, SEO, Google y tus zonas de entrega), te da un diagnóstico y te hace unas preguntas para conocerte. Con eso arma el perfil de tu marca y un plan de 30 días.</p>
        <p className="a-cap">{paidDiag ? "Ya pagaste tu diagnóstico: esta evaluación no usa créditos." : free ? "Esta primera evaluación es gratis: no usa tus créditos." : `Usa unos ${config.estimate.evaluate} créditos.`} Tarda uno o dos minutos.</p>
        <div><button type="button" className="a-btn primary" disabled={busy !== null} onClick={() => run("eval", aiEvaluateAction)}>{busy === "eval" ? "Evaluando tu tienda…" : "Empezar la evaluación"}</button></div>
      </section>
    );
  }

  return (
    <>
      {paidDiag && (
        <section className="a-card stack g2" aria-labelledby="ai-w">
          <h2 className="a-h2" id="ai-w">Actualiza tu diagnóstico</h2>
          <p>Ya pagaste la actualización. El asesor vuelve a revisar toda tu tienda con tus datos de hoy y te hace de nuevo las preguntas para poner al día tu perfil y tu plan de 30 días.</p>
          <div><button type="button" className="a-btn primary" disabled={busy !== null} onClick={() => run("eval", aiEvaluateAction)}>{busy === "eval" ? "Evaluando tu tienda…" : "Empezar la evaluación"}</button></div>
        </section>
      )}
      <section className="a-card stack g3" aria-labelledby="ai-diag">
        <div className="a-card-h wrap-row">
          <h2 className="a-h2" id="ai-diag">Diagnóstico de tu tienda</h2>
          <span className="a-h2">{ev.score}/100</span>
        </div>
        <p>{ev.summary}</p>
        <p className="a-cap ai-legend">La prioridad dice cuánta atención le conviene dar a cada punto para mejorar, no que tengas que cambiarlo hoy. Lo marcado como «Normal para tu etapa» es esperable por el tiempo que llevas en Google: obsérvalo y revísalo en la fecha que te sugerimos.</p>
        <ol className="stack g2" style={{ margin: 0, paddingLeft: 20 }}>
          {ev.findings.map((f, i) => (
            <li key={i}>
              <span className="row g2 wrap-row">
                <b>{f.title}</b> <span className={`st ${LEVEL_ST[f.level]}`}>{LEVEL_LABEL[f.level]}</span>
                {f.expected && <span className="st transito">Normal para tu etapa</span>}
              </span>
              <span className="a-cap">{f.detail}</span>
              {f.expected && f.revisit && <span className="a-cap"><b>Revísalo {f.revisit}.</b></span>}
            </li>
          ))}
        </ol>
      </section>

      {profile.status === "questions" && (
        <section className="a-card stack g3" aria-labelledby="ai-q">
          <h2 className="a-h2" id="ai-q">Confirma lo que encontramos</h2>
          <p className="a-cap">Cada pregunta trae una respuesta sugerida. Confírmala o corrígela: así el asesor te da mejores ideas.</p>
          {ev.questions.map((q) => (
            <div key={q.id} className="a-field">
              <label htmlFor={`ai-${q.id}`}>{q.question}</label>
              <textarea id={`ai-${q.id}`} className="a-textarea" rows={2} value={answers[q.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [q.id]: e.target.value })} />
              <span className="a-cap">{q.why}</span>
            </div>
          ))}
          <div><button type="button" className="a-btn primary" disabled={busy !== null} onClick={() => run("answers", () => aiAnswersAction(answers))}>{busy === "answers" ? "Armando tu perfil…" : "Confirmar y armar mi perfil"}</button></div>
        </section>
      )}

      {profile.status === "ready" && profile.profile && <ProfileCard key={JSON.stringify(profile.profile)} profile={profile.profile} busy={busy} run={run} />}

      {profile.status === "ready" && profile.plan.length > 0 && (
        <section className="a-card stack g2" aria-labelledby="ai-plan">
          <h2 className="a-h2" id="ai-plan">Tu plan de 30 días</h2>
          <ol className="stack g2" style={{ margin: 0, paddingLeft: 20 }}>
            {profile.plan.map((t, i) => (
              <li key={i}><b>{t.title}</b><br /><span className="a-cap">{t.why}</span></li>
            ))}
          </ol>
          {state.status.active ? (
            <p className="a-cap">Los textos de productos los prepara el asesor abajo. ¿Quieres otra evaluación? <button type="button" className="a-btn sm ghost" disabled={busy !== null} onClick={() => run("eval", aiEvaluateAction)}>Evaluar de nuevo (unos {state.config.estimate.evaluate} créditos)</button></p>
          ) : (
            <p className="a-cap">Para actualizar tu diagnóstico más adelante, usa «Actualizar diagnóstico» arriba.</p>
          )}
        </section>
      )}
    </>
  );
}

function ProfileCard({ profile, busy, run }: { profile: AiProfileData; busy: string | null; run: RunFn }) {
  const [edit, setEdit] = useState(false);
  const [p, setP] = useState(profile);
  const LIST: [keyof AiProfileData, string][] = [
    ["zones", "Zonas que atiendes"],
    ["differentiators", "Qué te diferencia"],
    ["competitors", "Competidores"],
    ["seasons", "Temporadas fuertes"],
    ["keywords", "Búsquedas que quieres ganar"],
  ];
  return (
    <section className="a-card stack g2" aria-labelledby="ai-prof">
      <div className="a-card-h wrap-row">
        <h2 className="a-h2" id="ai-prof">Perfil de tu marca</h2>
        <button type="button" className="a-btn sm ghost" onClick={() => setEdit(!edit)}>{edit ? "Cerrar" : "Editar"}</button>
      </div>
      {!edit ? (
        <>
          <p>{profile.summary}</p>
          <dl className="stack g1" style={{ margin: 0 }}>
            <div><dt className="a-label">Público</dt><dd style={{ margin: 0 }}>{profile.audience}</dd></div>
            {LIST.map(([k, label]) => ((profile[k] as string[]).length ? <div key={k}><dt className="a-label">{label}</dt><dd style={{ margin: 0 }}>{(profile[k] as string[]).join(" · ")}</dd></div> : null))}
            <div><dt className="a-label">Tono</dt><dd style={{ margin: 0 }}>{profile.tone}</dd></div>
          </dl>
        </>
      ) : (
        <div className="stack g2">
          <label className="a-field"><span>Resumen</span><textarea className="a-textarea" rows={4} value={p.summary} onChange={(e) => setP({ ...p, summary: e.target.value })} /></label>
          <label className="a-field"><span>Público</span><textarea className="a-textarea" rows={2} value={p.audience} onChange={(e) => setP({ ...p, audience: e.target.value })} /></label>
          {LIST.map(([k, label]) => (
            <label key={k} className="a-field"><span>{label} (uno por línea)</span><textarea className="a-textarea" rows={3} value={(p[k] as string[]).join("\n")} onChange={(e) => setP({ ...p, [k]: e.target.value.split("\n") })} /></label>
          ))}
          <label className="a-field"><span>Tono</span><input className="a-input" value={p.tone} onChange={(e) => setP({ ...p, tone: e.target.value })} /></label>
          <div><button type="button" className="a-btn primary" disabled={busy !== null} onClick={() => run("profile", () => aiProfileAction(p))}>Guardar perfil</button></div>
        </div>
      )}
    </section>
  );
}

// ─────────── Herramientas ───────────

function Tools({ state, busy, run }: P) {
  const { catalog } = useAdminCatalog();
  const products = useMemo(() => catalog.products.filter((p) => p.status !== "draft"), [catalog.products]);
  const [pid, setPid] = useState(products[0]?.id ?? "");
  const left = creditsLeft(state.status);
  const { estimate } = state.config;
  return (
    <section className="a-card stack g3" aria-labelledby="ai-tools">
      <h2 className="a-h2" id="ai-tools">Pídele algo al asesor</h2>
      <div className="a-field">
        <label htmlFor="ai-prod">Textos SEO de un producto (título y descripción para Google, descripción larga y preguntas frecuentes)</label>
        <div className="row g2 wrap-row">
          <select id="ai-prod" className="a-select" style={{ maxWidth: 360 }} value={pid} onChange={(e) => setPid(e.target.value)}>
            {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <button type="button" className="a-btn primary" disabled={busy !== null || !pid || left < estimate.product} onClick={() => run("prod", () => aiProductAction(pid))}>{busy === "prod" ? "Escribiendo…" : `Escribir (unos ${estimate.product} créditos)`}</button>
        </div>
      </div>
      <div className="a-field">
        <span className="a-field-legend">Informe de tus últimos 28 días en Google, explicado</span>
        <div><button type="button" className="a-btn" disabled={busy !== null || left < estimate.report} onClick={() => run("rep", aiReportAction)}>{busy === "rep" ? "Preparando…" : `Preparar informe (unos ${estimate.report} créditos)`}</button></div>
      </div>
      {left < estimate.product && <p className="a-banner warn">Se acabaron tus créditos de este mes. Puedes activar «Seguir con exceso» o subir de pack arriba.</p>}
    </section>
  );
}

// ─────────── Borradores e informes ───────────

function Items({ items, busy, run }: { items: AiItem[]; busy: string | null; run: RunFn }) {
  if (!items.length) return null;
  return (
    <section className="a-card stack g3" aria-labelledby="ai-items">
      <h2 className="a-h2" id="ai-items">Lo que preparó tu asesor</h2>
      {items.map((it) => (it.kind === "product" ? <ProductItem key={it.id} item={it} busy={busy} run={run} /> : <ReportItem key={it.id} item={it} busy={busy} run={run} />))}
    </section>
  );
}

function ProductItem({ item, busy, run }: { item: AiItem; busy: string | null; run: RunFn }) {
  const d = item.content as ProductDraft;
  const { bundle } = useAdmin();
  const { catalog, setCatalog } = useAdminCatalog();
  const [seoDoc, saveSeo] = useStoredDoc<Seo>("seo");
  const [withFaq, setWithFaq] = useState(true);
  const options = titleOptionsOf(d);
  const [pick, setPick] = useState(0);
  const [custom, setCustom] = useState("");
  const title = (pick === options.length ? custom : options[pick]?.title ?? "").trim();
  const product = catalog.products.find((p) => p.id === item.target);

  const apply = async () => {
    if (!product) return;
    if (!title) return { ok: false, message: "Elige o escribe el título para Google." };
    const base = seoDoc.draft ?? seoDoc.published ?? bundle.seo;
    await saveSeo({ ...seoDoc, draft: { ...base, products: { ...base.products, [product.id]: { title, description: d.seoDescription } } } });
    const faq = withFaq && d.faqs.length ? `\n\nPreguntas frecuentes\n\n${d.faqs.map((f) => `*${f.q}*\n${f.a}`).join("\n\n")}` : "";
    setCatalog((prev) => ({ ...prev, products: prev.products.map((p) => (p.id === product.id ? { ...p, description: `${d.description}${faq}` } : p)) }));
    return aiItemAction(item.id, "applied").then((r) => (r.ok ? { ok: true, message: `Listo: la descripción de «${product.name}» ya está guardada. El título y la descripción para Google quedaron en el borrador de Admin › SEO: publícalos ahí.` } : r));
  };

  return (
    <article className="stack g2" style={{ borderTop: "1px solid var(--a-border)", paddingTop: 12 }}>
      <div className="row g2 wrap-row">
        <span className={`st ${item.status === "applied" ? "entregado" : "nuevo"}`}>{item.status === "applied" ? "Aplicado" : "Nuevo"}</span>
        <b>Textos SEO · {product?.name ?? item.target}</b>
        <span className="a-cap">{item.credits} créditos</span>
      </div>
      <dl className="stack g1" style={{ margin: 0 }}>
        <div>
          <dt className="a-label">Título para Google: elige uno</dt>
          <dd style={{ margin: 0 }}>
            {item.status === "new" ? (
              <fieldset className="stack g1" style={{ border: 0, padding: 0, margin: 0 }}>
                <legend className="sr-only">Título para Google de {product?.name ?? "este producto"}</legend>
                {options.map((o, i) => (
                  <label key={i} className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
                    <input type="radio" name={`t-${item.id}`} checked={pick === i} onChange={() => setPick(i)} />
                    <span className="stack">
                      <span>{o.title} <span className="a-cap">({o.title.length} caracteres{i === 0 ? " · recomendado" : ""})</span></span>
                      {o.why && <span className="a-cap">{o.why}</span>}
                    </span>
                  </label>
                ))}
                <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
                  <input type="radio" name={`t-${item.id}`} checked={pick === options.length} onChange={() => setPick(options.length)} />
                  <span>Escribir el mío</span>
                </label>
                {pick === options.length && (
                  <input className="a-input" aria-label="Tu título para Google" maxLength={70} value={custom} onChange={(e) => setCustom(e.target.value)} placeholder={options[0]?.title ?? ""} />
                )}
              </fieldset>
            ) : (
              options[0]?.title
            )}
          </dd>
        </div>
        <div><dt className="a-label">Descripción para Google ({d.seoDescription.length} caracteres)</dt><dd style={{ margin: 0 }}>{d.seoDescription}</dd></div>
        <div><dt className="a-label">Descripción del producto</dt><dd style={{ margin: 0, whiteSpace: "pre-line" }}>{d.description}</dd></div>
        {d.faqs.length > 0 && (
          <div><dt className="a-label">Preguntas frecuentes</dt><dd style={{ margin: 0 }}>{d.faqs.map((f, i) => <p key={i} style={{ margin: "4px 0" }}><b>{f.q}</b><br />{f.a}</p>)}</dd></div>
        )}
        {d.keywords.length > 0 && <div><dt className="a-label">Búsquedas que busca ganar</dt><dd style={{ margin: 0 }}>{d.keywords.join(" · ")}</dd></div>}
      </dl>
      {item.status === "new" && (
        <div className="row g2 wrap-row">
          {d.faqs.length > 0 && <label className="row g2 a-cap"><input type="checkbox" checked={withFaq} onChange={(e) => setWithFaq(e.target.checked)} /> Agregar las preguntas a la descripción</label>}
          <button type="button" className="a-btn sm primary" disabled={busy !== null || !product || !title} onClick={() => run(`apply-${item.id}`, async () => (await apply()) ?? { ok: false, message: "No encontramos el producto." })}>Aplicar</button>
          <button type="button" className="a-btn sm ghost" disabled={busy !== null} onClick={() => run(`disc-${item.id}`, () => aiItemAction(item.id, "discarded"))}>Descartar</button>
        </div>
      )}
    </article>
  );
}

function ReportItem({ item, busy, run }: { item: AiItem; busy: string | null; run: RunFn }) {
  const d = item.content as ReportDraft;
  return (
    <article className="stack g2" style={{ borderTop: "1px solid var(--a-border)", paddingTop: 12 }}>
      <div className="row g2 wrap-row">
        <span className="st espera">Informe</span>
        <b>{d.headline}</b>
        <span className="a-cap">{fmt(item.target)} · {item.credits} créditos</span>
      </div>
      <div className="a-grid2">
        {d.up.length > 0 && <div><p className="a-label">Lo que subió</p><ul style={{ margin: 0, paddingLeft: 18 }}>{d.up.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
        {d.down.length > 0 && <div><p className="a-label">Lo que bajó</p><ul style={{ margin: 0, paddingLeft: 18 }}>{d.down.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
      </div>
      <p>{d.why}</p>
      <p className="a-label">Qué hacer este mes</p>
      <ol style={{ margin: 0, paddingLeft: 20 }}>{d.todo.map((t, i) => <li key={i}><b>{t.title}</b>: {t.why}</li>)}</ol>
      <div><button type="button" className="a-btn sm ghost" disabled={busy !== null} onClick={() => run(`disc-${item.id}`, () => aiItemAction(item.id, "discarded"))}>Archivar</button></div>
    </article>
  );
}
