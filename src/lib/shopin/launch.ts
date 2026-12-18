import { serviceClient } from "@/lib/db/service";
import type { Brand } from "./data";
import { brandDns, type DnsState } from "./dns";
import { LOCALES_ROUTE, localPath, publicLocales } from "@/lib/locales";
import type { Tenant } from "@/lib/types";
import { coverageText, deliveryDistricts, hasVenue, MODE_LABEL, presenceOf } from "@/lib/presence";

/**
 * Lista de lanzamiento de una marca (Ficha en Shopin): cada paso del plan «Alta de una marca nueva»
 * con su estado detectado solo, mirando la base y las páginas en vivo. Solo servidor, después de shopinAccess() = ok.
 */

/** optional = no hace falta para operar (p. ej. correos desde el dominio de la marca). */
export type StepState = "done" | "todo" | "unknown" | "optional";
export type Step = {
  id: string;
  label: string;
  state: StepState;
  detail?: string;
  who: "shopin" | "alejandro" | "marca";
  /** Pasos cortos de «cómo se hace» (se despliegan en la lista). */
  how?: string[];
  link?: { href: string; label: string };
  /** No se puede detectar solo: se marca a mano con «Ya lo hice». */
  manual?: boolean;
};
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
  /** Hora de esta revisión (ISO), para el botón «Volver a revisar». */
  checkedAt: string;
};

