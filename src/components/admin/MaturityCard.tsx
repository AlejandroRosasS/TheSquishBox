"use client";

import { STAGES, STAGE_IDS, VERDICT_LABEL, type Maturity, type MaturityConfig, type Range, type Verdict } from "@/lib/ai/maturity";

/**
 * Etapa de la tienda en Google, explicada para el dueño: línea de tiempo de etapas, curva real contra la esperada
 * y tres indicadores (crecimiento, clics por impresión y búsquedas con la marca) con su rango esperado.
 */

const fmt = (ymd: string) => {
  const [, m, d] = ymd.split("-");
  return `${d}/${m}`;
};
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const monthYear = (ymd: string) => {
  const [y, m] = ymd.split("-").map(Number);
  return `${MONTHS[m - 1]} de ${y}`;
};
const VERDICT_ST: Record<Verdict, string> = { above: "entregado", within: "listo", below: "pend" };
const n0 = (n: number) => n.toLocaleString("es-PE");

export function MaturityCard({ m, cfg }: { m: Maturity; cfg: MaturityConfig }) {
  const s = STAGES[m.stage];
  const idx = STAGE_IDS.indexOf(m.stage);
  const bounds = [0, ...cfg.cuts];
  // Posición del marcador dentro de su etapa (la última etapa se dibuja como 12 meses más).
  const from = bounds[idx];
  const to = idx < 3 ? bounds[idx + 1] : bounds[3] + 12;
  const frac = Math.max(0.03, Math.min(0.97, (m.ageMonths - from) / (to - from)));
  return (
    <section className="a-card stack g3 mat" aria-labelledby="mat-h">
      <div className="a-card-h wrap-row">
        <h2 className="a-h2" id="mat-h">Tu tienda en Google: etapa «{s.name}»</h2>
        <span className="a-cap">{m.ageWeeks} {m.ageWeeks === 1 ? "semana" : "semanas"} en Google (desde el {m.firstSeen.split("-").reverse().join("/")})</span>
      </div>

      <ol className="mat-line" aria-label="Etapas de una tienda en Google">
        {STAGE_IDS.map((id, i) => (
          <li key={id} className={i < idx ? "done" : i === idx ? "on" : ""} aria-current={i === idx ? "step" : undefined}>
            <span className="mat-bar">{i === idx && <span className="mat-dot" style={{ left: `${frac * 100}%` }} aria-hidden="true" />}</span>
            <b>{STAGES[id].name}</b>
            <span className="a-cap">{i < 3 ? `${bounds[i]} a ${bounds[i + 1]} meses` : `${bounds[3]} meses o más`}</span>
          </li>
        ))}
      </ol>

      <div className="mat-explain">
        <div><b>Qué está pasando</b><p>{s.what}</p></div>
        <div><b>Qué es normal ahora</b><p>{s.normal}</p></div>
        <div><b>En qué enfocarte</b><p>{s.focus}</p></div>
      </div>
      {m.nextStageOn && <p className="a-cap">Pasas a la etapa «{STAGES[STAGE_IDS[idx + 1]].name}» en {monthYear(m.nextStageOn)}. Ahí cambian los rangos esperados.</p>}

      <div className="a-grid2 mat-charts">
        <Chart title="Impresiones por semana" hint="Cuántas veces apareciste en Google" m={m} pick="impressions" />
        <Chart title="Clics por semana" hint="Cuántas personas entraron a tu tienda desde Google" m={m} pick="clicks" />
      </div>
      <p className="a-cap mat-legend">
        <span className="mat-key real" aria-hidden="true" /> Lo real · <span className="mat-key part" aria-hidden="true" /> Semana en curso (Google entrega los datos con 2 o 3 días de atraso) · <span className="mat-key band" aria-hidden="true" /> Lo esperable las próximas 6 semanas para tu etapa
      </p>

      <div className="mat-gauges">
        <Gauge title="Crecimiento semanal" help="Cuánto suben tus impresiones de una semana a otra." real={m.growth.real} expected={m.growth.expected} verdict={m.growth.verdict} unit="%" empty="Aún es muy pronto para medirlo: necesitamos 4 semanas completas." />
        <Gauge
          title="Clics por cada 100 impresiones"
          help={m.ctr.position != null ? `Lo típico en la posición ${m.ctr.position} de Google. Más arriba en la página, más clics.` : "Lo típico según tu posición en Google."}
          real={m.ctr.real}
          expected={m.ctr.expected}
          verdict={m.ctr.verdict}
          unit="%"
          empty="Aún hay pocas impresiones para medirlo."
        />
        <Gauge title="Búsquedas con tu marca" help="Parte de tus impresiones en que te buscaron por tu nombre. Crece con los meses, con Instagram y las recompras." real={m.brand.real} expected={m.brand.expected} verdict={m.brand.verdict} unit="%" empty="Define tus palabras de marca en SEO › Palabras clave para medirlo." />
      </div>
      <p className="a-cap">Los rangos esperados son una referencia general para tiendas nuevas; los iremos ajustando con datos reales de tiendas como la tuya.</p>

      <details>
        <summary className="a-cap">Ver los números por semana</summary>
        <div className="a-table" role="table" aria-label="Impresiones y clics por semana">
          <div className="a-tr head mat-tr" role="row"><span role="columnheader">Semana del</span><span role="columnheader">Impresiones</span><span role="columnheader">Clics</span><span role="columnheader">Posición</span></div>
          {m.weeks.map((w) => (
            <div className="a-tr mat-tr" role="row" key={w.week}>
              <span role="cell">{fmt(w.week)}{w.partial ? " (incompleta)" : ""}</span>
              <span role="cell">{n0(w.impressions)}</span>
              <span role="cell">{n0(w.clicks)}</span>
              <span role="cell">{w.position ?? "—"}</span>
            </div>
          ))}
          {m.projection.map((p) => (
            <div className="a-tr mat-tr proj" role="row" key={p.week}>
              <span role="cell">{fmt(p.week)} (esperado)</span>
              <span role="cell">{n0(p.impressions.low)} a {n0(p.impressions.high)}</span>
              <span role="cell">{n0(p.clicks.low)} a {n0(p.clicks.high)}</span>
              <span role="cell">—</span>
            </div>
          ))}
        </div>
      </details>
    </section>
  );
}

