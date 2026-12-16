/**
 * Oportunidades y diagnóstico por reglas, sobre el informe de Search Console (seo_report).
 * Cada una separa el hecho (con números), la hipótesis y la acción. Nunca cambian la tienda solas.
 * Umbrales en platform_settings 'seo_rules' (Shopin › Planes): con pocas impresiones no se alerta.
 */
import type { SeoRules } from "./access";
import { ctr, fmtInt, fmtPct, fmtPos, pagePath, type SeoReport } from "./report";

export type InsightKind = "page2" | "lowctr" | "new" | "kwmiss" | "kwpage" | "drop" | "pagedrop";

export type Insight = {
  key: string;
  kind: InsightKind;
  title: string;
  fact: string;
  why: string;
  action: string;
  edit?: { href: string; label: string };
  /** Búsqueda para agregar a Palabras clave con un toque. */
  addKeyword?: string;
  /** Para ordenar: impresiones en juego. */
  weight: number;
};

export const INSIGHT_LABEL: Record<InsightKind, string> = {
  page2: "Página 2",
  lowctr: "Pocos clics",
  new: "Búsqueda nueva",
  kwmiss: "Sin aparecer",
  kwpage: "Otra página",
  drop: "Caída",
  pagedrop: "Caída",
};

/** CTR esperado por posición (aprox., tiendas en Google). */
const EXPECTED_CTR = [0.28, 0.15, 0.1, 0.07, 0.05, 0.04, 0.03, 0.025, 0.02, 0.02];
const expectedCtr = (pos: number) => EXPECTED_CTR[Math.min(EXPECTED_CTR.length, Math.max(1, Math.round(pos))) - 1];

/** Ruta de una URL de la tienda (sin dominio). */
export function urlPath(url: string | null): string | null {
  if (!url) return null;
  try {
    return decodeURIComponent(url.startsWith("/") ? url.split("?")[0] : new URL(url).pathname) || "/";
  } catch {
    return null;
  }
}

/** Dónde se edita lo que Google muestra de una página de la tienda. */
export function editFor(url: string | null): { href: string; label: string } {
  const p = urlPath(url);
  if (!p || p === "/") return { href: "/admin/seo#seo-gen", label: "Editar inicio" };
  const prod = p.match(/^\/p\/([^/]+)/);
  if (prod) return { href: `/admin/productos/${encodeURIComponent(prod[1])}`, label: "Editar producto" };
  if (p.startsWith("/tienda")) return { href: "/admin/seo#seo-pages", label: "Editar página" };
  return { href: "/admin/seo", label: "Ir a SEO" };
}

const q = (s: string) => `«${s}»`;

