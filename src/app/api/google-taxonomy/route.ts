import { parseTaxonomy, taxonomyUrl } from "@/lib/googleTaxonomy";

/**
 * Lista oficial de categorías de Google (en español), para el buscador de Admin › SEO › Google Shopping.
 * Se descarga de Google y queda guardada una semana (Google la cambia muy de vez en cuando). Es pública.
 */
export async function GET() {
  try {
    const res = await fetch(taxonomyUrl("es-ES"), { next: { revalidate: 604800 } });
    if (!res.ok) throw new Error(`Google respondió ${res.status}`);
    const list = parseTaxonomy(await res.text());
    if (!list.length) throw new Error("La lista de Google vino vacía");
    return Response.json(list, { headers: { "Cache-Control": "public, max-age=86400" } });
  } catch (e) {
    return Response.json({ error: e instanceof Error ? e.message : "No se pudo leer la lista de Google" }, { status: 502 });
  }
}
