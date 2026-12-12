/**
 * API de Vercel para Shopin (solo servidor): crear el proyecto de una marca, ponerle sus variables,
 * enlazar las variables compartidas del team, agregar dominios y volver a desplegar.
 * Necesita VERCEL_TOKEN (token con alcance al team) y VERCEL_TEAM_ID en el proyecto de Shopin.
 */

const API = "https://api.vercel.com";

const token = () => process.env.VERCEL_TOKEN?.trim() ?? "";
const teamId = () => process.env.VERCEL_TEAM_ID?.trim() ?? "";

export const vercelConfigured = () => token() !== "";

/** Variables iguales en todas las marcas: viven una sola vez en el team (Shared Environment Variables). */
export const SHARED_KEYS = [
  "NEXT_PUBLIC_SUPABASE_URL",
  "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY",
  "SUPABASE_SECRET_KEY",
  "META_APP_ID",
  "META_APP_SECRET",
  "META_CONFIG_ID",
  "RESEND_API_KEY",
  "ALERTS_FROM_EMAIL",
  "NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY",
] as const;

export type VCall<T> = { ok: true; data: T } | { ok: false; error: string; code?: number; errCode?: string };

async function api<T>(method: string, path: string, body?: unknown): Promise<VCall<T>> {
  if (!vercelConfigured()) return { ok: false, error: "Falta VERCEL_TOKEN en el proyecto de Shopin." };
  const team = teamId();
  const url = `${API}${path}${team ? `${path.includes("?") ? "&" : "?"}teamId=${encodeURIComponent(team)}` : ""}`;
  try {
    const res = await fetch(url, {
      method,
      headers: { authorization: `Bearer ${token()}`, "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
      cache: "no-store",
    });
    const text = await res.text();
    const j = (text ? JSON.parse(text) : {}) as T & { error?: { code?: string; message?: string } };
    if (!res.ok) {
      const msg = j.error?.message ?? `Vercel respondió ${res.status}.`;
      console.error(`[shopin/vercel] ${method} ${path}: ${res.status} ${j.error?.code ?? ""} ${msg}`);
      return { ok: false, error: explain(res.status, msg), code: res.status, errCode: j.error?.code };
    }
    return { ok: true, data: j };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : "Vercel no respondió." };
  }
}

function explain(status: number, msg: string): string {
  if (status === 401 || status === 403) return `Vercel rechazó el token (¿venció o no tiene alcance al team?). (Vercel: ${msg})`;
  if (status === 402) return `Vercel pide revisar el pago del team. (Vercel: ${msg})`;
  if (status === 429) return "Vercel pide esperar un poco (límite de llamadas). Prueba en unos minutos.";
  return msg;
}

/* ── Proyectos ── */

export type VLink = { type?: string; repo?: string; repoId?: number; org?: string; productionBranch?: string };
export type VProject = { id: string; name: string; link?: VLink; accountId?: string };

export const getProject = (idOrName: string) => api<VProject>("GET", `/v9/projects/${encodeURIComponent(idOrName)}`);

/** Repo de GitHub de la plataforma: el mismo del proyecto de Shopin (variables de sistema de Vercel). */
async function platformRepo(): Promise<{ ok: true; repo: string } | { ok: false; error: string }> {
  const owner = process.env.VERCEL_GIT_REPO_OWNER;
  const slug = process.env.VERCEL_GIT_REPO_SLUG;
  if (owner && slug) return { ok: true, repo: `${owner}/${slug}` };
  const own = process.env.VERCEL_PROJECT_ID;
  if (own) {
    const p = await getProject(own);
    if (p.ok && p.data.link?.org && p.data.link.repo) return { ok: true, repo: `${p.data.link.org}/${p.data.link.repo}` };
  }
  return { ok: false, error: "No se pudo saber el repo de GitHub de Shopin (faltan las variables de sistema de Vercel)." };
}

export type EnvVar = { key: string; value: string; secret?: boolean };

