import { templateBundle } from "@/tenants";

/**
 * Alta de una marca nueva desde Shopin: arma sus documentos publicados (tenant, storefront, seo, settings)
 * a partir de la plantilla de src/tenants/_template con los datos del formulario. Lo que no se da queda como
 * placeholder visible (entre corchetes o con XX), nunca inventado.
 */

export type NewBrandInput = {
  slug: string;
  name: string;
  baseDomain: string;
  instagram: string;
  whatsapp: string;
  tagline: string;
  primary: string;
  accent: string;
};

export const SLUG_RE = /^[a-z][a-z0-9-]{1,30}$/;
const RESERVED = new Set(["admin", "api", "shopin", "www", "demo", "template", "shared", "nueva"]);
const HEX_RE = /^#[0-9a-fA-F]{6}$/;
const DOMAIN_RE = /^[a-z0-9-]+(\.[a-z0-9-]+)+$/;

/** «https://www.Marca.com/» → «marca.com». */
export function normalizeDomain(raw: string): string {
  return raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "").replace(/^(www|demo)\./, "");
}

/** «967746145» o «+51 967 746 145» → «+51 967 746 145». Si no se reconoce, queda como lo escribieron. */
export function normalizeWhatsapp(raw: string): string {
  const d = raw.replace(/\D/g, "").replace(/^51(?=9\d{8}$)/, "");
  return /^9\d{8}$/.test(d) ? `+51 ${d.slice(0, 3)} ${d.slice(3, 6)} ${d.slice(6)}` : raw.trim();
}

export function validateNewBrand(i: NewBrandInput): string | null {
  if (!SLUG_RE.test(i.slug)) return "El identificador va en minúsculas, sin espacios ni tildes, de 2 a 31 letras (ej.: «bloom»).";
  if (RESERVED.has(i.slug)) return `«${i.slug}» está reservado: elige otro identificador.`;
  if (!i.name.trim() || i.name.trim().length > 60) return "Falta el nombre de la marca (hasta 60 letras).";
  if (i.baseDomain && !DOMAIN_RE.test(i.baseDomain)) return "El dominio va sin https ni www, por ejemplo «marca.com».";
  if (i.instagram && !/^[A-Za-z0-9._]{1,30}$/.test(i.instagram)) return "El usuario de Instagram va sin @ ni enlace.";
  if (!HEX_RE.test(i.primary) || !HEX_RE.test(i.accent)) return "Los colores van en formato #RRGGBB.";
  return null;
}

/** Texto que se lee bien sobre un color: oscuro sobre colores claros, claro sobre oscuros. */
function onColor(hex: string): string {
  const [r, g, b] = [1, 3, 5].map((k) => parseInt(hex.slice(k, k + 2), 16) / 255);
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  return lum > 0.6 ? "#1F1F1F" : "#FCFAF6";
}

/** El logo con letras: primera palabra arriba en mayúsculas y el resto abajo («THE BLOOM / Studio»). */
function logoLines(name: string) {
  const words = name.trim().split(/\s+/);
  if (words.length === 1) return [{ text: words[0], color: "#FFFFFF" }];
  const top = words.length > 2 ? words.slice(0, 2).join(" ") : words[0];
  const rest = words.slice(top.split(" ").length).join(" ");
  return [
    { text: top.toUpperCase(), color: "#FFFFFF" },
    { text: rest, color: "#E6E1D6" },
  ];
}

export function newBrandDocs(i: NewBrandInput, today: string) {
  const base = templateBundle(i.slug);
  const name = i.name.trim();
  const tagline = i.tagline.trim();
  const whatsapp = i.whatsapp.trim() ? normalizeWhatsapp(i.whatsapp) : base.tenant.whatsapp;
  const original = base.tenant.palettes.original;

  const { lines, products, ...catalogExtras } = base.catalog;
  void lines;
  void products;

  const tenant = {
    ...base.tenant,
    slug: i.slug,
    name,
    instagram: i.instagram || base.tenant.instagram,
    whatsapp,
    tagline: tagline || base.tenant.tagline,
    domain: i.baseDomain ? `demo.${i.baseDomain}` : base.tenant.domain,
    logo: { type: "css" as const, lines: logoLines(name), background: i.primary },
    brandColors: { ...base.tenant.brandColors, ink: i.primary, gold: i.accent },
    palettes: { original: { ...original, primary: i.primary, onPrimary: onColor(i.primary), accent: i.accent } },
    defaultPalette: "original",
    notes: `Marca creada desde Shopin el ${today}. Lo que está entre corchetes o con XX es placeholder.`,
    catalogExtras,
  };

  const storefront = {
    ...base.storefront,
    _note: `Textos de ${name} creados desde la plantilla el ${today}. Se editan en Admin › Textos.`,
    hero: { ...base.storefront.hero, eyebrow: name },
    business: { ...base.storefront.business, phone: whatsapp },
  };

  const seo = {
    ...base.seo,
    _note: "SEO de la tienda. Se edita desde Admin › SEO.",
    siteTitle: tagline ? `${name} · ${tagline}` : name,
    titleTemplate: `%s · ${name}`,
    description: tagline ? `${tagline}. Lima, Perú.` : base.seo.description,
    indexing: false,
  };

  const settings = {
    deliveryRates: base.storefront.checkout.deliveryRates,
    deliveryRatesAreExample: false,
  };

  return { tenant, storefront, seo, settings };
}

/** Variables del proyecto de Vercel de la marca, en el formato que acepta «Import .env». */
export function vercelEnv(opts: { slug: string; host: string | null; supabaseUrl: string; publishableKey: string; cronSecret: string | null }) {
  const site = opts.host ? `https://${opts.host}` : "https://<dominio>";
  return [
    `TENANT=${opts.slug}`,
    `NEXT_PUBLIC_SUPABASE_URL=${opts.supabaseUrl}`,
    `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=${opts.publishableKey}`,
    "SUPABASE_SECRET_KEY=<compartida del team, o igual que en thesquishbox>",
    "META_APP_ID=<compartida del team, o igual que en thesquishbox>",
    "META_APP_SECRET=<compartida del team, o igual que en thesquishbox>",
    "META_CONFIG_ID=<compartida del team, o igual que en thesquishbox>",
    `INSTAGRAM_REDIRECT_URI=${site}/api/instagram/callback`,
    `SITE_URL=${site}`,
    `CRON_SECRET=${opts.cronSecret ?? "<toca «Mostrar secreto» en Shopin>"}`,
    "TELEGRAM_BOT_TOKEN=<token del bot nuevo de esta marca (@BotFather)>",
    "RESEND_API_KEY=<compartida del team, o igual que en thesquishbox>",
    "ALERTS_FROM_EMAIL=<compartida del team, o igual que en thesquishbox>",
    "NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY=<compartida del team>",
  ].join("\n");
}
