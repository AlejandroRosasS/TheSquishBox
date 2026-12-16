import { fmtInt, fmtWhen } from "@/lib/seo/report";
import type { LinkRow } from "@/lib/seo/links";
import { Kpi } from "./SeoReport";

/* Autoridad: piezas que comparten Admin › SEO › Enlaces y Shopin (análisis completo). */

const COLS_DOM = "minmax(0, 2fr) 110px 110px 120px";
const COLS_PAGE = "minmax(0, 3fr) 120px";

const pathOf = (u: string | undefined) => {
  try {
    const x = new URL(u ?? "");
    return x.pathname === "/" ? "Inicio" : x.pathname;
  } catch {
    return u ?? "";
  }
};

/** Referencia de Bing: total de enlaces y páginas más enlazadas. */
export function BingLinks({ row, prev }: { row: LinkRow; prev?: LinkRow | null }) {
  if (row.error) return <p className="a-banner warn" style={{ margin: 20 }}>No pudimos leer Bing: {row.error}</p>;
  const delta = prev && prev.backlinks != null && row.backlinks != null ? row.backlinks - prev.backlinks : null;
  return (
    <div>
      <div className="kpis" style={{ padding: "0 20px" }}>
        <Kpi label="Enlaces que Bing conoce" value={fmtInt(row.backlinks ?? 0)} sub={delta != null ? `${delta >= 0 ? "+" : "−"}${fmtInt(Math.abs(delta))} desde la medición anterior` : "Primera medición"} />
        <Kpi label="Webs que te enlazan (al menos)" value={fmtInt(row.referring_domains ?? 0)} sub="Contadas en tus páginas más enlazadas" />
      </div>
      {row.top.length > 0 && (
        <div className="a-table" style={{ marginTop: 12 }}>
          <div className="a-tr head" style={{ gridTemplateColumns: COLS_PAGE }}><span>Página de tu tienda</span><span>Enlaces</span></div>
          {row.top.slice(0, 10).map((t) => (
            <div key={t.url} className="a-tr" style={{ gridTemplateColumns: COLS_PAGE }}><b style={{ overflowWrap: "anywhere" }}>{pathOf(t.url)}</b><span>{fmtInt(t.count ?? 0)}</span></div>
          ))}
        </div>
      )}
      <p className="a-cap" style={{ padding: "12px 20px" }}>
        Referencia de Bing, no es exacta: Bing ve menos enlaces que Google, así que el número real suele ser mayor. Sirve para ver si sube o baja. Medido {fmtWhen(row.checked_at)}.
      </p>
    </div>
  );
}

/** DataForSEO: autoridad, webs que te enlazan y las más importantes. */
export function DataForSeoLinks({ row }: { row: LinkRow }) {
  if (row.error && row.backlinks == null) return <p className="a-banner warn" style={{ margin: 20 }}>La última medición falló: {row.error}</p>;
  return (
    <div>
      <div className="kpis" style={{ padding: "0 20px" }}>
        <Kpi label="Webs que te enlazan" value={fmtInt(row.referring_domains ?? 0)} sub={row.new_domains != null ? `${row.new_domains} ${row.new_domains === 1 ? "nueva" : "nuevas"} · ${row.lost_domains ?? 0} ${row.lost_domains === 1 ? "perdida" : "perdidas"}` : "Primera medición"} />
        <Kpi label="Enlaces en total" value={fmtInt(row.backlinks ?? 0)} sub="Incluye varios desde una misma web" />
        <Kpi label="Autoridad (0 a 1000)" value={fmtInt(row.rank ?? 0)} sub="Sube con enlaces de webs importantes" />
        <Kpi label="Enlaces de dudosa calidad" value={`${row.spam_score ?? 0}%`} sub="Más bajo es mejor" />
      </div>
      {row.top.length > 0 && (
        <div className="a-table" style={{ marginTop: 12 }}>
          <div className="a-tr head" style={{ gridTemplateColumns: COLS_DOM }}><span>Web que te enlaza</span><span>Autoridad</span><span>Enlaces</span><span className="c-d">Desde</span></div>
          {row.top.slice(0, 25).map((t) => (
            <div key={t.domain} className="a-tr" style={{ gridTemplateColumns: COLS_DOM }}>
              <b style={{ overflowWrap: "anywhere" }}>{t.domain}</b>
              <span>{fmtInt(t.rank ?? 0)}</span>
              <span>{fmtInt(t.backlinks ?? 0)}</span>
              <span className="c-d a-cap">{t.first_seen ?? "—"}</span>
            </div>
          ))}
        </div>
      )}
      <p className="a-cap" style={{ padding: "12px 20px" }}>Datos de DataForSEO, medido {fmtWhen(row.checked_at)}. Las webs están ordenadas por autoridad: un enlace desde una web con más autoridad vale más.{row.error ? ` Ojo: ${row.error}` : ""}</p>
    </div>
  );
}

export function LinksSample() {
  return (
    <div className="kpis" style={{ padding: 20 }}>
      <Kpi label="Webs que te enlazan" value="38" sub="4 nuevas · 1 perdida" />
      <Kpi label="Autoridad (0 a 1000)" value="112" />
      <Kpi label="Enlaces en total" value="214" />
    </div>
  );
}
