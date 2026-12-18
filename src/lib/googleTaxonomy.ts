/**
 * Taxonomía oficial de productos de Google (la lista de categorías de Shopping).
 * Google la publica como texto: una línea por categoría, «<id> - <A> > <B> > <C>».
 * Sin dependencias: se usa en el servidor (API) y en el admin (buscador), y en las pruebas.
 */

export type TaxonomyEntry = { id: string; path: string };

/** URL oficial de la lista con ids. Perú no tiene versión propia: se usa la de español (es-ES). */
export function taxonomyUrl(lang = "es-ES"): string {
  return `https://www.google.com/basepages/producttype/taxonomy-with-ids.${lang}.txt`;
}

/** Texto de Google → lista de categorías. Ignora la línea de versión («# Google_Product_Taxonomy_Version…») y las vacías. */
export function parseTaxonomy(text: string): TaxonomyEntry[] {
  const out: TaxonomyEntry[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const m = /^(\d{1,7})\s+-\s+(.+?)\s*$/.exec(raw);
    if (m) out.push({ id: m[1], path: m[2] });
  }
  return out;
}

/** Minúsculas y sin tildes, para buscar «juguete» y encontrar «Juguetes». */
export const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/**
 * Busca categorías que contengan TODAS las palabras escritas (en cualquier parte de la ruta).
 * Primero las que tienen la palabra en el último tramo (la categoría en sí), luego las más cortas.
 * Un número busca por id.
 */
export function searchTaxonomy(list: TaxonomyEntry[], query: string, limit = 30): TaxonomyEntry[] {
  const q = fold(query.trim());
  if (!q) return [];
  if (/^\d+$/.test(q)) return list.filter((e) => e.id === q);
  const words = q.split(/\s+/).filter(Boolean);
  const scored: { e: TaxonomyEntry; score: number }[] = [];
  for (const e of list) {
    const path = fold(e.path);
    if (!words.every((w) => path.includes(w))) continue;
    const leaf = fold(e.path.slice(e.path.lastIndexOf(">") + 1));
    const inLeaf = words.filter((w) => leaf.includes(w)).length;
    scored.push({ e, score: inLeaf * 1000 - e.path.length });
  }
  return scored.sort((a, b) => b.score - a.score).slice(0, limit).map((s) => s.e);
}

/** Árbol para navegar nivel por nivel: hijos directos de cada ruta ("" = primer nivel) y entrada por ruta. */
export function taxonomyTree(list: TaxonomyEntry[]): { children: Map<string, TaxonomyEntry[]>; byPath: Map<string, TaxonomyEntry> } {
  const children = new Map<string, TaxonomyEntry[]>();
  const byPath = new Map<string, TaxonomyEntry>();
  for (const e of list) {
    byPath.set(e.path, e);
    const i = e.path.lastIndexOf(" > ");
    const parent = i < 0 ? "" : e.path.slice(0, i);
    const arr = children.get(parent);
    if (arr) arr.push(e);
    else children.set(parent, [e]);
  }
  return { children, byPath };
}

/** Escapa texto para XML (feed de Merchant Center). Quita caracteres de control que rompen el XML. */
export function xmlText(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}
