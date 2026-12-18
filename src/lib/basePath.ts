/**
 * Subcarpeta donde vive la tienda (NEXT_PUBLIC_BASE_PATH, p. ej. «/shopin/demo»). Vacía en las tiendas normales,
 * que viven en la raíz de su dominio. Next la agrega solo a <Link>, router y redirect(); todo lo demás que arma
 * una ruta de la propia tienda (un <a> suelto, fetch, fotos de /public, enlaces absolutos de correos) pasa por aquí.
 */
export const BASE_PATH = normalizeBasePath(process.env.NEXT_PUBLIC_BASE_PATH);

/** «shopin/demo/» → «/shopin/demo»; vacío o inválido → «». */
export function normalizeBasePath(raw: string | undefined): string {
  const v = (raw ?? "").trim().replace(/\/+$/, "");
  if (!v) return "";
  const p = v.startsWith("/") ? v : `/${v}`;
  return /^(\/[a-z0-9-]+)+$/.test(p) ? p : "";
}

/** Antepone la subcarpeta a una ruta de la tienda («/tienda» → «/shopin/demo/tienda»). URLs externas y anclas quedan igual. */
export function withBase(path: string): string {
  if (!BASE_PATH || !path.startsWith("/") || path.startsWith("//")) return path;
  if (path === BASE_PATH || path.startsWith(`${BASE_PATH}/`)) return path;
  return `${BASE_PATH}${path}`;
}

/** Origen de la tienda en el navegador, con la subcarpeta («https://www.prep4sales.com/shopin/demo»). */
export function browserSiteBase(): string {
  return `${window.location.origin}${BASE_PATH}`;
}

/**
 * URL absoluta de una ruta de la tienda. `origin` puede traer ya la subcarpeta y `path` también (las fotos):
 * con subcarpeta se resuelve con URL para no duplicarla; sin ella queda la concatenación de siempre.
 */
export function absoluteFrom(origin: string, path: string): string {
  if (!BASE_PATH) return `${origin}${path}`;
  return new URL(withBase(path), origin).toString();
}