function Chart({ title, hint, m, pick }: { title: string; hint: string; m: Maturity; pick: "impressions" | "clicks" }) {
  const W = 320;
  const H = 150;
  const pad = { l: 6, r: 6, t: 10, b: 22 };
  const weeks = m.weeks;
  const proj = m.projection;
  const n = weeks.length + proj.length;
  const max = Math.max(1, ...weeks.map((w) => w[pick]), ...proj.map((p) => p[pick].high));
  const slot = (W - pad.l - pad.r) / Math.max(1, n);
  const y = (v: number) => pad.t + (H - pad.t - pad.b) * (1 - v / max);
  const x = (i: number) => pad.l + slot * i + slot / 2;
  // La franja nace en la última semana completa (desde donde estás) y se abre hacia adelante.
  const lastIdx = weeks.findLastIndex((w) => !w.partial);
  const last = lastIdx >= 0 ? weeks[lastIdx] : undefined;
  const start = last ? [`${x(lastIdx)},${y(last[pick])}`] : [];
  const band = proj.length
    ? [
        ...start,
        ...proj.map((p, i) => `${x(weeks.length + i)},${y(p[pick].high)}`),
        ...proj.map((p, i) => `${x(weeks.length + i)},${y(p[pick].low)}`).reverse(),
      ].join(" ")
    : "";
  const p8 = proj.at(-1);
  const label = `${title}: ${last ? `última semana completa ${n0(last[pick])}` : "sin semanas completas"}${p8 ? `; en 6 semanas lo esperable es entre ${n0(p8[pick].low)} y ${n0(p8[pick].high)}` : ""}.`;
  const ticks = [0, Math.floor((n - 1) / 2), n - 1].filter((v, i, a) => a.indexOf(v) === i);
  const weekAt = (i: number) => (i < weeks.length ? weeks[i].week : proj[i - weeks.length].week);
  return (
    <figure className="mat-chart">
      <figcaption><b>{title}</b><span className="a-cap">{hint}</span></figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        <line x1={pad.l} x2={W - pad.r} y1={y(0)} y2={y(0)} className="mat-axis" />
        {band && <polygon points={band} className="mat-band" />}
        {weeks.map((w, i) => {
          const v = w[pick];
          const h = Math.max(v > 0 ? 1.5 : 0, y(0) - y(v));
          return <rect key={w.week} x={x(i) - slot * 0.32} width={slot * 0.64} y={y(0) - h} height={h} rx={2} className={w.partial ? "mat-bar-part" : "mat-bar-real"} />;
        })}
        {ticks.map((i) => (
          <text key={i} x={x(i)} y={H - 6} textAnchor="middle" className="mat-tick">{fmt(weekAt(i))}</text>
        ))}
        <text x={pad.l} y={pad.t} className="mat-tick" dominantBaseline="hanging">{n0(max)}</text>
      </svg>
    </figure>
  );
}

function Gauge({ title, help, real, expected, verdict, unit, empty }: { title: string; help: string; real: number | null; expected: Range | null; verdict: Verdict | null; unit: string; empty: string }) {
  if (real == null || !expected || !verdict) {
    return (
      <div className="mat-gauge">
        <b>{title}</b>
        <span className="a-cap">{empty}</span>
      </div>
    );
  }
  const lo = Math.min(0, expected.low, real);
  const hi = Math.max(expected.high, real) * 1.15 || 1;
  const pct = (v: number) => `${((v - lo) / (hi - lo)) * 100}%`;
  return (
    <div className="mat-gauge">
      <span className="row g2 wrap-row"><b>{title}</b> <span className={`st ${VERDICT_ST[verdict]}`}>{VERDICT_LABEL[verdict]}</span></span>
      <div className="mat-track" role="img" aria-label={`${title}: ${real}${unit}. Esperado entre ${expected.low}${unit} y ${expected.high}${unit}.`}>
        <span className="mat-range" style={{ left: pct(expected.low), width: `calc(${pct(expected.high)} - ${pct(expected.low)})` }} />
        <span className="mat-mark" style={{ left: pct(real) }} />
      </div>
      <span className="a-cap">Tú: <b>{real}{unit}</b> · Esperado: {expected.low}{unit} a {expected.high}{unit}</span>
      <span className="a-cap">{help}</span>
    </div>
  );
}