export function seoInsights(r: SeoReport, rules: SeoRules): Insight[] {
  const out: Insight[] = [];
  const min = rules.minImpressions;
  const days = r.totals.days || 28;
  const span = `${days} días`;
  const covered = new Set<string>();

  // 1. Página 2: muy cerca de la primera página.
  for (const x of r.queries) {
    if (x.position == null || x.impressions < min || x.position < rules.page2From || x.position > rules.page2To) continue;
    covered.add(x.query);
    out.push({
      key: `page2:${x.query}`,
      kind: "page2",
      title: `Estás en la página 2 de Google para ${q(x.query)}`,
      fact: `Posición media ${fmtPos(x.position)}: Google te mostró ${fmtInt(x.impressions)} veces en ${span} y recibiste ${fmtInt(x.clicks)} clics.`,
      why: "Casi nadie pasa a la página 2. Subir unos puestos multiplica las visitas.",
      action: `Usa ${q(x.query)} en el título, la descripción y el texto de la página que más se acerca a esa búsqueda.${x.targeted ? "" : " Agrégala a tus palabras clave para seguirla."}`,
      addKeyword: x.targeted ? undefined : x.query,
      weight: x.impressions * 2,
    });
  }

  // 2. Sale arriba pero casi nadie entra.
  for (const x of r.queries) {
    if (x.position == null || x.position > rules.lowCtrMaxPos || x.impressions < min || covered.has(x.query)) continue;
    const c = ctr(x.clicks, x.impressions) ?? 0;
    const exp = expectedCtr(x.position);
    if (c >= exp / 2) continue;
    covered.add(x.query);
    out.push({
      key: `lowctr:${x.query}`,
      kind: "lowctr",
      title: `Sales arriba para ${q(x.query)}, pero casi nadie entra`,
      fact: `Posición media ${fmtPos(x.position)} con ${fmtInt(x.impressions)} impresiones y solo ${fmtPct(c)} de clics (en esa posición se espera cerca de ${fmtPct(exp)}).`,
      why: "El título o la descripción que ve la gente en Google no convence, o no responde lo que busca.",
      action: "Haz el título y la descripción más atractivos: precio desde, delivery en tu ciudad, para qué ocasión.",
      weight: x.impressions * (exp - c) * 10,
    });
  }

  // 3. Búsquedas nuevas que todavía no sigues (umbral a la mitad: interesa verlas temprano).
  const minNew = Math.max(5, Math.round(min / 2));
  for (const x of r.queries) {
    if (x.targeted || x.prev_impressions > 0 || x.impressions < minNew || covered.has(x.query)) continue;
    if (x.first_day && x.first_day < r.from) continue;
    out.push({
      key: `new:${x.query}`,
      kind: "new",
      title: `Nueva búsqueda: ${q(x.query)}`,
      fact: `Google empezó a mostrarte por esta búsqueda: ${fmtInt(x.impressions)} veces en ${span}${x.position != null ? `, posición media ${fmtPos(x.position)}` : ""}.`,
      why: "Es una búsqueda real de tus clientes que no estaba en tus palabras clave.",
      action: "Agrégala a tus palabras clave para ver cómo evoluciona, y úsala en tus textos si encaja con lo que vendes.",
      addKeyword: x.query,
      weight: x.impressions,
    });
  }

  // 4. Palabras clave que Google todavía no muestra (solo si la tienda ya tiene datos). Van juntas en una sola.
  const missing = r.totals.impressions >= min * 5 ? r.keywords.filter((k) => k.active && !k.is_brand && k.impressions === 0 && k.priority !== 3) : [];
  if (missing.length) {
    const top = [...missing].sort((a, b) => a.priority - b.priority).slice(0, 6);
    const one = missing.length === 1 ? missing[0] : null;
    out.push({
      key: `kwmiss:${r.to.slice(0, 7)}`,
      kind: "kwmiss",
      title: one ? `Google todavía no te muestra para ${q(one.phrase)}` : `Google todavía no te muestra para ${missing.length} de tus palabras clave`,
      fact: `Cero impresiones en ${span}: ${top.map((k) => q(k.phrase)).join(", ")}${missing.length > top.length ? ` y ${missing.length - top.length} más` : ""}.`,
      why: "Google no encuentra en tu tienda una página que hable de eso, o todavía no la relaciona con esas búsquedas.",
      action: "Elige qué página debería salir para cada una (Palabras clave › Editar › Página objetivo) y usa esas palabras en su título, su descripción y el texto del producto. Si alguna no tiene que ver con lo que vendes, pausala.",
      edit: one?.target_url ? editFor(one.target_url) : { href: "/admin/seo/palabras", label: "Ir a Palabras clave" },
      weight: min * Math.min(missing.length, 5),
    });
  }

  // 5. Google muestra otra página que la elegida.
  for (const k of r.keywords) {
    if (!k.active || !k.target_url || !k.page || k.impressions < min) continue;
    const want = urlPath(k.target_url);
    const got = urlPath(k.page);
    if (!want || !got || want === got) continue;
    out.push({
      key: `kwpage:${k.id}`,
      kind: "kwpage",
      title: `Para ${q(k.phrase)} Google muestra otra página`,
      fact: `Querías ${pagePath(k.target_url)}, pero Google muestra sobre todo ${pagePath(k.page)} (${fmtInt(k.impressions)} impresiones).`,
      why: "La otra página usa más esas palabras, o la elegida no las tiene en el título.",
      action: `Usa ${q(k.phrase)} en el título y la descripción de ${pagePath(k.target_url)}, o cambia la página objetivo si la de Google te sirve.`,
      edit: editFor(k.target_url),
      weight: k.impressions,
    });
  }

  // 6. Caídas fuertes (tienda y páginas).
  const t = r.totals;
  const fell = (cur: number, prev: number) => prev > 0 && ((prev - cur) / prev) * 100 >= rules.dropPct;
  if (t.prev_impressions >= rules.dropMinImpressions && (fell(t.impressions, t.prev_impressions) || fell(t.clicks, t.prev_clicks))) {
    const lostPos = t.position != null && t.prev_position != null && t.position - t.prev_position >= 1;
    out.push({
      key: `drop:${r.to}`,
      kind: "drop",
      title: "Bajaron tus visitas desde Google",
      fact: `Impresiones: ${fmtInt(t.impressions)} contra ${fmtInt(t.prev_impressions)} del período anterior. Clics: ${fmtInt(t.clicks)} contra ${fmtInt(t.prev_clicks)}.`,
      why: lostPos
        ? `Tu posición media empeoró de ${fmtPos(t.prev_position)} a ${fmtPos(t.position)}: otras tiendas te pasaron o cambió algo en tus páginas.`
        : "La posición se mantiene, así que probablemente se busca menos (temporada, fin de campaña).",
      action: lostPos ? "Revisa qué páginas cayeron más (abajo) y si cambiaste textos, precios o productos hace poco." : "Compara con el mismo mes del año pasado cuando haya historia, y prepara la próxima campaña.",
      edit: { href: "/admin/seo/google", label: "Ver Resumen de Google" },
      weight: t.prev_impressions - t.impressions,
    });
  }
  for (const p of r.pages) {
    if (p.prev_impressions < rules.dropMinImpressions / 2 || !fell(p.impressions, p.prev_impressions)) continue;
    out.push({
      key: `pagedrop:${urlPath(p.page)}:${r.to}`,
      kind: "pagedrop",
      title: `Cayó ${pagePath(p.page)} en Google`,
      fact: `${fmtInt(p.impressions)} impresiones contra ${fmtInt(p.prev_impressions)} del período anterior.`,
      why: "Puede ser un cambio de texto, un producto agotado o que otra página tuya le quitó lugar.",
      action: "Revisa que la página siga publicada, con stock y con el mismo título que funcionaba.",
      edit: editFor(p.page),
      weight: p.prev_impressions - p.impressions,
    });
  }

  return out.sort((a, b) => b.weight - a.weight).slice(0, 40);
}
