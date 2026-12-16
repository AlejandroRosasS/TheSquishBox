"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import type { SeoPlanRules } from "@/lib/seo/access";
import {
  PERIODS,
  PRELIM_DAYS,
  ctr,
  delta,
  fmtDay,
  fmtInt,
  fmtPct,
  fmtPos,
  fmtWhen,
  pagePath,
  posDelta,
  topBuckets,
  type KeywordRow,
  type SeoReport as Report,
  type SeriesPoint,
} from "@/lib/seo/report";

/**
 * Inteligencia SEO · informe de Google Search Console de una marca. Lo usan el admin de la marca
 * (Admin › SEO › Resumen) y Shopin (Ficha › Google). Solo muestra: no llama a Google ni a la base.
 */

type PeriodNav = { period: number; onPeriod?: (days: number) => void; linkBase?: string; allowed?: number[] };

/** Plan de la marca: qué se ve y qué va con candado. Sin `can` se ve todo (Shopin). */
export type Gate = { can: SeoPlanRules; upsell: ReactNode };

/** Contenido con candado: se ve borroso detrás de la invitación a subir de plan. */
export function Locked({ children, label, upsell, min = 120 }: { children: ReactNode; label: string; upsell: ReactNode; min?: number }) {
  return (
    <div className="seo-lock" style={{ minHeight: min }}>
      <div className="seo-lock-blur" aria-hidden="true" inert>{children}</div>
      <div className="seo-lock-cta">
        <span className="seo-lock-t"><AILockIcon /> {label}</span>
        {upsell}
      </div>
    </div>
  );
}

function AILockIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ verticalAlign: "-3px" }}>
      <rect x="4" y="11" width="16" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export function Delta({ d }: { d: { text: string; good: boolean | null } | null }) {
  if (!d) return null;
  const color = d.good == null ? "var(--a-text-2)" : d.good ? "#1F6B35" : "#B42318";
  return <span style={{ color, fontWeight: 600 }}>{d.text}</span>;
}

export function PeriodPicker({ period, onPeriod, linkBase, allowed }: PeriodNav) {
  return (
    <div className="a-seg" role="group" aria-label="Período">
      {PERIODS.map((p) =>
        allowed && !allowed.includes(p.days) ? (
          <button key={p.days} type="button" disabled title="Disponible en Pro" aria-label={`${p.label} (disponible en Pro)`}><AILockIcon /> {p.label}</button>
        ) : onPeriod ? (
          <button key={p.days} type="button" className={period === p.days ? "on" : ""} aria-pressed={period === p.days} onClick={() => onPeriod(p.days)}>{p.label}</button>
        ) : (
          <Link key={p.days} href={`${linkBase}?p=${p.days}`} className={period === p.days ? "on" : ""} aria-current={period === p.days ? "page" : undefined} scroll={false}>{p.label}</Link>
        ),
      )}
    </div>
  );
}

/** Estado de la conexión con Search Console, siempre visible arriba. */
export function SyncStatus({ r }: { r: Report }) {
  const g = r.google;
  if (!g || g.status === "pending") {
    return <p className="a-banner info" role="status">Todavía no hay datos de Google. La primera sincronización se hace sola cada mañana (6:00 am); trae hasta 16 meses de historia.</p>;
  }
  if (g.status === "no_access") {
    return <p className="a-banner warn" role="status">Google no nos deja leer tus datos todavía: {g.last_error} Pide a Shopin que lo conecte.</p>;
  }
  const backfill = !!g.data_from && g.data_from > addDays(g.data_until ?? r.to, -480);
  return (
    <div className="stack g1">
      {g.status === "error" && <p className="a-banner err" role="status">La última sincronización falló ({fmtWhen(g.last_sync_at)}): {g.last_error}. Se reintenta sola mañana; lo ya guardado sigue aquí.</p>}
      <p className="a-cap">
        Datos de Google Search Console{g.site_url ? ` (${g.site_url.replace(/^sc-domain:/, "")})` : ""} hasta el {fmtDay(g.data_until, true)} · actualizado {fmtWhen(g.last_sync_at)}.
        {" "}Los últimos {PRELIM_DAYS} días son preliminares: Google los corrige.
        {backfill ? ` Seguimos cargando la historia (va desde el ${fmtDay(g.data_from, true)}).` : ""}
      </p>
    </div>
  );
}

