import type { ReactNode } from "react";
import { fmtCls, fmtMs, fmtSec, GRADE_LABEL, GRADE_ST, gradeCls, gradeInp, gradeLcp, gradeScore, gradeTbt, speedTip, type Grade, type SpeedRow } from "@/lib/seo/speed";
import { fmtWhen } from "@/lib/seo/report";
import { Locked } from "./SeoReport";

/* Velocidad en celular: lo comparten Admin › SEO › Qué mejorar y Shopin (análisis completo). */

const COLS = "minmax(0, 2fr) 110px repeat(3, minmax(0, 1fr))";

function Val({ v, g }: { v: string; g: Grade | null }) {
  return <span style={{ fontWeight: 600, color: g === "bad" ? "var(--a-red)" : g === "mid" ? "var(--a-amber)" : undefined }}>{v}</span>;
}

function Row({ r }: { r: SpeedRow }) {
  const g = r.score != null ? gradeScore(r.score) : null;
  const tip = speedTip(r);
  return (
    <div className="a-tr" style={{ gridTemplateColumns: COLS }}>
      <span className="stack g1" style={{ minWidth: 0 }}>
        <b style={{ overflowWrap: "anywhere" }}>{r.path === "/" ? "Inicio" : r.path}</b>
        {r.error && r.score == null ? <span className="a-cap">No se pudo medir: {r.error}</span> : tip ? <span className="a-cap">{tip}</span> : null}
      </span>
      <span>{g ? <span className={`st ${GRADE_ST[g]}`}>{r.score} · {GRADE_LABEL[g]}</span> : "—"}</span>
      <span className="c-d"><Val v={fmtSec(r.lcp_ms)} g={r.lcp_ms != null ? gradeLcp(r.lcp_ms) : null} /></span>
      <span className="c-d"><Val v={fmtCls(r.cls)} g={r.cls != null ? gradeCls(r.cls) : null} /></span>
      <span className="c-d"><Val v={fmtMs(r.tbt_ms)} g={r.tbt_ms != null ? gradeTbt(r.tbt_ms) : null} /></span>
    </div>
  );
}

/** Tabla de velocidad. `full` = todas las páginas; si no, solo el inicio y el resto con candado. */
export function SpeedTable({ rows, full, upsell }: { rows: SpeedRow[]; full: boolean; upsell?: ReactNode }) {
  if (!rows.length) return <p className="a-cap" style={{ padding: "12px 20px" }}>Todavía no medimos tu tienda. Se mide sola cada lunes en la mañana.</p>;
  const home = rows.find((r) => r.path === "/") ?? rows[0];
  const shown = full ? rows : [home];
  const rest = rows.length - shown.length;
  const real = home.field_lcp_ms != null || home.field_inp_ms != null;
  return (
    <div>
      <div className="a-table">
        <div className="a-tr head" style={{ gridTemplateColumns: COLS }}><span>Página</span><span>Puntaje</span><span className="c-d">Carga principal</span><span className="c-d">Saltos</span><span className="c-d">Bloqueo</span></div>
        {shown.map((r) => <Row key={r.path} r={r} />)}
      </div>
      {!full && rest > 0 && (
        <Locked label={`Velocidad de tus otras ${rest} páginas y qué arreglar: disponible en Pro`} upsell={upsell} min={130}>
          <div className="a-tr" style={{ gridTemplateColumns: COLS }}><b>/p/producto-mas-visto</b><span className="st pend">62 · Mejorable</span><span>3,8 s</span><span>0,02</span><span>410 ms</span></div>
          <div className="a-tr" style={{ gridTemplateColumns: COLS }}><b>/tienda</b><span className="st pagado">91 · Rápida</span><span>2,1 s</span><span>0</span><span>120 ms</span></div>
        </Locked>
      )}
      <div className="stack g1" style={{ padding: "12px 20px" }}>
        {full && real && (
          <p className="a-cap">
            Con visitas reales (Chrome, últimos 28 días), tu inicio: carga principal {fmtSec(home.field_lcp_ms)}
            {home.field_inp_ms != null ? `, respuesta al tocar ${fmtMs(home.field_inp_ms)}` : ""}
            {home.field_cls != null ? `, saltos ${fmtCls(home.field_cls)}` : ""}
            {home.field_lcp_ms != null || home.field_inp_ms != null ? ` (${[home.field_lcp_ms != null ? GRADE_LABEL[gradeLcp(home.field_lcp_ms)].toLowerCase() : null, home.field_inp_ms != null ? GRADE_LABEL[gradeInp(home.field_inp_ms)].toLowerCase() : null].filter(Boolean).join(" y ")}).` : "."}
          </p>
        )}
        <p className="a-cap">
          Medido en un celular de gama media con 4G (PageSpeed Insights de Google){home.checked_at ? `, el ${fmtWhen(home.checked_at)}` : ""}. Google premia las páginas rápidas: lo ideal es 90 o más, carga principal de hasta 2,5 s, saltos de hasta 0,1 y bloqueo de hasta 200 ms.
        </p>
      </div>
    </div>
  );
}
