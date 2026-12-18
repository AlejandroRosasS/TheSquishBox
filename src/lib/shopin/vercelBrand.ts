import { serviceClient } from "@/lib/db/service";
import {
  domainConfig,
  getProject,
  latestDeployment,
  projectDomains,
  projectEnvKeys,
  redeploy,
  sharedState,
  upsertEnv,
  vercelConfigured,
  type EnvVar,
  type SharedState,
} from "./vercel";

/**
 * El proyecto de Vercel de cada marca, visto desde Shopin. Qué proyecto es se guarda en
 * platform_settings (`vercel:<marca>`), sin migración. Solo servidor, después de shopinAccess() = ok.
 */

export const vercelLinkKey = (slug: string) => `vercel:${slug}`;

export type VercelLink = { projectId: string; name: string; at: string };

export async function brandVercelLink(slug: string): Promise<VercelLink | null> {
  const { data } = await serviceClient().from("platform_settings").select("value").eq("key", vercelLinkKey(slug)).maybeSingle();
  const v = data?.value as Partial<VercelLink> | undefined;
  return v?.projectId ? { projectId: v.projectId, name: v.name ?? v.projectId, at: v.at ?? "" } : null;
}

export async function saveVercelLink(slug: string, link: VercelLink | null) {
  const db = serviceClient();
  if (!link) return db.from("platform_settings").delete().eq("key", vercelLinkKey(slug));
  return db.from("platform_settings").upsert({ key: vercelLinkKey(slug), value: link, updated_at: new Date().toISOString() });
}

/** Variables propias de la marca para el host dado (demo.<dominio> en piloto, www.<dominio> en producción). */
export function brandEnv(
  slug: string,
  host: string | null,
  opts: { cronSecret?: string | null; live?: boolean; demo?: { url: string; basePath: string } | null } = {},
): EnvVar[] {
  const env: EnvVar[] = [{ key: "TENANT", value: slug }];
  if (opts.demo) {
    // Marca demo: la tienda vive en la subcarpeta de su dirección y nunca se lanza (STORE_LIVE=0 siempre).
    env.push(
      { key: "NEXT_PUBLIC_BASE_PATH", value: opts.demo.basePath },
      { key: "SITE_URL", value: opts.demo.url },
      { key: "INSTAGRAM_REDIRECT_URI", value: `${opts.demo.url}/api/instagram/callback` },
    );
    if (opts.cronSecret) env.push({ key: "CRON_SECRET", value: opts.cronSecret, secret: true });
    env.push({ key: "STORE_LIVE", value: "0" });
    return env;
  }
  if (host) {
    env.push({ key: "SITE_URL", value: `https://${host}` }, { key: "INSTAGRAM_REDIRECT_URI", value: `https://${host}/api/instagram/callback` });
  }
  if (opts.cronSecret) env.push({ key: "CRON_SECRET", value: opts.cronSecret, secret: true });
  if (opts.live !== undefined) env.push({ key: "STORE_LIVE", value: opts.live ? "1" : "0" });
  return env;
}

/** Guarda variables en el proyecto de la marca (si está vinculado) y vuelve a desplegar. */
export async function pushBrandEnv(slug: string, env: EnvVar[]): Promise<{ ok: true; pushed: boolean } | { ok: false; message: string }> {
  if (!vercelConfigured()) return { ok: true, pushed: false };
  const link = await brandVercelLink(slug);
  if (!link) return { ok: true, pushed: false };
  const u = await upsertEnv(link.projectId, env);
  if (!u.ok) return { ok: false, message: `Vercel: ${u.error}` };
  const d = await redeploy(link.projectId);
  if (!d.ok) return { ok: false, message: `Variables guardadas, pero el redeploy falló: ${d.error}` };
  return { ok: true, pushed: true };
}

export type DomainRow = { name: string; verified: boolean; redirect: string | null; dnsOk: boolean | null; a: string | null; cname: string | null; txt: { domain: string; value: string }[] };

export type VercelState =
  | { configured: false }
  | {
      configured: true;
      link: VercelLink | null;
      /** El proyecto vinculado ya no existe o el token no lo ve. */
      error: string | null;
      shared: SharedState;
      domains: DomainRow[];
      deployment: { state: string; url: string | null; at: number | null } | null;
      /** Variables propias que el proyecto ya tiene (nombres). */
      envKeys: string[];
    };

/** Estado del proyecto de Vercel de la marca para la Ficha. */
export async function vercelState(slug: string): Promise<VercelState> {
  if (!vercelConfigured()) return { configured: false };
  const link = await brandVercelLink(slug);
  if (!link) return { configured: true, link: null, error: null, shared: await sharedState(null), domains: [], deployment: null, envKeys: [] };
  const p = await getProject(link.projectId);
  if (!p.ok) return { configured: true, link, error: p.error, shared: { ok: false, error: p.error }, domains: [], deployment: null, envKeys: [] };
  const [shared, doms, dep, envKeys] = await Promise.all([sharedState(link.projectId), projectDomains(link.projectId), latestDeployment(link.projectId), projectEnvKeys(link.projectId)]);
  const list = doms.ok ? doms.data.filter((d) => !d.name.endsWith(".vercel.app")) : [];
  const configs = await Promise.all(list.map((d) => domainConfig(d.name)));
  return {
    configured: true,
    link,
    error: doms.ok ? null : doms.error,
    shared,
    domains: list.map((d, i) => ({
      name: d.name,
      verified: d.verified,
      redirect: d.redirect ?? null,
      dnsOk: configs[i] ? !configs[i]!.misconfigured : null,
      a: configs[i]?.a ?? null,
      cname: configs[i]?.cname ?? null,
      txt: (d.verification ?? []).filter((v) => v.type === "TXT").map((v) => ({ domain: v.domain, value: v.value })),
    })),
    deployment: dep ? { state: dep.readyState ?? dep.state ?? "?", url: dep.url ? `https://${dep.url}` : null, at: dep.createdAt ?? dep.created ?? null } : null,
    envKeys: envKeys ?? [],
  };
}
