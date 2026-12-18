/**
 * Madurez de la tienda en Google: en qué etapa está y qué es esperable a su edad.
 * Sin dependencias de servidor (lo usan el servidor, el admin de la marca y Shopin).
 *
 * · La edad se cuenta desde la primera impresión en Google (seo_daily), no desde el alta de la marca.
 * · Etapas: Arrancando, Asentándose, Creciendo, Madura. Los cortes en meses y el crecimiento semanal
 *   esperado de cada etapa se editan en Shopin › Asesor IA (platform_settings 'ai_agent'.maturity).
 * · Son referencias generales (no hay un estándar confiable para tiendas chicas en Perú): se calibran
 *   con los datos de nuestras propias marcas.
 */

export type StageId = "start" | "settle" | "grow" | "mature";
export type Range = { low: number; high: number };
export type MaturityConfig = {
  /** Meses en que termina cada etapa (Arrancando, Asentándose, Creciendo); después es Madura. */
  cuts: [number, number, number];
  /** Crecimiento semanal esperado de las impresiones, en %, por etapa. */
  growth: Record<StageId, Range>;
  /** Parte de las impresiones que viene de búsquedas con el nombre de la marca, en %, por etapa. */
  brand: Record<StageId, Range>;
};

export const STAGE_IDS: StageId[] = ["start", "settle", "grow", "mature"];

export const DEFAULT_MATURITY: MaturityConfig = {
  cuts: [3, 6, 12],
  growth: { start: { low: 5, high: 20 }, settle: { low: 2, high: 10 }, grow: { low: 0, high: 5 }, mature: { low: -3, high: 3 } },
  brand: { start: { low: 0, high: 5 }, settle: { low: 1, high: 10 }, grow: { low: 3, high: 20 }, mature: { low: 5, high: 30 } },
};

/** Textos pedagógicos de cada etapa (iguales para todas las marcas). */
export const STAGES: Record<StageId, { name: string; what: string; normal: string; focus: string }> = {
  start: {
    name: "Arrancando",
    what: "Google te está conociendo: prueba tus páginas en distintas búsquedas y posiciones para ver dónde encajas.",
    normal: "Que las impresiones suban y bajen de una semana a otra, que tengas pocos clics y que casi nadie busque tu marca por su nombre.",
    focus: "Lo que sí depende de ti: textos claros con las palabras que usa tu cliente, buenas fotos y productos al día (nada vencido ni agotado sin aviso).",
  },
  settle: {
    name: "Asentándose",
    what: "Google ya entiende de qué trata tu tienda y empieza a darte un lugar más estable.",
    normal: "Que las posiciones se acomoden y el crecimiento se haga más lento. Las búsquedas por tu marca empiezan a aparecer.",
    focus: "Mejora los títulos que tienen muchas impresiones y pocos clics, y pide reseñas a tus clientes.",
  },
  grow: {
    name: "Creciendo",
    what: "Ya tienes búsquedas fijas que te traen visitas todas las semanas.",
    normal: "Un crecimiento más lento pero constante, con subidas en tus temporadas fuertes.",
    focus: "Crecer ahora depende de contenido nuevo, menciones en otras webs y que más gente busque tu marca.",
  },
  mature: {
    name: "Madura",
    what: "Tu tráfico es estable y se mueve sobre todo con las temporadas.",
    normal: "Semanas parecidas entre sí. Compara contra el mismo mes del año pasado, no contra la semana anterior.",
    focus: "Defender lo que ya ganaste: mantener textos al día, sumar productos y cuidar la velocidad de la tienda.",
  },
};

/** CTR típico (%) según la posición media en Google. Referencia general de estudios públicos, redondeada. */
const CTR_BY_POS = [0, 27, 15, 10, 7, 5, 4, 3, 2.5, 2, 1.7];
export function expectedCtr(position: number): Range {
  const p = Math.max(1, position);
  let mid: number;
  if (p >= 20) mid = 0.5;
  else if (p >= 10) mid = 1.7 - ((p - 10) / 10) * 1.2;
  else {
    const i = Math.floor(p);
    const f = p - i;
    mid = CTR_BY_POS[i] + (CTR_BY_POS[Math.min(10, i + 1)] - CTR_BY_POS[i]) * f;
  }
  return { low: round1(mid * 0.6), high: round1(mid * 1.4) };
}

export type DayRow = { day: string; clicks: number; impressions: number; position: number | null };
export type WeekPoint = { week: string; impressions: number; clicks: number; position: number | null; partial: boolean };
export type Verdict = "below" | "within" | "above";
export type Maturity = {
  /** Primer día con impresiones en Google (AAAA-MM-DD). */
  firstSeen: string;
  ageWeeks: number;
  ageMonths: number;
  stage: StageId;
  /** Día en que empieza la siguiente etapa (null si ya es Madura). */
  nextStageOn: string | null;
  weeks: WeekPoint[];
  /** Lo esperable las 6 semanas siguientes a la última mostrada, calculado desde la última semana completa. */
  projection: { week: string; impressions: Range; clicks: Range }[];
  /** Crecimiento semanal real de las impresiones (%), comparando las 2 últimas semanas completas con las 2 anteriores. */
  growth: { real: number | null; expected: Range; verdict: Verdict | null };
  /** CTR de las últimas 4 semanas completas contra lo típico en su posición. */
  ctr: { real: number | null; position: number | null; expected: Range | null; verdict: Verdict | null };
  /** Búsquedas con el nombre de la marca (% de impresiones, últimos 28 días). */
  brand: { real: number | null; expected: Range; verdict: Verdict | null };
};

