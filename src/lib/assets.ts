/** Foto genérica cuando un producto todavía no tiene ninguna (ej. un producto nuevo creado a mano). */
export const NO_PHOTO = withBase("/tenants/_shared/por-definir.svg");
import { withBase } from "@/lib/basePath";

/** Las rutas de imágenes del tenant ("img/x.jpg") viven en public/tenants/<slug>/ */
export function asset(slug: string, path: string | undefined | null): string {
  if (!path) return NO_PHOTO;
  if (/^https?:\/\//.test(path) || path.startsWith("//")) return path;
  if (path.startsWith("/")) return withBase(path);
  return withBase(`/tenants/${slug}/${path}`);
}
