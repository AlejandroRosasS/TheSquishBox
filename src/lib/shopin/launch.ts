import { serviceClient } from "@/lib/db/service";
import type { Brand } from "./data";

/**
 * Lista de lanzamiento de una marca (Ficha en Shopin): cada paso del plan «Alta de una marca nueva»
 * con su estado detectado solo, mirando la base y las páginas en vivo. Solo servidor, después de shopinAccess() = ok.
 */

export type StepState = "done" | "todo" | "unknown";
export type Step = { id: string; label: string; state: StepState; detail?: string; who: "shopin" | "alejandro" | "marca" };
export type Phase = { title: string; steps: Step[] };

export type CronRow = { jobname: string; url: string | null; active: boolean; last_status: string | null; last_run: string | null };

export type Launch = {
  ready: boolean;
  baseDomain: string | null;
  demoHost: string | null;
  wwwHost: string | null;
  cron: CronRow | null;
  hasCronSecret: boolean;
  testOrders: number;
  phases: Phase[];
};

const isSet = (v: unknown) => typeof v === "string" && v.trim() !== "" && !v.startsWith("[") && !/X{2}/.test(v);

type Page = { ok: boolean; status: number | null; html: string; finalUrl: string };

async function page(url: string): Promise<Page> {
  try {
    const res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(6000), cache: "no-store" });
    const html = res.ok ? (await res.text()).slice(0, 200_000) : "";
    return { ok: res.ok, status: res.status, html, finalUrl: res.url };
  } catch {
    return { ok: false, status: null, html: "", finalUrl: url };
  }
}

/** ¿El CRON_SECRET del proyecto de Vercel coincide con el que guarda el cron? (El endpoint responde 401 si no.) */
async function cronAccepted(host: string, secret: string): Promise<boolean | null> {
  try {
    const res = await fetch(`https://${host}/api/alerts/dispatch`, {
      headers: { authorization: `Bearer ${secret}` },
      signal: AbortSignal.timeout(8000),
      cache: "no-store",
    });
    if (res.status === 401) return false;
    return res.ok ? true : null;
  } catch {
    return null;
  }
}

const hostOf = (url: string | null) => {
  try {
    return url ? new URL(url).host : null;
  } catch {
    return null;
  }
};