function addDays(ymd: string, days: number) {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Gráfico de una cantidad por día. Los días sin fila de Google cuentan 0 (no hubo impresiones). */
/** Cambios de la tienda para marcar sobre el gráfico (fase 3, Deluxe). */
export type ChartMark = { day: string; label: string };

function DailyChart({ label, points, from, to, pick, color, prelimFrom, marks }: { label: string; points: SeriesPoint[]; from: string; to: string; pick: (p: SeriesPoint) => number; color: string; prelimFrom: string; marks?: ChartMark[] }) {
  const byDay = new Map(points.map((p) => [p.day, pick(p)]));
  const days: string[] = [];
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  const vals = days.map((d) => byDay.get(d) ?? 0);
  const max = Math.max(1, ...vals);
  const W = 640;
  const H = 140;
  const L = 36;
  const B = 22;
  const T = 8;
  const x = (i: number) => L + (days.length > 1 ? (i / (days.length - 1)) * (W - L - 8) : (W - L) / 2);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const solid = days.map((d, i) => ({ d, i })).filter(({ d }) => d < prelimFrom);
  const pre = days.map((d, i) => ({ d, i })).filter(({ d }) => d >= addDays(prelimFrom, -1));
  const path = (pts: { i: number }[]) => pts.map((p, k) => `${k ? "L" : "M"}${x(p.i).toFixed(1)},${y(vals[p.i]).toFixed(1)}`).join(" ");
  const ticks = [0, Math.round(max / 2), max];
  const total = vals.reduce((a, b) => a + b, 0);
  return (
    <figure className="stack g1" style={{ margin: 0 }}>
      <figcaption className="row between g2"><span className="a-label">{label} por día</span><span className="a-cap">Total {fmtInt(total)}</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`${label} por día del ${fmtDay(from)} al ${fmtDay(to)}: total ${fmtInt(total)}, máximo ${fmtInt(max)} en un día.`} style={{ display: "block" }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={L} x2={W - 8} y1={y(t)} y2={y(t)} stroke="var(--a-border)" strokeWidth={1} />
            <text x={L - 6} y={y(t) + 4} textAnchor="end" fontSize={11} fill="var(--a-text-2)">{fmtInt(t)}</text>
          </g>
        ))}
        {groupMarks(marks, days).map((m) => (
          <g key={m.day}>
            <title>{`${fmtDay(m.day)}: ${m.labels.join(" · ")}`}</title>
            <line x1={x(m.i)} x2={x(m.i)} y1={T} y2={H - B} stroke="#8A5CF6" strokeWidth={1.5} strokeDasharray="3 3" />
            <path d={`M${x(m.i) - 5},${T - 2} L${x(m.i) + 5},${T - 2} L${x(m.i)},${T + 6} Z`} fill="#8A5CF6" />
          </g>
        ))}
        {solid.length > 1 && <path d={path(solid)} fill="none" stroke={color} strokeWidth={2} />}
        {pre.length > 1 && <path d={path(pre)} fill="none" stroke={color} strokeWidth={2} strokeDasharray="4 4" opacity={0.7} />}
        <text x={L} y={H - 4} fontSize={11} fill="var(--a-text-2)">{fmtDay(from)}</text>
        <text x={W - 8} y={H - 4} fontSize={11} fill="var(--a-text-2)" textAnchor="end">{fmtDay(to)}</text>
      </svg>
    </figure>
  );
}

/** Un marcador por día (varios cambios el mismo día van juntos). */
function groupMarks(marks: ChartMark[] | undefined, days: string[]) {
  if (!marks?.length) return [];
  const by = new Map<string, string[]>();
  for (const m of marks) if (days.includes(m.day)) by.set(m.day, [...(by.get(m.day) ?? []), m.label]);
  return [...by.entries()].map(([day, labels]) => ({ day, i: days.indexOf(day), labels: labels.length > 4 ? [...labels.slice(0, 4), `y ${labels.length - 4} más`] : labels }));
}