const envBody = (v: EnvVar) => ({ key: v.key, value: v.value, type: v.secret ? "sensitive" : "encrypted", target: ["production", "preview"] });

/** Crea el proyecto de una marca conectado al repo, con sus variables propias. */
export async function createProject(name: string, env: EnvVar[]): Promise<VCall<VProject>> {
  const repo = await platformRepo();
  if (!repo.ok) return repo;
  const r = await api<VProject>("POST", "/v11/projects", {
    name,
    framework: "nextjs",
    gitRepository: { type: "github", repo: repo.repo },
    environmentVariables: env.map(envBody),
  });
  if (!r.ok && r.code === 409) return { ok: false, error: `Ya existe un proyecto «${name}» en Vercel. Usa «Vincular proyecto existente».` };
  return r;
}

/** Crea o reemplaza variables del proyecto (Production y Preview). */
export async function upsertEnv(projectId: string, env: EnvVar[]): Promise<VCall<unknown>> {
  if (!env.length) return { ok: true, data: null };
  return api("POST", `/v10/projects/${encodeURIComponent(projectId)}/env?upsert=true`, env.map(envBody));
}

type EnvRow = { id: string; key: string; value?: string; type?: string; target?: string[] | string };

/** Valor de una variable del proyecto (solo las no sensibles se pueden leer). */
export async function projectEnvValue(projectId: string, key: string): Promise<string | null> {
  const pid = encodeURIComponent(projectId);
  const r = await api<{ envs?: EnvRow[] }>("GET", `/v10/projects/${pid}/env`);
  if (!r.ok) return null;
  const row = (r.data.envs ?? []).find((e) => e.key === key && (Array.isArray(e.target) ? e.target.includes("production") : e.target === "production"));
  if (!row || row.type === "sensitive" || row.type === "secret") return null;
  if (row.type === "plain" && row.value) return row.value;
  // La lista ya no trae el valor descifrado: se pide la variable sola.
  const one = await api<EnvRow & { decrypted?: boolean }>("GET", `/v1/projects/${pid}/env/${encodeURIComponent(row.id)}`);
  if (!one.ok || !one.data.value || one.data.decrypted === false) return null;
  return one.data.value;
}

/** Nombres de las variables propias del proyecto (sin valores). */
export async function projectEnvKeys(projectId: string): Promise<string[] | null> {
  const r = await api<{ envs?: EnvRow[] }>("GET", `/v10/projects/${encodeURIComponent(projectId)}/env`);
  return r.ok ? [...new Set((r.data.envs ?? []).map((e) => e.key))] : null;
}

/* ── Variables compartidas del team ── */

type SharedRow = { id: string; key: string; projectId?: string[]; target?: string[] };

export type SharedState = { ok: true; missing: string[]; unlinked: string[] } | { ok: false; error: string };

async function listShared(): Promise<VCall<SharedRow[]>> {
  const r = await api<{ data?: SharedRow[]; envs?: SharedRow[] }>("GET", "/v1/env?limit=100");
  return r.ok ? { ok: true, data: r.data.data ?? r.data.envs ?? [] } : r;
}

/** Qué variables compartidas faltan en el team y cuáles existen pero no están enlazadas a este proyecto. */
export async function sharedState(projectId: string | null): Promise<SharedState> {
  const r = await listShared();
  if (!r.ok) return r;
  const byKey = new Map(r.data.map((s) => [s.key, s]));
  const missing = SHARED_KEYS.filter((k) => !byKey.has(k));
  const unlinked = projectId ? SHARED_KEYS.filter((k) => byKey.has(k) && !(byKey.get(k)!.projectId ?? []).includes(projectId)) : [];
  return { ok: true, missing, unlinked };
}