const round1 = (n: number) => Math.round(n * 10) / 10;
const DAY = 86_400_000;
const ms = (ymd: string) => Date.parse(`${ymd}T12:00:00Z`);
const ymdOf = (t: number) => new Date(t).toISOString().slice(0, 10);
const addDays = (ymd: string, n: number) => ymdOf(ms(ymd) + n * DAY);
/** Lunes de la semana del día. */
export const weekOf = (ymd: string) => {
  const d = new Date(ms(ymd)).getUTCDay();
  return addDays(ymd, -((d + 6) % 7));
};
const addMonths = (ymd: string, n: number) => {
  const [y, m, d] = ymd.split("-").map(Number);
  const t = new Date(Date.UTC(y, m - 1 + n, Math.min(d, 28), 12));
  return ymdOf(t.getTime());
};
const verdict = (v: number, r: Range): Verdict => (v < r.low ? "below" : v > r.high ? "above" : "within");

export function stageFor(ageMonths: number, cfg: MaturityConfig): StageId {
  const [a, b, c] = cfg.cuts;
  return ageMonths < a ? "start" : ageMonths < b ? "settle" : ageMonths < c ? "grow" : "mature";
}

export function maturityConfigFrom(raw: unknown): MaturityConfig {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const n = (v: unknown, d: number, min: number, max: number) => {
    const x = Number(v);
    return Number.isFinite(x) && x >= min && x <= max ? x : d;
  };
  const cutsRaw = Array.isArray(r.cuts) ? r.cuts : [];
  const cuts = DEFAULT_MATURITY.cuts.map((d, i) => Math.round(n(cutsRaw[i], d, 1, 60))) as [number, number, number];
  const okCuts = cuts[0] < cuts[1] && cuts[1] < cuts[2];
  const ranges = (key: "growth" | "brand", min: number, max: number) => {
    const g = (r[key] && typeof r[key] === "object" ? r[key] : {}) as Record<string, Record<string, unknown>>;
    return Object.fromEntries(
      STAGE_IDS.map((id) => {
        const d = DEFAULT_MATURITY[key][id];
        const low = n(g[id]?.low, d.low, min, max);
        const high = n(g[id]?.high, d.high, min, max);
        return [id, low <= high ? { low, high } : d];
      }),
    ) as Record<StageId, Range>;
  };
  return { cuts: okCuts ? cuts : DEFAULT_MATURITY.cuts, growth: ranges("growth", -50, 200), brand: ranges("brand", 0, 100) };
}

/**
 * Calcula la madurez con los totales diarios de Search Console.
 * `lastDay` = último día con datos (Search Console llega con 2 o 3 días de atraso): la semana que lo contiene
 * queda como parcial y no se usa para comparar. `brandShare` = % de impresiones con la marca (del informe de 28 días).
 */