export function Kpi({ label, value, sub, d }: { label: string; value: string; sub?: ReactNode; d?: { text: string; good: boolean | null } | null }) {
  return (
    <div className="kpi">
      <span className="l">{label}</span>
      <span className="v">{value}</span>
      <span className="a-cap">{d ? <><Delta d={d} /> vs. período anterior</> : sub ?? " "}{d && sub ? <> · {sub}</> : null}</span>
    </div>
  );
}

/** Resumen: números, gráfico, marca vs genéricas, páginas y consultas. */
export function SeoSummary({ r, nav, keywordsHref, gate, marks, changesHref }: { r: Report; nav: PeriodNav; keywordsHref?: string; gate?: Gate; marks?: ChartMark[]; changesHref?: string }) {
  const can = gate?.can;
  const lockedRows = (n: number, lim: number | null | undefined) => (lim == null ? n : Math.min(n, lim));
  const pageShown = lockedRows(Math.min(15, r.pages.length), can?.pages);
  const queryShown = lockedRows(Math.min(50, r.queries.length), can?.queries);
  const chartOk = !can || can.chart;
  const t = r.totals;
  const c = ctr(t.clicks, t.impressions);
  const pc = ctr(t.prev_clicks, t.prev_impressions);
  const k = topBuckets(r.keywords);
  const hasData = t.impressions > 0 || r.series.length > 0;
  const prelimFrom = addDays(r.to, -(PRELIM_DAYS - 1));
  const shortHistory = r.history_from && r.history_from > r.from;
  const newQ = r.queries.filter((q) => q.first_day && q.first_day >= r.from);
  const b = r.brand;
  return (
    <div className="stack g4">
      <div className="row between g2 wrap-row">
        <SyncStatus r={r} />
        <PeriodPicker {...nav} allowed={can?.periods} />
      </div>
      <p className="a-cap">Del {fmtDay(r.from, true)} al {fmtDay(r.to, true)}, comparado con el {fmtDay(r.prev_from)} al {fmtDay(r.prev_to, true)}.{shortHistory ? ` Solo hay datos desde el ${fmtDay(r.history_from, true)}: la comparación todavía no es pareja.` : ""}</p>

      {!hasData ? (
        <section className="a-card"><p>Google todavía no registra búsquedas que muestren tu tienda en este período. Con una tienda nueva es normal: suele tomar semanas. No significa posición cero.</p></section>
      ) : (
        <>
          <div className="kpis">
            <Kpi label="Veces que Google te mostró" value={fmtInt(t.impressions)} d={delta(t.impressions, t.prev_impressions)} />
            <Kpi label="Visitas desde Google (clics)" value={fmtInt(t.clicks)} d={delta(t.clicks, t.prev_clicks)} />
            {chartOk ? (
              <>
                <Kpi label="CTR (clics / veces mostrada)" value={fmtPct(c)} sub={pc != null ? `antes ${fmtPct(pc)}` : undefined} />
                <Kpi label="Posición media" value={fmtPos(t.position)} d={posDelta(t.position, t.prev_position)} sub="más bajo es mejor" />
              </>
            ) : (
              <>
                <Kpi label="CTR (clics / veces mostrada)" value="🔒" sub="Disponible en Pro" />
                <Kpi label="Posición media" value="🔒" sub="Disponible en Pro" />
              </>
            )}
            <Kpi label="Búsquedas distintas" value={fmtInt(r.query_count)} sub={newQ.length ? `${newQ.length} ${newQ.length === 1 ? "nueva" : "nuevas"} en el período` : undefined} />
            <Kpi label="Tus palabras clave con datos" value={`${k.withImpr} de ${k.active}`} sub={k.active ? `Top 3: ${k.top3} · Top 10: ${k.top10} · Top 20: ${k.top20}` : keywordsHref ? <Link href={keywordsHref}>Agrega tus palabras clave</Link> : "Sin palabras clave"} />
          </div>

          {chartOk ? (
            <section className="a-card stack g4" aria-label="Evolución diaria">
              <DailyChart label="Veces mostrada" points={r.series} from={r.from} to={r.to} pick={(p) => p.impressions} color="#3E6DB5" prelimFrom={prelimFrom} marks={marks} />
              <DailyChart label="Clics" points={r.series} from={r.from} to={r.to} pick={(p) => p.clicks} color="#1F6B35" prelimFrom={prelimFrom} marks={marks} />
              <p className="a-cap">La línea punteada son días preliminares.{marks?.length ? <> Las marcas moradas son cambios en tu tienda (pasa el mouse para verlos){changesHref ? <>; el detalle está en <Link href={changesHref}>Cambios</Link></> : null}.</> : null}</p>
            </section>
          ) : (
            <section className="a-card" aria-label="Evolución diaria">
              <Locked label="Gráfico día por día, CTR y posición: disponible en Pro" upsell={gate!.upsell} min={200}>
                <DailyChart label="Veces mostrada" points={r.series} from={r.from} to={r.to} pick={(p) => p.impressions} color="#3E6DB5" prelimFrom={prelimFrom} />
              </Locked>
            </section>
          )}

          <section className="a-card stack g2" aria-labelledby="seo-brand">
            <h2 className="a-h2" id="seo-brand">¿Te encuentran personas que aún no te conocen?</h2>
            {b.has_brand_group ? (
              <p>
                {fmtInt(b.generic_impressions)} veces te mostraron por búsquedas genéricas ({fmtInt(b.generic_clicks)} clics) y {fmtInt(b.impressions)} por búsquedas de tu marca ({fmtInt(b.clicks)} clics).
                {b.generic_impressions + b.impressions > 0 && ` Las genéricas son el ${Math.round((b.generic_impressions / (b.generic_impressions + b.impressions)) * 100)}%.`}
              </p>
            ) : (
              <p className="a-cap">Crea un grupo de palabras clave marcado como «Marca» (tu nombre y cómo lo escriben) para separar a quien ya te busca de quien te descubre.{keywordsHref && <> <Link href={keywordsHref}>Ir a Palabras clave</Link>.</>}</p>
            )}
          </section>

          <section className="a-card flush" aria-labelledby="seo-pages">
            <div className="a-card-h"><h2 className="a-h2" id="seo-pages">Páginas con más visibilidad</h2></div>
            <div className="a-table">
              <div className="a-tr head" style={{ gridTemplateColumns: COLS_PAGE }}><span>Página</span><span>Veces mostrada</span><span>Clics</span><span>CTR</span><span>Posición</span></div>
              {r.pages.slice(0, pageShown).map((p) => (
                <div key={p.page} className="a-tr" style={{ gridTemplateColumns: COLS_PAGE }}>
                  <span className="stack" style={{ gap: 2, minWidth: 0 }}><a href={p.page} target="_blank" rel="noreferrer" style={{ overflowWrap: "anywhere" }}>{pagePath(p.page)}</a><span className="a-cap"><Delta d={delta(p.impressions, p.prev_impressions)} /></span><span className="c-m a-cap">{fmtInt(p.impressions)} veces · {fmtInt(p.clicks)} clics · CTR {fmtPct(ctr(p.clicks, p.impressions))} · posición {fmtPos(p.position)}</span></span>
                  <span className="c-d">{fmtInt(p.impressions)}</span><span className="c-d">{fmtInt(p.clicks)}</span><span className="c-d">{fmtPct(ctr(p.clicks, p.impressions))}</span><span className="c-d">{fmtPos(p.position)}</span>
                </div>
              ))}
            </div>
            {gate && r.pages.length > pageShown && (
              <Locked label={`${r.pages.length - pageShown} páginas más: disponible en Pro`} upsell={gate.upsell}>
                <FakeRows n={Math.min(5, r.pages.length - pageShown)} />
              </Locked>
            )}
          </section>

          <section className="a-card flush" aria-labelledby="seo-queries">
            <div className="a-card-h"><h2 className="a-h2" id="seo-queries">Qué buscaron para encontrarte</h2></div>
            <div className="a-table">
              <div className="a-tr head" style={{ gridTemplateColumns: COLS_Q }}><span>Búsqueda</span><span>Veces mostrada</span><span>Clics</span><span>CTR</span><span>Posición</span></div>
              {r.queries.slice(0, queryShown).map((q) => (
                <div key={q.query} className="a-tr" style={{ gridTemplateColumns: COLS_Q }}>
                  <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                    <b style={{ overflowWrap: "anywhere" }}>{q.query}</b>
                    <span className="row g2 wrap-row">
                      {q.first_day && q.first_day >= r.from ? <span className="st nuevo">Nueva</span> : <span className="a-cap"><Delta d={delta(q.impressions, q.prev_impressions)} /></span>}
                      {!q.targeted && <span className="st pend">No está en tus palabras</span>}
                    </span>
                    <span className="c-m a-cap">{fmtInt(q.impressions)} veces · {fmtInt(q.clicks)} clics · CTR {fmtPct(ctr(q.clicks, q.impressions))} · posición {fmtPos(q.position)}</span>
                  </span>
                  <span className="c-d">{fmtInt(q.impressions)}</span><span className="c-d">{fmtInt(q.clicks)}</span><span className="c-d">{fmtPct(ctr(q.clicks, q.impressions))}</span><span className="c-d">{fmtPos(q.position)}</span>
                </div>
              ))}
            </div>
            {gate && Math.min(50, r.queries.length) > queryShown && (
              <Locked label={`${r.query_count - queryShown} búsquedas más: disponible en Pro`} upsell={gate.upsell}>
                <FakeRows n={Math.min(6, r.queries.length - queryShown)} />
              </Locked>
            )}
            <p className="a-cap" style={{ padding: "12px 20px" }}>Google oculta las búsquedas muy poco frecuentes por privacidad: por eso esta lista suma menos que el total. La posición media es un promedio del período, no el puesto exacto de hoy.</p>
          </section>
        </>
      )}
    </div>
  );
}

