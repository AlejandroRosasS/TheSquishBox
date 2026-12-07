/** Foto genérica cuando un producto todavía no tiene ninguna (ej. un producto nuevo creado a mano). */
export const NO_PHOTO = "/tenants/_shared/por-definir.svg";

/** Las rutas de imágenes del tenant ("img/x.jpg") viven en public/tenants/<slug>/ */
export function asset(slug: string, path: string | undefined | null): string {
  if (!path) return NO_PHOTO;
  if (/^(https?:)?\//.test(path)) return path;
  return `/tenants/${slug}/${path}`;
}