/** Enlaza al proyecto todas las variables compartidas de la plataforma que existan en el team. */
export async function linkShared(projectId: string): Promise<VCall<{ linked: string[]; missing: string[] }>> {
  const r = await listShared();
  if (!r.ok) return r;
  const wanted = r.data.filter((s) => (SHARED_KEYS as readonly string[]).includes(s.key));
  const toLink = wanted.filter((s) => !(s.projectId ?? []).includes(projectId));
  const missing = SHARED_KEYS.filter((k) => !wanted.some((s) => s.key === k));
  if (toLink.length) {
    const updates = Object.fromEntries(toLink.map((s) => [s.id, { projectIdUpdates: { link: [projectId] } }]));
    const u = await api<{ failed?: { error?: { message?: string } }[] }>("PATCH", "/v1/env", { updates });
    if (!u.ok) return u;
    const failed = u.data.failed ?? [];
    if (failed.length) return { ok: false, error: `Vercel no enlazó ${failed.length} variables: ${failed[0]?.error?.message ?? ""}` };
  }
  return { ok: true, data: { linked: toLink.map((s) => s.key), missing } };
}

/* ── Dominios ── */

export type VDomain = { name: string; verified: boolean; redirect?: string | null; verification?: { type: string; domain: string; value: string }[] };

export async function addDomain(projectId: string, name: string, redirect?: string): Promise<VCall<VDomain>> {
  const r = await api<VDomain>("POST", `/v10/projects/${encodeURIComponent(projectId)}/domains`, { name, ...(redirect ? { redirect, redirectStatusCode: 308 } : {}) });
  // Ya estaba en este proyecto: no es un error.
  if (!r.ok && r.code === 409 && /already.*(this project|assigned to this)/i.test(r.error)) return { ok: true, data: { name, verified: true } };
  return r;
}

export async function projectDomains(projectId: string): Promise<VCall<VDomain[]>> {
  const r = await api<{ domains?: VDomain[] }>("GET", `/v9/projects/${encodeURIComponent(projectId)}/domains?limit=50`);
  return r.ok ? { ok: true, data: r.data.domains ?? [] } : r;
}

type RecValue = { rank?: number; value?: string | string[] };
export type DomainConfig = { misconfigured: boolean; a: string | null; cname: string | null };

/** ¿El DNS del dominio ya apunta a Vercel? Y qué valores recomienda Vercel para el registro A o CNAME. */
export async function domainConfig(name: string): Promise<DomainConfig | null> {
  const r = await api<{ misconfigured?: boolean; recommendedIPv4?: RecValue[]; recommendedCNAME?: RecValue[] }>("GET", `/v6/domains/${encodeURIComponent(name)}/config`);
  if (!r.ok) return null;
  const first = (list?: RecValue[]) => {
    const v = [...(list ?? [])].sort((x, y) => (x.rank ?? 9) - (y.rank ?? 9))[0]?.value;
    return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
  };
  return { misconfigured: r.data.misconfigured !== false, a: first(r.data.recommendedIPv4), cname: first(r.data.recommendedCNAME) };
}

/* ── Despliegues ── */

export type VDeployment = { uid: string; url?: string; state?: string; readyState?: string; created?: number; createdAt?: number; target?: string | null };

export async function latestDeployment(projectId: string): Promise<VDeployment | null> {
  const r = await api<{ deployments?: VDeployment[] }>("GET", `/v6/deployments?projectId=${encodeURIComponent(projectId)}&target=production&limit=1`);
  return r.ok ? (r.data.deployments?.[0] ?? null) : null;
}

/** Despliegue nuevo de producción desde la rama principal (toma las variables recién guardadas). */
export async function redeploy(projectId: string): Promise<VCall<VDeployment>> {
  const p = await getProject(projectId);
  if (!p.ok) return p;
  const link = p.data.link;
  if (!link?.repoId) return { ok: false, error: "El proyecto no está conectado a GitHub en Vercel." };
  return api<VDeployment>("POST", "/v13/deployments?forceNew=1", {
    name: p.data.name,
    project: p.data.id,
    target: "production",
    gitSource: { type: "github", repoId: link.repoId, ref: link.productionBranch ?? "main" },
  });
}