/** Filas de relleno detrás de un candado (no muestran datos reales). */
function FakeRows({ n }: { n: number }) {
  return (
    <div className="a-table">
      {Array.from({ length: n }, (_, i) => (
        <div key={i} className="a-tr" style={{ gridTemplateColumns: COLS_Q }}>
          <b>{["cajas de regalo personalizadas", "regalos para cumpleaños", "delivery de regalos", "sorpresas para niños", "regalo original lima", "box de regalo"][i % 6]}</b>
          <span className="c-d">{120 - i * 13}</span><span className="c-d">{9 - i}</span><span className="c-d">4,1%</span><span className="c-d">8,{i}</span>
        </div>
      ))}
    </div>
  );
}

const COLS_PAGE = "minmax(0, 2fr) 110px 70px 70px 80px";
const COLS_Q = "minmax(0, 2fr) 110px 70px 70px 80px";
const COLS_K = "minmax(0, 2fr) 90px 110px 70px 70px minmax(0, 1fr)";

/** Seguimiento de cada palabra clave objetivo. `actions` = botones por fila (editar, quitar) en el admin. */
export function KeywordTable({ r, actions, gate }: { r: Report; actions?: (k: KeywordRow) => ReactNode; gate?: Gate }) {
  const lim = gate?.can.keywords;
  // Con candado: las primeras palabras activas (en el orden de la lista) muestran sus números; el resto, borroso.
  const open = new Set(lim == null ? r.keywords.map((k) => k.id) : r.keywords.filter((k) => k.active).slice(0, lim).map((k) => k.id));
  if (!r.keywords.length) return <p className="a-cap" style={{ padding: "12px 20px" }}>Todavía no hay palabras clave objetivo.</p>;
  const groups = [...new Map(r.keywords.map((k) => [k.group_id ?? "", k.group ?? "Sin grupo"])).entries()];
  return (
    <div className="stack g4">
      {groups.map(([gid, gname]) => {
        const g = r.groups.find((x) => x.id === gid);
        return (
          <div key={gid} className="stack g1">
            <div className="row between g2 wrap-row" style={{ padding: "0 20px" }}>
              <span className="a-label">{gname}{g?.is_brand && !/^marca$/i.test(gname) ? " · Marca" : ""}</span>
              {g && <span className="a-cap">Grupo: {fmtInt(g.impressions)} veces mostrada · {fmtInt(g.clicks)} clics · posición {fmtPos(g.position)} <Delta d={delta(g.impressions, g.prev_impressions)} /></span>}
            </div>
            <div className="a-table">
              <div className="a-tr head" style={{ gridTemplateColumns: COLS_K }}><span>Palabra clave</span><span>Posición</span><span>Veces mostrada</span><span>Clics</span><span>CTR</span><span>Página que muestra Google</span></div>
              {r.keywords.filter((k) => (k.group_id ?? "") === gid).map((k) => {
                const wrong = k.target_url && k.page && pagePath(k.target_url) !== pagePath(k.page);
                if (!open.has(k.id)) {
                  return (
                    <div key={k.id} className="a-tr" style={{ gridTemplateColumns: COLS_K, opacity: k.active ? 1 : 0.55 }}>
                      <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                        <b style={{ overflowWrap: "anywhere" }}>{k.phrase}</b>
                        <span className="a-cap">{k.active ? `🔒 Tu plan muestra los números de ${lim} palabras clave` : "Pausada"}</span>
                        {actions && <span className="row g2 wrap-row">{actions(k)}</span>}
                      </span>
                      <span className="c-d">🔒</span><span className="c-d">🔒</span><span className="c-d">🔒</span><span className="c-d">🔒</span><span className="c-d">🔒</span>
                    </div>
                  );
                }
                return (
                  <div key={k.id} className="a-tr" style={{ gridTemplateColumns: COLS_K, opacity: k.active ? 1 : 0.55 }}>
                    <span className="stack" style={{ gap: 2, minWidth: 0 }}>
                      <b style={{ overflowWrap: "anywhere" }}>{k.phrase}</b>
                      <span className="a-cap">{k.priority === 1 ? "Prioridad alta · " : k.priority === 3 ? "Prioridad baja · " : ""}{k.match === "exact" ? "Exacta" : "Contiene"}{!k.active ? " · Pausada" : ""}</span>
                      <span className="a-cap">{k.first_day ? `Visto desde el ${fmtDay(k.first_day, true)} · último ${fmtDay(k.last_day)}` : "Google todavía no la registra"}</span>
                      <span className="c-m a-cap">Posición {fmtPos(k.position)} <Delta d={posDelta(k.position, k.prev_position)} /> · {fmtInt(k.impressions)} veces · {fmtInt(k.clicks)} clics · sale {k.page ? pagePath(k.page) : "—"}{wrong ? ` (querías ${pagePath(k.target_url)})` : ""}</span>
                      {actions && <span className="row g2 wrap-row">{actions(k)}</span>}
                    </span>
                    <span className="stack c-d" style={{ gap: 2 }}><b>{fmtPos(k.position)}</b><span className="a-cap"><Delta d={posDelta(k.position, k.prev_position)} />{k.prev_position != null ? ` antes ${fmtPos(k.prev_position)}` : ""}</span></span>
                    <span className="stack c-d" style={{ gap: 2 }}><span>{fmtInt(k.impressions)}</span><span className="a-cap"><Delta d={delta(k.impressions, k.prev_impressions)} /></span></span>
                    <span className="c-d">{fmtInt(k.clicks)}</span>
                    <span className="c-d">{fmtPct(ctr(k.clicks, k.impressions))}</span>
                    <span className="stack c-d" style={{ gap: 2, minWidth: 0 }}>
                      <span style={{ overflowWrap: "anywhere" }}>{k.page ? pagePath(k.page) : "—"}</span>
                      {k.target_url && <span className="a-cap" style={{ overflowWrap: "anywhere", color: wrong ? "#B42318" : undefined }}>{wrong ? "Querías: " : "Objetivo: "}{pagePath(k.target_url)}</span>}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {gate && lim != null && r.keywords.filter((k) => k.active).length > lim && <div style={{ padding: "0 20px" }}><p className="a-banner info row between g2 wrap-row"><span>Con tu plan ves los números de {lim} palabras clave. Pro las muestra todas, con grupos y marca vs. genéricas.</span>{gate.upsell}</p></div>}
      <p className="a-cap" style={{ padding: "0 20px 12px" }}>Posición: promedio del período según Google (▲ mejoró, ▼ empeoró). Sin datos no es posición cero: significa que Google aún no te mostró por esa búsqueda.</p>
    </div>
  );
}