export function maturityFrom(rows: DayRow[], cfg: MaturityConfig, today: string, brandShare: number | null): Maturity | null {
  const withImp = rows.filter((r) => r.impressions > 0).map((r) => r.day).sort();
  if (!withImp.length) return null;
  const firstSeen = withImp[0];
  const lastDay = rows.map((r) => r.day).sort().at(-1)!;
  const ageDays = Math.max(0, Math.round((ms(today) - ms(firstSeen)) / DAY));
  const ageMonths = round1(ageDays / 30.44);
  const stage = stageFor(ageMonths, cfg);
  const idx = STAGE_IDS.indexOf(stage);
  const nextStageOn = idx < 3 ? addMonths(firstSeen, cfg.cuts[idx]) : null;

  // Semanas (lunes a domingo) desde la primera impresión, sin huecos.
  const byWeek = new Map<string, { i: number; c: number; pw: number }>();
  for (const r of rows) {
    if (r.day < firstSeen) continue;
    const w = weekOf(r.day);
    const cur = byWeek.get(w) ?? { i: 0, c: 0, pw: 0 };
    cur.i += r.impressions;
    cur.c += r.clicks;
    if (r.position != null && r.impressions > 0) cur.pw += r.position * r.impressions;
    byWeek.set(w, cur);
  }
  const weeks: WeekPoint[] = [];
  for (let w = weekOf(firstSeen); w <= weekOf(lastDay); w = addDays(w, 7)) {
    const v = byWeek.get(w) ?? { i: 0, c: 0, pw: 0 };
    weeks.push({ week: w, impressions: v.i, clicks: v.c, position: v.i ? round1(v.pw / v.i) : null, partial: addDays(w, 6) > lastDay || (w === weekOf(firstSeen) && firstSeen > w) });
  }
  const full = weeks.filter((w) => !w.partial);

  // Crecimiento: promedio de las 2 últimas semanas completas contra las 2 anteriores.
  let realGrowth: number | null = null;
  if (full.length >= 4) {
    const a = full.slice(-2).reduce((s, w) => s + w.impressions, 0);
    const b = full.slice(-4, -2).reduce((s, w) => s + w.impressions, 0);
    if (b > 0) realGrowth = round1((Math.pow(a / b, 1 / 2) - 1) * 100);
  }
  const expGrowth = cfg.growth[stage];

  // CTR de las últimas 4 semanas completas.
  const last4 = full.slice(-4);
  const imp4 = last4.reduce((s, w) => s + w.impressions, 0);
  const clk4 = last4.reduce((s, w) => s + w.clicks, 0);
  const pos4 = imp4 ? round1(last4.reduce((s, w) => s + (w.position ?? 0) * w.impressions, 0) / imp4) : null;
  const realCtr = imp4 >= 50 ? round1((clk4 / imp4) * 100) : null;
  const expCtr = pos4 != null ? expectedCtr(pos4) : null;

  // Proyección: 6 semanas después de la última semana mostrada, desde la última semana completa,
  // con el crecimiento esperado de la etapa de cada semana.
  const projection: Maturity["projection"] = [];
  const lastFull = full.at(-1);
  if (lastFull) {
    // Clics = impresiones esperadas × el CTR típico de la posición actual (punto medio del rango).
    const ctr = expCtr ?? expectedCtr(10);
    const mid = (ctr.low + ctr.high) / 2;
    const lastShown = weeks.at(-1)!.week;
    let lo = lastFull.impressions;
    let hi = lastFull.impressions;
    let w = lastFull.week;
    while (projection.length < 6) {
      w = addDays(w, 7);
      const st = stageFor((ms(w) - ms(firstSeen)) / DAY / 30.44, cfg);
      lo *= 1 + cfg.growth[st].low / 100;
      hi *= 1 + cfg.growth[st].high / 100;
      if (w <= lastShown) continue;
      projection.push({
        week: w,
        impressions: { low: Math.round(lo), high: Math.round(hi) },
        clicks: { low: Math.round((lo * mid) / 100), high: Math.round((hi * mid) / 100) },
      });
    }
  }

  const expBrand = cfg.brand[stage];
  return {
    firstSeen,
    ageWeeks: Math.round(ageDays / 7),
    ageMonths,
    stage,
    nextStageOn,
    weeks,
    projection,
    growth: { real: realGrowth, expected: expGrowth, verdict: realGrowth == null ? null : verdict(realGrowth, expGrowth) },
    ctr: { real: realCtr, position: pos4, expected: expCtr, verdict: realCtr == null || !expCtr ? null : verdict(realCtr, expCtr) },
    brand: { real: brandShare == null ? null : round1(brandShare), expected: expBrand, verdict: brandShare == null ? null : verdict(brandShare, expBrand) },
  };
}

const VERDICT_TXT: Record<Verdict, string> = { below: "por debajo de lo esperado", within: "dentro de lo esperado", above: "por encima de lo esperado" };

/** Resumen para el asesor (va en el contexto JSON). */
export function maturityForAi(m: Maturity | null) {
  if (!m) return { etapa: "Sin datos de Google todavía: la tienda aún no aparece en búsquedas o Search Console no está conectado." };
  const s = STAGES[m.stage];
  return {
    etapa: s.name,
    enGoogleDesde: m.firstSeen,
    semanasEnGoogle: m.ageWeeks,
    siguienteEtapa: m.nextStageOn,
    queEsNormal: s.normal,
    enQueEnfocarse: s.focus,
    crecimientoSemanalImpresiones: m.growth.real == null ? "muy pronto para medir (faltan semanas completas)" : `${m.growth.real}% (esperado ${m.growth.expected.low}% a ${m.growth.expected.high}%: ${VERDICT_TXT[m.growth.verdict!]})`,
    ctr: m.ctr.real == null || !m.ctr.expected ? "pocos datos" : `${m.ctr.real}% en posición ${m.ctr.position} (típico ${m.ctr.expected.low}% a ${m.ctr.expected.high}%: ${VERDICT_TXT[m.ctr.verdict!]})`,
    busquedasConMarca: m.brand.real == null ? "sin datos" : `${m.brand.real}% de las impresiones (esperado ${m.brand.expected.low}% a ${m.brand.expected.high}%: ${VERDICT_TXT[m.brand.verdict!]})`,
    semanas: m.weeks.filter((w) => !w.partial).slice(-12).map((w) => ({ semana: w.week, imp: w.impressions, clics: w.clicks, pos: w.position })),
  };
}

export const VERDICT_LABEL: Record<Verdict, string> = { below: "Por debajo de lo esperado", within: "Dentro de lo esperado", above: "Por encima de lo esperado" };