/** Pasos marcados a mano («Ya lo hice»), por marca, en platform_settings. */
export const launchMarksKey = (slug: string) => `launch:${slug}`;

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
  const [acct, docs, secret, orders, crons, cronSecret, marksRow, indexNowRow, lastSent] = await Promise.all([
    db.from("tenant_accounts").select("base_domain").eq("tenant_id", b.id).maybeSingle(),
    db.from("site_docs").select("kind, body").eq("tenant_id", b.id).eq("stage", "published").in("kind", ["tenant", "storefront", "seo", "notifications", "appearance"]),
    db.from("analytics_secrets").select("tenant_id").eq("tenant_id", b.id).maybeSingle(),
    db.from("orders").select("id", { count: "exact", head: true }).eq("tenant_id", b.id),
    db.rpc("shopin_alert_crons"),
    db.rpc("shopin_cron_secret", { p_slug: b.slug }),
    db.from("platform_settings").select("value").eq("key", launchMarksKey(b.slug)).maybeSingle(),
    db.from("platform_settings").select("value").eq("key", `indexnow:${b.slug}`).maybeSingle(),
    // Último aviso que salió bien: prueba que el cron y su CRON_SECRET funcionan (marcas creadas antes de Shopin no guardan el secreto aquí).
    db.from("alert_outbox").select("created_at").eq("tenant_id", b.id).eq("status", "sent").order("created_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  const marks = (marksRow.data?.value ?? {}) as Record<string, string>;
  const checkedAt = new Date().toISOString();

  // Sin la migración 0025 no hay columna base_domain ni funciones: la Ficha avisa en vez de romperse.
  if (acct.error || crons.error) {
    return { ready: false, baseDomain: null, demoHost: null, wwwHost: null, cron: null, hasCronSecret: false, testOrders: 0, phases: [], checkedAt };
  }

  const doc = Object.fromEntries((docs.data ?? []).map((d) => [d.kind, d.body as Record<string, unknown>]));
  const tenant = (doc.tenant ?? {}) as { payments?: { yape?: { phone?: string; qr?: string } }; logo?: { type?: string; image?: string } };
  const storefront = (doc.storefront ?? {}) as { business?: { ruc?: string; legalName?: string }; reviews?: { googleUrl?: string } };
  const seo = (doc.seo ?? {}) as { bingVerification?: string; googleVerification?: string; analyticsId?: string; tagManagerId?: string; merchantId?: string; indexing?: boolean };
  // El logo que sube la marca en Admin › Apariencia vive en el doc «appearance» y pisa al del doc «tenant».
  const brandLogo = ((doc.appearance ?? {}) as { brand?: { logo?: { type?: string; image?: string } } }).brand?.logo;
  const hasLogo = brandLogo ? brandLogo.type === "image" && !!(brandLogo.image || tenant.logo?.image) : tenant.logo?.type === "image" && !!tenant.logo.image;
  // Tiendas físicas publicadas (Admin › Tiendas físicas): cada una necesita su Perfil de Empresa en Google.
  const locales = publicLocales((doc.tenant ?? {}) as Pick<Tenant, "locales">);
  const tdoc = (doc.tenant ?? {}) as Partial<Pick<Tenant, "presence" | "locales" | "city" | "locale">>;
  const presence = presenceOf({ presence: tdoc.presence, locales: tdoc.locales, city: tdoc.city ?? "", locale: tdoc.locale ?? "es-PE" });
  const districts = deliveryDistricts(((doc.storefront ?? {}) as { checkout?: { deliveryRates?: Record<string, number | null> } }).checkout?.deliveryRates);
  const notif = (doc.notifications ?? {}) as { channels?: { telegram?: { recipients?: unknown[] } } };

  // Marcas lanzadas antes de Shopin (Squish) no tienen base_domain: sale del dominio que usa la tienda.
  // La marca demo no tiene dominio propio: su «demo» es su dirección en subcarpeta y no hay www (ni Google, ni pase a producción).
  const base = b.demo ? null : ((acct.data?.base_domain as string | null) ?? (b.domain ? b.domain.replace(/^(www|demo)\./, "") : null));
  const demoHost = b.demo ? `${b.demo.host}${b.demo.basePath}` : base ? `demo.${base}` : null;
  const wwwHost = base ? `www.${base}` : null;
  const brandHosts = new Set([demoHost, wwwHost, b.domain].filter(Boolean) as string[]);
  const cron = ((crons.data ?? []) as CronRow[]).find((c) => brandHosts.has(hostOf(c.url) ?? "") || c.jobname === `alertas-${b.slug}`) ?? null;
  // La demo recibe el cron en su subcarpeta: se prueba ahí, no en la raíz del dominio que la aloja.
  const cronHost = b.demo && cron ? demoHost : hostOf(cron?.url ?? null);
  const secretValue = typeof cronSecret.data === "string" ? cronSecret.data : null;

  const NO_DNS: DnsState = { www: null, demo: null, gscTxt: null, resendDkim: null, resendSpf: null };
  const [demo, www, accepted, dns] = await Promise.all([
    demoHost ? page(`https://${demoHost}/`) : null,
    wwwHost ? page(`https://${wwwHost}/`) : null,
    cronHost && secretValue ? cronAccepted(cronHost, secretValue) : Promise.resolve(null),
    base ? brandDns(base) : Promise.resolve(NO_DNS),
  ]);
  const showsBrand = (p: Page | null) => !!p?.ok && p.html.includes(b.name);
  const isComingSoon = (p: Page | null) => !!p?.ok && /class="soon/.test(p.html);
  const live = b.status === "active";
  // En producción de verdad: activa y www muestra la tienda (no «en construcción»). La demo ya no hace falta.
  const inProd = live && showsBrand(www) && !isComingSoon(www);
  const sentAt = (lastSent.data?.created_at as string | undefined) ?? null;
  const alertsOk = !!sentAt && Date.now() - Date.parse(sentAt) < 60 * 86_400_000;
  const gscByTag = isSet(seo.googleVerification);

  const st = (v: boolean | null | undefined): StepState => (v == null ? "unknown" : v ? "done" : "todo");
  const dnsSt = (v: boolean | null): StepState => (base ? st(v) : "todo");
  const manual = (id: string): Pick<Step, "state" | "manual" | "detail"> =>
    marks[id] ? { state: "done", manual: true, detail: `Marcado a mano el ${new Date(marks[id]).toLocaleDateString("es-PE", { timeZone: "America/Lima" })}` } : { state: "todo", manual: true };
  const B = base ?? "marca.com";
  const W = wwwHost ?? `www.${B}`;
  const DNS_PANEL = "En Namecheap: Domain List › Manage › Advanced DNS › Add New Record.";

  const phases: Phase[] = [
    {
      title: "Demo",
      steps: [
        { id: "brand", label: "Marca creada en la base con textos base", state: "done", who: "shopin" },
        {
          id: "presence",
          label: "Presencia comercial (online, física, showroom, a domicilio)",
          state: presence.set ? "done" : "todo",
          detail: presence.set ? `${MODE_LABEL[presence.mode]} · ${coverageText(presence, districts)}` : "Elígela en la tarjeta «Presencia comercial» de esta ficha: decide los datos para Google y los pasos de abajo",
          who: "shopin",
        },
        { id: "domain", label: "Dominio de la marca", state: st(!!base), detail: base ?? "Falta el dominio (ej. marca.com)", who: "alejandro" },
        {
          id: "demo",
          label: "Proyecto en Vercel con TENANT, dominios y DNS",
          state: inProd ? "done" : demoHost ? st(showsBrand(demo)) : "todo",
          detail: inProd
            ? `${wwwHost} muestra esta marca`
            : demoHost ? (showsBrand(demo) ? `${demoHost} muestra esta marca` : demo?.ok ? `${demoHost} responde pero no muestra esta marca: revisa TENANT` : `${demoHost} todavía no responde`) : undefined,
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
          state: cron ? (accepted == null && alertsOk ? "done" : st(accepted)) : "todo",
          detail:
            accepted === false
              ? "Vercel rechaza el secreto: pega el CRON_SECRET de abajo y haz Redeploy"
              : accepted == null && alertsOk
                ? `Los avisos salen bien (último el ${new Date(sentAt!).toLocaleDateString("es-PE", { timeZone: "America/Lima" })})`
                : accepted == null && cron ? "No se pudo comprobar (¿la demo ya responde?)" : undefined,
          who: "alejandro",
        },
        { id: "telegram", label: "Bot de Telegram propio y grupo vinculado", state: st((notif.channels?.telegram?.recipients?.length ?? 0) > 0), detail: "Admin › Notificaciones › Telegram", who: "alejandro" },
        {
          id: "meta-app",
          label: "Dominio y regreso de Instagram en la app de Meta",
          ...(b.ig?.status === "ok" ? { state: "done" as const, detail: "Instagram ya conectó: la app de Meta está bien" } : manual("meta-app")),
          who: "alejandro",
          how: [
            "developers.facebook.com/apps › Tienda Web sincronizada › Configuración de la app › Básica › Dominios de la app: agrega " + B + " y guarda.",
            `Casos de uso › Personalizar › Facebook Login for Business › Configuración › URI de redireccionamiento de OAuth válidos: agrega https://demo.${B}/api/instagram/callback y https://${W}/api/instagram/callback.`,
            "Meta no deja hacer esto por API: sin esto, «Conectar Instagram» de la marca falla.",
          ],
          link: { href: "https://developers.facebook.com/apps", label: "Abrir Meta for Developers" },
        },
        { id: "instagram", label: "Instagram conectado", state: st(b.ig?.status === "ok"), detail: b.ig ? `@${b.ig.username}` : "Admin › Instagram", who: "alejandro" },
        { id: "yape", label: "Yape y QR cargados", state: st(isSet(tenant.payments?.yape?.phone) && !!tenant.payments?.yape?.qr), detail: "Admin › Ajustes", who: "marca" },
        { id: "legal", label: "Razón social y RUC", state: st(isSet(storefront.business?.ruc) && isSet(storefront.business?.legalName)), detail: "Admin › Textos › Contacto y empresa", who: "marca" },
        { id: "logo", label: "Logo de la marca", state: st(hasLogo), detail: "Admin › Apariencia", who: "marca" },
      ],
    },
    {
      title: "DNS y correo",
      steps: [
        {
          id: "dns-demo",
          label: `Registro de ${demoHost ?? "demo.<dominio>"} hacia Vercel`,
          state: inProd && !dns.demo ? "optional" : dnsSt(dns.demo),
          detail: inProd && !dns.demo ? "Ya no hace falta: la tienda está en producción en www" : undefined,
          who: "alejandro",
          how: [
            `En Vercel › proyecto de la marca › Settings › Domains › Add: ${demoHost ?? "demo.<dominio>"}. Vercel te muestra el registro que pide.`,
            `${DNS_PANEL} Tipo CNAME, Host «demo», valor el que dio Vercel (ej. cname.vercel-dns.com).`,
          ],
          link: { href: "https://vercel.com/dashboard", label: "Abrir Vercel" },
        },
        {
          id: "dns-www",
          label: `Registros de ${W} y ${B} hacia Vercel`,
          state: dnsSt(dns.www),
          who: "alejandro",
          how: [
            `En Vercel › Settings › Domains agrega ${W} y ${B} (que ${B} redirija a ${W}).`,
            `${DNS_PANEL} CNAME con Host «www» y A con Host «@», con los valores que muestra Vercel.`,
            "Hasta pasar a producción, www muestra la página «en construcción».",
          ],
          link: { href: "https://vercel.com/dashboard", label: "Abrir Vercel" },
        },
        {
          id: "gsc-txt",
          label: "TXT de Google Search Console",
          state: !dns.gscTxt && gscByTag ? "optional" : dnsSt(dns.gscTxt),
          detail: dns.gscTxt ? undefined : gscByTag ? "No hace falta: Search Console ya está verificado con la etiqueta de Admin › SEO" : `Sin TXT «google-site-verification» en ${B}`,
          who: "alejandro",
          how: [
            `En Search Console › Agregar propiedad › tipo «Dominio» › escribe ${B}.`,
            `Google te da un TXT «google-site-verification=…». ${DNS_PANEL} Tipo TXT, Host «@», pega el valor.`,
            "Vuelve a Search Console y toca Verificar (puede tardar unos minutos en verse).",
          ],
          link: { href: "https://search.google.com/search-console", label: "Abrir Search Console" },
        },
        {
          id: "resend-dkim",
          label: "Resend: registro DKIM (resend._domainkey)",
          state: dns.resendDkim ? "done" : "optional",
          detail: dns.resendDkim ? undefined : "Opcional: solo para que los correos salgan con el dominio de la marca. Sin esto salen desde el remitente de la plataforma.",
          who: "alejandro",
          how: [
            `En Resend › Domains › Add Domain › ${B} (región us-east-1).`,
            `Resend lista los registros. ${DNS_PANEL} Copia el de «resend._domainkey» tal cual (tipo y valor).`,
            "En Resend toca Verify DNS Records.",
          ],
          link: { href: "https://resend.com/domains", label: "Abrir Resend" },
        },
        {
          id: "resend-send",
          label: "Resend: registros de envío (send)",
          state: dns.resendSpf ? "done" : "optional",
          detail: dns.resendSpf ? undefined : "Opcional, junto con el DKIM.",
          who: "alejandro",
          how: [
            `Los otros registros que pide Resend van con Host «send» (MX y TXT «v=spf1 include:amazonses.com ~all»).`,
            "En Namecheap el MX va en Advanced DNS › Mail Settings › Custom MX.",
            "Cuando Resend diga «Verified», los correos de la marca pueden salir desde su dominio.",
          ],
          link: { href: "https://resend.com/domains", label: "Abrir Resend" },
        },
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
        {
          id: "gsc",
          label: "Search Console verificado",
          state: dns.gscTxt || isSet(seo.googleVerification) ? "done" : dnsSt(dns.gscTxt),
          detail: dns.gscTxt
            ? "Verificado por DNS (TXT)"
            : isSet(seo.googleVerification)
              ? "Verificado con la etiqueta de Admin › SEO"
              : "Botón «Verificar Search Console automáticamente» abajo (sin DNS), o el TXT de «DNS y correo»",
          who: "alejandro",
        },
        {
          id: "gsc-sitemap",
          label: "Sitemap enviado en Search Console",
          ...manual("gsc-sitemap"),
          who: "alejandro",
          how: [
            "Con la marca en producción, el botón «Enviar sitemap a Search Console» lo hace solo.",
            `A mano: Search Console › Sitemaps › escribe «sitemap.xml» › Enviar. Recién cuando ${W} ya sea la tienda (después de pasar a producción).`,
          ],
          link: { href: "https://search.google.com/search-console/sitemaps", label: "Abrir Sitemaps" },
        },
        {
          id: "ga4",
          label: "Google Analytics (G-…)",
          state: st(isSet(seo.analyticsId)),
          who: "alejandro",
          how: [
            "Lo más rápido: botón «Crear Analytics automáticamente» abajo (propiedad, flujo, G-, secreto de compras y eventos clave).",
            "A mano: Analytics › Administrar › Crear › Propiedad: nombre de la marca, zona horaria Perú, moneda Sol peruano.",
            `Flujo de datos › Web › https://${W}. Copia el ID «G-…».`,
            "Pégalo en el admin de la marca › SEO › Avanzado › Google Analytics.",
          ],
          link: { href: "https://analytics.google.com/analytics/web/", label: "Abrir Analytics" },
        },
        {
          id: "mp",
          label: "Secreto de Measurement Protocol",
          state: st(!!secret.data),
          detail: "Para que las ventas pagadas lleguen a GA",
          who: "alejandro",
          how: ["Analytics › Administrar › Flujos de datos › el flujo web › Secretos de la API de Measurement Protocol › Crear.", "Pega el valor en Admin › SEO › Avanzado."],
        },
        {
          id: "gtm",
          label: "Google Tag Manager (GTM-…)",
          state: isSet(seo.tagManagerId) ? "done" : "optional",
          detail: isSet(seo.tagManagerId) ? undefined : "Opcional: con Analytics directo basta (las compras van desde el servidor). Úsalo solo si la marca pondrá píxeles o anuncios.",
          who: "alejandro",
          how: [
            `Tag Manager › Crear cuenta › contenedor Web con ${W}. Copia el «GTM-…» en Admin › SEO.`,
            "Dentro de GTM: Etiqueta de Google con el G-… y activador «Initialization - All Pages». Publica.",
            "No crees etiqueta de compra (purchase): la manda el servidor solo con el pago confirmado.",
          ],
          link: { href: "https://tagmanager.google.com/", label: "Abrir Tag Manager" },
        },
        {
          id: "ga-gsc",
          label: "Analytics enlazado con Search Console",
          ...manual("ga-gsc"),
          who: "alejandro",
          how: ["Analytics › Administrar › Vinculaciones de productos › Search Console › Vincular › elige la propiedad de dominio."],
        },
        {
          id: "ga-shopin",
          label: "ID de propiedad de GA en esta ficha",
          state: st(!!b.ga),
          who: "alejandro",
          how: [
            "Analytics › Administrar › Gestión de acceso a la cuenta › agrega shopin-analytics@shopin-516416.iam.gserviceaccount.com como Lector.",
            "El ID es el número que va después de la «p» en la URL de Analytics (no el G-…). Pégalo arriba en esta ficha.",
          ],
        },
        {
          id: "merchant",
          label: "Merchant Center y Customer Reviews",
          state: st(isSet(seo.merchantId) || !!marks.merchant),
          detail: marks.merchant && !isSet(seo.merchantId) ? "Subcuenta creada por Shopin. Falta Customer Reviews (Merchant ID en Admin › SEO › Avanzado)" : "Merchant ID en Admin › SEO › Avanzado",
          who: "alejandro",
          how: [
            "Botón «Crear Merchant Center» (abajo): crea la subcuenta de la marca en la cuenta avanzada de Shopin con negocio, sitio, envío, devoluciones, feed diario y listados gratis. Conviene verificar Search Console antes, para que el sitio quede reclamado.",
            "A mano en Merchant Center: activar Customer Reviews en la subcuenta y copiar su Merchant ID en Admin › SEO › Avanzado; enlazar Google Ads si la marca lo usa.",
            `Sin cuenta avanzada: crear la cuenta a mano, país Perú, sitio https://${W}, tarifa fija solo Perú, devoluciones /cambios-y-devoluciones y listados gratis.`,
          ],
          link: { href: "https://merchants.google.com/", label: "Abrir Merchant Center" },
        },
        {
          id: "gbp",
          label: presence.mode === "home" ? "Perfil de Empresa en Google (atención a domicilio)" : "Perfil de Empresa en Google (tiendas físicas)",
          ...(hasVenue(presence.mode) || presence.mode === "home" || locales.length
            ? manual("gbp")
            : { state: "optional" as const, detail: "Tienda solo online: no necesita Perfil de Empresa (se puede crear igual para salir en Maps sin dirección)" }),
          ...(locales.length && !marks.gbp ? { detail: `${locales.length} ${locales.length === 1 ? "local publicado" : "locales publicados"}: ${locales.map((l) => l.name).join(", ")}` } : {}),
          ...(!locales.length && hasVenue(presence.mode) && !marks.gbp ? { detail: "Primero la marca publica su local en Admin › Tiendas físicas (misma dirección y horario que el perfil)" } : {}),
          ...(presence.mode === "home" && !marks.gbp ? { detail: `Negocio de área de servicio: sin dirección pública, con zonas ${coverageText(presence, districts)}` } : {}),
          // La marca eligió la ficha de Maps de sus locales en Admin › Tiendas físicas › «Revisar mi ficha de Google»: el perfil existe y está publicado.
          ...(locales.length && !marks.gbp && locales.some((l) => l.placeId)
            ? locales.every((l) => l.placeId)
              ? { state: "done" as const, detail: `Ficha en Google Maps elegida por la marca: ${locales.map((l) => l.name).join(", ")}. La revisión de datos está en Admin › Tiendas físicas.` }
              : { detail: `Con ficha en Google Maps: ${locales.filter((l) => l.placeId).length} de ${locales.length} locales (faltan ${locales.filter((l) => !l.placeId).map((l) => l.name).join(", ")})` }
            : {}),
          who: "alejandro",
          how: [
            ...(presence.mode === "home"
              ? [`Atención a domicilio: en business.google.com › Agregar empresa responde «No» a «¿Tienes una ubicación que los clientes pueden visitar?» y agrega como zonas de servicio: ${presence.coverage === "districts" && districts.length ? districts.slice(0, 20).join(", ") : presence.city || presence.country}. Google oculta la dirección.`]
              : []),
            "business.google.com › Agregar empresa: el nombre de la marca tal cual, su categoría y «Sí, tengo una ubicación que los clientes pueden visitar» con la misma dirección que en Admin › Tiendas físicas. Un perfil por local.",
            "Verifica el perfil (Google elige: video del local, llamada o carta). Sin verificar no aparece en Maps.",
            `Sitio web: https://${W}${LOCALES_ROUTE}. Horario: el mismo del admin (en locales «solo con cita», el horario de citas).`,
            ...locales.filter((l) => l.mode !== "hours").map((l) => `${l.name} atiende con cita: en Editar perfil › Reservas, pega https://${W}${localPath(l, locales.length)} como vínculo de citas.`),
            "Cuando la ficha salga en Google Maps, copia su link en Admin › Tiendas físicas › Link de Google Maps: así «Cómo llegar» y las reseñas apuntan a la ficha.",
          ],
          link: { href: "https://business.google.com/", label: "Abrir Perfil de Empresa" },
        },
        {
          id: "gbp-reviews",
          label: "Link de reseñas de Google en Admin › Reseñas",
          ...(isSet(storefront.reviews?.googleUrl)
            ? { state: "done" as const, detail: "Textos › Reseñas › Link para pedir reseñas en Google" }
            : hasVenue(presence.mode) || presence.mode === "home" || locales.length || marks.gbp
              ? { state: "todo" as const, detail: "Busca la ficha de la marca con «Buscar en Google Maps» (abajo)" }
              : { state: "optional" as const, detail: "Solo si la marca tiene Perfil de Empresa en Google" }),
          who: "shopin",
          how: [
            "Necesita el Perfil de Empresa ya publicado en Google Maps (paso anterior).",
            "Abajo, en «Reseñas en Google», escribe el nombre de la marca como sale en Maps (con la ciudad si hay varios) y toca «Usar esta ficha» en la correcta.",
            "Shopin arma el link oficial de reseñas y lo pone en Textos › Reseñas: la marca ya puede pedir reseñas de Google por WhatsApp desde Admin › Reseñas.",
          ],
        },
        {
          id: "ads",
          label: "Google Ads (si la marca hará anuncios)",
          ...manual("ads"),
          who: "alejandro",
          how: [
            "Google Ads › crear cuenta en modo experto sin campaña. Copia el ID de etiqueta «AW-…».",
            "En GTM: Etiqueta de Google con el AW-… (Initialization - All Pages) y una etiqueta de conversión con el evento «purchase» (valor {{ecommerce.value}}, moneda PEN).",
            "Enlaza Ads con Analytics y con Merchant Center desde cada consola.",
          ],
          link: { href: "https://ads.google.com/", label: "Abrir Google Ads" },
        },
      ],
    },
    {
      title: "Bing (y ChatGPT, Copilot)",
      steps: [
        {
          id: "bing",
          label: "Bing Webmaster verificado",
          state: marks.bing ? "done" : "todo",
          detail: marks.bing ? undefined : isSet(seo.bingVerification) ? "Etiqueta puesta: falta que Bing la vea (vuelve a tocar el botón)" : "Botón «Configurar Bing automáticamente» abajo (usa la llave de Bing de Shopin › Planes › Enlaces)",
          who: "shopin",
          how: [
            "El botón agrega el sitio en Bing Webmaster con la cuenta de la plataforma, pone la etiqueta msvalidate.01 en la tienda y la verifica.",
            "A mano: bing.com/webmasters › Agregar sitio › Importar desde Google Search Console.",
          ],
          link: { href: "https://www.bing.com/webmasters", label: "Abrir Bing Webmaster" },
        },
        {
          id: "bing-sitemap",
          label: "Sitemap y páginas enviados a Bing",
          state: marks["bing-sitemap"] ? "done" : "todo",
          detail: marks["bing-sitemap"] ? undefined : "Con la marca en producción, el mismo botón envía el sitemap y todas las páginas",
          who: "shopin",
        },
        {
          id: "indexnow",
          label: "IndexNow: avisos automáticos de páginas nuevas o cambiadas",
          state: indexNowRow.data?.value && (indexNowRow.data.value as { at?: string }).at ? "done" : live ? "todo" : "optional",
          detail: (() => {
            const v = (indexNowRow.data?.value ?? null) as { at?: string; sent?: number; lastError?: string } | null;
            if (v?.lastError) return `Último error: ${v.lastError}`;
            if (v?.at) return `Último aviso ${new Date(v.at).toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "short", timeStyle: "short" })} (${v.sent ?? 0} páginas). Corre solo cada hora.`;
            return live ? "Corre solo cada hora en las marcas en producción" : "Empieza solo cuando la marca pase a producción";
          })(),
          who: "shopin",
        },
      ],
    },
  ];

  return { ready: true, baseDomain: base, demoHost, wwwHost, cron, hasCronSecret: !!secretValue, testOrders: orders.count ?? 0, phases, checkedAt };
}