export async function launchState(b: Brand): Promise<Launch> {
  const db = serviceClient();
  const [acct, docs, secret, orders, crons, cronSecret] = await Promise.all([
    db.from("tenant_accounts").select("base_domain").eq("tenant_id", b.id).maybeSingle(),
    db.from("site_docs").select("kind, body").eq("tenant_id", b.id).eq("stage", "published").in("kind", ["tenant", "storefront", "seo", "notifications"]),
    db.from("analytics_secrets").select("tenant_id").eq("tenant_id", b.id).maybeSingle(),
    db.from("orders").select("id", { count: "exact", head: true }).eq("tenant_id", b.id),
    db.rpc("shopin_alert_crons"),
    db.rpc("shopin_cron_secret", { p_slug: b.slug }),
  ]);

  // Sin la migración 0025 no hay columna base_domain ni funciones: la Ficha avisa en vez de romperse.
  if (acct.error || crons.error) {
    return { ready: false, baseDomain: null, demoHost: null, wwwHost: null, cron: null, hasCronSecret: false, testOrders: 0, phases: [] };
  }

  const doc = Object.fromEntries((docs.data ?? []).map((d) => [d.kind, d.body as Record<string, unknown>]));
  const tenant = (doc.tenant ?? {}) as { payments?: { yape?: { phone?: string; qr?: string } }; logo?: { type?: string; image?: string } };
  const storefront = (doc.storefront ?? {}) as { business?: { ruc?: string; legalName?: string } };
  const seo = (doc.seo ?? {}) as { googleVerification?: string; analyticsId?: string; tagManagerId?: string; merchantId?: string; indexing?: boolean };
  const notif = (doc.notifications ?? {}) as { channels?: { telegram?: { recipients?: unknown[] } } };

  const base = (acct.data?.base_domain as string | null) ?? null;
  const demoHost = base ? `demo.${base}` : null;
  const wwwHost = base ? `www.${base}` : null;
  const brandHosts = new Set([demoHost, wwwHost, b.domain].filter(Boolean) as string[]);
  const cron = ((crons.data ?? []) as CronRow[]).find((c) => brandHosts.has(hostOf(c.url) ?? "") || c.jobname === `alertas-${b.slug}`) ?? null;
  const cronHost = hostOf(cron?.url ?? null);
  const secretValue = typeof cronSecret.data === "string" ? cronSecret.data : null;

  const [demo, www, accepted] = await Promise.all([
    demoHost ? page(`https://${demoHost}/`) : null,
    wwwHost ? page(`https://${wwwHost}/`) : null,
    cronHost && secretValue ? cronAccepted(cronHost, secretValue) : Promise.resolve(null),
  ]);
  const showsBrand = (p: Page | null) => !!p?.ok && p.html.includes(b.name);
  const isComingSoon = (p: Page | null) => !!p?.ok && /class="soon/.test(p.html);
  const live = b.status === "active";

  const st = (v: boolean | null | undefined): StepState => (v == null ? "unknown" : v ? "done" : "todo");

  const phases: Phase[] = [
    {
      title: "Demo",
      steps: [
        { id: "brand", label: "Marca creada en la base con textos base", state: "done", who: "shopin" },
        { id: "domain", label: "Dominio de la marca", state: st(!!base), detail: base ?? "Falta el dominio (ej. marca.com)", who: "alejandro" },
        {
          id: "demo",
          label: "Proyecto en Vercel con TENANT, dominios y DNS",
          state: demoHost ? st(showsBrand(demo)) : "todo",
          detail: demoHost ? (showsBrand(demo) ? `${demoHost} muestra esta marca` : demo?.ok ? `${demoHost} responde pero no muestra esta marca: revisa TENANT` : `${demoHost} todavía no responde`) : undefined,
          who: "alejandro",
        },
        {
          id: "cron",
          label: "Cron de avisos cada minuto",
          state: st(!!cron && cron.active),
          detail: cron ? `${cron.url}${cron.last_run ? ` · última corrida ${cron.last_status === "succeeded" ? "bien" : cron.last_status}` : ""}` : "Sin cron todavía",
          who: "shopin",
        },
        {
          id: "cron-secret",
          label: "CRON_SECRET en Vercel igual al del cron",
          state: cron ? st(accepted) : "todo",
          detail: accepted === false ? "Vercel rechaza el secreto: pega el CRON_SECRET de abajo y haz Redeploy" : accepted == null && cron ? "No se pudo comprobar (¿la demo ya responde?)" : undefined,
          who: "alejandro",
        },
        { id: "telegram", label: "Bot de Telegram propio y grupo vinculado", state: st((notif.channels?.telegram?.recipients?.length ?? 0) > 0), detail: "Admin › Notificaciones › Telegram", who: "alejandro" },
        { id: "instagram", label: "Instagram conectado", state: st(b.ig?.status === "ok"), detail: b.ig ? `@${b.ig.username}` : "Admin › Instagram", who: "alejandro" },
        { id: "yape", label: "Yape y QR cargados", state: st(isSet(tenant.payments?.yape?.phone) && !!tenant.payments?.yape?.qr), detail: "Admin › Ajustes", who: "marca" },
        { id: "legal", label: "Razón social y RUC", state: st(isSet(storefront.business?.ruc) && isSet(storefront.business?.legalName)), detail: "Admin › Textos › Contacto y empresa", who: "marca" },
        { id: "logo", label: "Logo de la marca", state: st(tenant.logo?.type === "image" && !!tenant.logo.image), detail: "Admin › Apariencia", who: "marca" },
      ],
    },
    {
      title: "Producción",
      steps: [
        { id: "test-orders", label: "Pedidos de prueba borrados", state: live ? "done" : st((orders.count ?? 0) === 0), detail: !live && orders.count ? `${orders.count} pedidos en la base` : undefined, who: "shopin" },
        { id: "go-live", label: "Dominio www, estado activa y cron a www", state: st(live && cronHost === wwwHost), who: "shopin" },
        {
          id: "store-live",
          label: "STORE_LIVE=1 y SITE_URL con www en Vercel (y Redeploy)",
          state: wwwHost ? st(showsBrand(www) && !isComingSoon(www)) : "todo",
          detail: wwwHost ? (isComingSoon(www) ? `${wwwHost} sigue en «en construcción»` : www?.ok ? undefined : `${wwwHost} todavía no responde`) : undefined,
          who: "alejandro",
        },
        { id: "indexing", label: "Indexación activada en SEO", state: st(seo.indexing === true), detail: "Admin › SEO", who: "alejandro" },
      ],
    },
    {
      title: "Google",
      steps: [
        { id: "gsc", label: "Search Console verificado", state: st(isSet(seo.googleVerification)), detail: "Código en Admin › SEO", who: "alejandro" },
        { id: "ga4", label: "Google Analytics (G-…)", state: st(isSet(seo.analyticsId)), who: "alejandro" },
        { id: "mp", label: "Secreto de Measurement Protocol", state: st(!!secret.data), detail: "Para que las ventas pagadas lleguen a GA", who: "alejandro" },
        { id: "gtm", label: "Google Tag Manager (GTM-…)", state: st(isSet(seo.tagManagerId)), who: "alejandro" },
        { id: "ga-shopin", label: "ID de propiedad de GA en esta ficha", state: st(!!b.ga), who: "alejandro" },
        { id: "merchant", label: "Merchant Center y Customer Reviews", state: st(isSet(seo.merchantId)), detail: "Merchant ID en Admin › SEO", who: "alejandro" },
      ],
    },
  ];

  return { ready: true, baseDomain: base, demoHost, wwwHost, cron, hasCronSecret: !!secretValue, testOrders: orders.count ?? 0, phases };
}
