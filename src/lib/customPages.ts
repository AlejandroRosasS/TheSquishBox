import type { Link, Storefront, Tenant } from "./types";
import { LOCALES_ROUTE, localesOf, publicLocales } from "./locales";

/**
 * Páginas a medida: módulos desarrollados para una marca en particular (p. ej. el configurador de arreglos de Bloom).
 *
 * - El CÓDIGO decide qué marcas pueden usar cada módulo (`tenants`): es trabajo hecho para esa marca.
 * - La MARCA decide si lo prende, cómo se llama el link del menú y su dirección (Admin › Ajustes › Módulos).
 *   Eso vive en el documento publicado de la marca (`tenant.customPages`), el mismo que lee la tienda.
 * - Apagado: la dirección da 404 y no aparece en el menú, el sitemap ni el panel.
 * - Todo lo demás del módulo se configura en su propio panel, aparte: /admin/a-medida/<módulo>.
 */
export type CustomPageModule = {
  key: string;
  /** Nombre del módulo en el panel. */
  title: string;
  /** Qué hace, en una frase (Ajustes › Módulos). */
  description: string;
  /** Marcas que lo tienen (slug). */
  tenants: string[];
  /** Valores iniciales al prenderlo por primera vez. */
  defaultLabel: string;
  defaultPath: string;
};

export type CustomPageSetting = { enabled: boolean; label: string; path: string };

export const CUSTOM_PAGE_MODULES: CustomPageModule[] = [
  {
    key: "configurador-arreglos",
    title: "Configurador de arreglos",
    description: "El cliente arma su arreglo a medida: banda de precio, flores por color, florero y fotos de referencia. Llega a Pedidos como «A medida».",
    tenants: ["bloom"],
    defaultLabel: "Arma tu arreglo",
    defaultPath: "arma-tu-arreglo",
  },
];

/** Primer tramo de las rutas que ya existen en la tienda: una página a medida no puede usarlos. */
export const RESERVED_PATHS = [
  "admin", "api", "pronto", "tienda", "locales", "p", "carrito", "checkout", "pedido", "resena", "contacto", "fiesta",
  "terminos", "privacidad", "entregas", "cambios-y-devoluciones", "libro-de-reclamaciones",
  "sitemap.xml", "robots.txt", "favicon.ico", "tenants", "_next",
];

export const CUSTOM_ADMIN_ROUTE = "/admin/a-medida";

/** Módulos que el código habilita para la marca (prendidos o no). */
export function modulesFor(slug: string): CustomPageModule[] {
  return CUSTOM_PAGE_MODULES.filter((m) => m.tenants.includes(slug));
}

export function moduleByKey(key: string): CustomPageModule | undefined {
  return CUSTOM_PAGE_MODULES.find((m) => m.key === key);
}

/** «Arma tu Arreglo » → «arma-tu-arreglo». */
export function toPath(v: string): string {
  return v
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Mensaje de error si la dirección no sirve; null si está bien. */
export function pathError(path: string, others: string[] = []): string | null {
  if (!path) return "Escribe la dirección de la página.";
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(path)) return "Usa solo letras minúsculas, números y guiones (ej.: arma-tu-arreglo).";
  if (RESERVED_PATHS.includes(path)) return `«/${path}» ya es una página de la tienda. Elige otra dirección.`;
  if (others.includes(path)) return `«/${path}» ya la usa otra página a medida.`;
  return null;
}

export type EnabledCustomPage = CustomPageModule & { label: string; path: string };

/** Páginas a medida prendidas para la marca, en el orden del registro. */
export function enabledCustomPages(tenant: Pick<Tenant, "slug" | "customPages">): EnabledCustomPage[] {
  const set = tenant.customPages ?? {};
  return modulesFor(tenant.slug).flatMap((m) => {
    const s = set[m.key];
    if (!s?.enabled || pathError(s.path) || !s.label.trim()) return [];
    return [{ ...m, label: s.label.trim(), path: s.path }];
  });
}

export function customPageByPath(tenant: Pick<Tenant, "slug" | "customPages">, path: string): EnabledCustomPage | undefined {
  return enabledCustomPages(tenant).find((p) => p.path === path);
}

/** Menú de la tienda: el de Textos + locales y páginas a medida prendidas (sin repetir direcciones). */
export function storeNav(tenant: Pick<Tenant, "slug" | "customPages" | "locales">, storefront: Pick<Storefront, "nav">): Link[] {
  // Locales (tiendas físicas) prendidos y con al menos uno listo: van antes de las páginas a medida.
  const locales = publicLocales(tenant).length ? [{ label: localesOf(tenant).label, href: LOCALES_ROUTE }] : [];
  const extra = [...locales, ...enabledCustomPages(tenant).map((p) => ({ label: p.label, href: `/${p.path}` }))]
    .filter((l) => !storefront.nav.some((n) => n.href === l.href));
  // Antes de «Contacto» si el menú lo tiene (suele ser el último).
  const at = storefront.nav.findIndex((n) => n.href === "/contacto");
  return at < 0 ? [...storefront.nav, ...extra] : [...storefront.nav.slice(0, at), ...extra, ...storefront.nav.slice(at)];
}
