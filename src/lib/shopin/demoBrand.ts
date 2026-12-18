import { serviceClient } from "@/lib/db/service";
import { normalizeBasePath } from "@/lib/basePath";

/**
 * Marca DEMO de Shopin (y ambiente UAT): una tienda real en la base de producción, con marca ficticia, que se
 * muestra a clientes y a Culqi. Vive en una subcarpeta de un dominio nuestro (www.prep4sales.com/shopin/demo),
 * se queda en piloto para siempre y no tiene pase a producción ni dominios propios.
 * Se marca en platform_settings (`demo:<marca>`), sin migración, igual que `vercel:<marca>`. Solo servidor.
 */

export const demoKey = (slug: string) => `demo:${slug}`;

export type DemoBrand = {
  /** Dirección pública de la tienda, con subcarpeta: https://www.prep4sales.com/shopin/demo */
  url: string;
  /** La subcarpeta sola (/shopin/demo): va a NEXT_PUBLIC_BASE_PATH del proyecto de Vercel. */
  basePath: string;
  /** Host público (www.prep4sales.com): para los enlaces que Shopin abre (tienda, admin). */
  host: string;
  at: string;
};

/** «https://www.prep4sales.com/shopin/demo/» → partes válidas, o null si no es https con subcarpeta. */
export function parseDemoUrl(raw: string): Omit<DemoBrand, "at"> | null {
  try {
    const u = new URL(raw.trim());
    if (u.protocol !== "https:" || u.search || u.hash) return null;
    const basePath = normalizeBasePath(u.pathname);
    if (!basePath) return null;
    return { url: `${u.origin}${basePath}`, basePath, host: u.host };
  } catch {
    return null;
  }
}

function fromValue(v: unknown): DemoBrand | null {
  const p = parseDemoUrl(String((v as { url?: unknown } | null)?.url ?? ""));
  return p ? { ...p, at: String((v as { at?: unknown }).at ?? "") } : null;
}

export async function demoBrand(slug: string): Promise<DemoBrand | null> {
  const { data } = await serviceClient().from("platform_settings").select("value").eq("key", demoKey(slug)).maybeSingle();
  return fromValue(data?.value);
}

/** Todas las marcas demo, por identificador. */
export async function demoBrands(): Promise<Map<string, DemoBrand>> {
  const { data } = await serviceClient().from("platform_settings").select("key, value").like("key", "demo:%");
  const out = new Map<string, DemoBrand>();
  for (const r of (data ?? []) as { key: string; value: unknown }[]) {
    const d = fromValue(r.value);
    if (d) out.set(r.key.slice("demo:".length), d);
  }
  return out;
}

export const DEMO_NO_LIVE = "Es una marca demo: se queda en piloto y no pasa a producción ni lleva dominio propio.";
