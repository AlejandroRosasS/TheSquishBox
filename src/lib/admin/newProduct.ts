import type { AdminCatalog, AdminProduct, IgPost } from "./types";

/**
 * Altas de productos desde el admin: producto nuevo a mano o desde un post de Instagram.
 * Una marca recién creada no tiene líneas: la primera vez se crea «Productos» para que todo producto tenga dónde ir.
 */

export const slugify = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** Id libre a partir del nombre («Caja grande» → «caja-grande», «caja-grande-2»…). */
export function freeId(name: string, taken: Set<string>, fallback = `producto-${Date.now().toString(36)}`): string {
  const base = slugify(name) || fallback;
  let id = base;
  for (let n = 2; taken.has(id) || id === "nuevo"; n++) id = `${base}-${n}`;
  return id;
}

/** Garantiza al menos una línea. Devuelve el catálogo (igual si ya tenía) y la línea a usar por defecto. */
export function ensureLine(catalog: AdminCatalog, preferred?: string): { catalog: AdminCatalog; line: string } {
  if (preferred && catalog.lines.some((l) => l.id === preferred)) return { catalog, line: preferred };
  if (catalog.lines.length) return { catalog, line: catalog.lines[0].id };
  return { catalog: { ...catalog, lines: [{ id: "productos", name: "Productos", order: 1 }] }, line: "productos" };
}

/** Producto vacío para «Producto nuevo»: borrador con precio único. */
export function blankProduct(line: string): AdminProduct {
  return {
    id: "nuevo",
    name: "",
    line,
    status: "draft",
    kind: "simple",
    description: "",
    variants: [{ id: "unica", label: "Precio único", price: 0, priceIsReference: false, stock: 0 }],
    images: [],
    stockMode: "stock",
    available: true,
    lowAlert: true,
  };
}

/** Producto desde un post: fotos y texto del post, precios solo si el caption los dice (nunca se inventan). */
export function productFromPost(
  post: IgPost,
  o: { id: string; line: string; name?: string; status?: AdminProduct["status"]; mode?: "stock" | "none"; vars?: { label: string; price: number; qty: number }[] },
): AdminProduct {
  const vars = o.vars ?? (post.variants?.length ? post.variants : ["Única"]).map((label, i) => ({ label, price: post.prices?.[i] ?? 0, qty: 0 }));
  const mode = o.mode ?? "stock";
  const variants = vars.map((v, i) => ({
    id: vars.length === 1 ? "unica" : String(i + 1),
    label: v.label,
    price: v.price,
    priceIsReference: false,
    stock: mode === "stock" ? v.qty : 99,
  }));
  const images = post.images?.length ? post.images : [post.img];
  return {
    id: o.id,
    name: o.name ?? post.name,
    line: o.line,
    status: o.status ?? "draft",
    kind: variants.length > 1 ? "options" : "simple",
    description: post.caption ?? "",
    variants,
    images,
    igImages: images,
    ...(post.videos?.length ? { videos: post.videos, igVideos: post.videos } : {}),
    photosSynced: true,
    stockMode: mode,
    available: true,
    lowAlert: true,
    igSynced: true,
    igPostId: post.mediaId,
  };
}
