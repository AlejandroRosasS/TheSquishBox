/**
 * Velocidad en celular (PageSpeed Insights, tabla seo_speed). Umbrales de Google para Core Web Vitals:
 * https://web.dev/articles/vitals · Sin dependencias de servidor.
 */
export type SpeedRow = {
  path: string;
  url: string;
  checked_at: string;
  score: number | null;
  lcp_ms: number | null;
  cls: number | null;
  tbt_ms: number | null;
  fcp_ms: number | null;
  field_lcp_ms: number | null;
  field_inp_ms: number | null;
  field_cls: number | null;
  field_category: string | null;
  error: string | null;
};

export type Grade = "good" | "mid" | "bad";

export const gradeScore = (s: number) => (s >= 90 ? "good" : s >= 50 ? "mid" : "bad") as Grade;
export const gradeLcp = (ms: number) => (ms <= 2500 ? "good" : ms <= 4000 ? "mid" : "bad") as Grade;
export const gradeCls = (v: number) => (v <= 0.1 ? "good" : v <= 0.25 ? "mid" : "bad") as Grade;
export const gradeInp = (ms: number) => (ms <= 200 ? "good" : ms <= 500 ? "mid" : "bad") as Grade;
export const gradeTbt = (ms: number) => (ms <= 200 ? "good" : ms <= 600 ? "mid" : "bad") as Grade;

export const GRADE_LABEL: Record<Grade, string> = { good: "Rápida", mid: "Mejorable", bad: "Lenta" };
export const GRADE_ST: Record<Grade, string> = { good: "pagado", mid: "pend", bad: "error" };

export const fmtSec = (ms: number | null) => (ms == null ? "—" : `${(ms / 1000).toLocaleString("es-PE", { maximumFractionDigits: 1 })} s`);
export const fmtMs = (ms: number | null) => (ms == null ? "—" : `${Math.round(ms).toLocaleString("es-PE")} ms`);
export const fmtCls = (v: number | null) => (v == null ? "—" : v.toLocaleString("es-PE", { maximumFractionDigits: 2 }));

export const speedFrom = (raw: unknown): SpeedRow[] =>
  (Array.isArray(raw) ? (raw as SpeedRow[]) : []).slice().sort((a, b) => (a.path === "/" ? -1 : b.path === "/" ? 1 : a.path.localeCompare(b.path)));

/** Qué arreglar primero en una página, en palabras simples. */
export function speedTip(r: SpeedRow): string | null {
  if (r.lcp_ms != null && gradeLcp(r.lcp_ms) !== "good") return "La foto o el texto principal tarda en aparecer: usa fotos más livianas (la tienda ya las optimiza; revisa que la portada no sea un video o una foto enorme).";
  if (r.cls != null && gradeCls(r.cls) !== "good") return "La página «salta» mientras carga: suele ser una foto o un anuncio sin tamaño fijo.";
  if (r.tbt_ms != null && gradeTbt(r.tbt_ms) !== "good") return "El celular se traba al cargar: suele ser por scripts externos (Tag Manager, chats, píxeles). Quita los que no uses.";
  return null;
}
