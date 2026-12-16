/**
 * Autoridad: enlaces de otras webs hacia la tienda y presencia fuera de la web. Sin dependencias de servidor.
 * - Checklist «Fuera de tu web»: todos los planes (estado en seo_recos con clave off:<id>).
 * - Bing Webmaster Tools: referencia gratis (Pro). Bing ve menos enlaces que Google: sirve para ver la tendencia.
 * - DataForSEO: datos completos, pago por uso (Deluxe, activable por marca en Shopin), con incluidas por mes,
 *   tarifa de exceso y tope de gasto (platform_settings 'links').
 */
import type { PresenceMode } from "@/lib/presence";
import { hasVenue } from "@/lib/presence";

export type LinksSettings = {
  /** Costo estimado de una medición en DataForSEO (US$), para el tope; el real sale de la respuesta. */
  usdPerCheck: number;
  /** Mediciones incluidas al mes por marca (la automática mensual cuenta como una). */
  includedPerMonth: number;
  /** Tarifa por medición extra (S/, con IGV), se suma al próximo cobro del plan. */
  overagePen: number;
  /** Tope de gasto en DataForSEO por marca y mes (US$): al llegar, no se mide más ese mes. */
  capUsd: number;
};

export const DEFAULT_LINKS: LinksSettings = { usdPerCheck: 0.06, includedPerMonth: 2, overagePen: 3, capUsd: 1 };

const num = (v: unknown, d: number, min: number, max: number) => {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() !== "" ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};

export function linksSettingsFrom(raw: unknown): LinksSettings {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_LINKS;
  return {
    usdPerCheck: num(r.usdPerCheck, d.usdPerCheck, 0, 10),
    includedPerMonth: Math.round(num(r.includedPerMonth, d.includedPerMonth, 0, 100)),
    overagePen: num(r.overagePen, d.overagePen, 0, 1000),
    capUsd: num(r.capUsd, d.capUsd, 0, 1000),
  };
}

export type LinkTop = { domain?: string; url?: string; backlinks?: number; count?: number; rank?: number; first_seen?: string | null };

export type LinkRow = {
  id: number;
  source: "bing" | "dataforseo";
  checked_at: string;
  backlinks: number | null;
  referring_domains: number | null;
  rank: number | null;
  spam_score: number | null;
  new_domains: number | null;
  lost_domains: number | null;
  top: LinkTop[];
  error: string | null;
};

export type UsageRow = { at: string; kind: "auto" | "included" | "extra"; cost_usd: number; fee_pen: number; billed_at: string | null };

/** Uso del mes en curso (hora de Lima). */
export function monthUsage(rows: UsageRow[], month: string) {
  const mine = rows.filter((u) => u.at.slice(0, 7) === month);
  return {
    count: mine.length,
    costUsd: mine.reduce((s, u) => s + Number(u.cost_usd || 0), 0),
    extras: mine.filter((u) => u.kind === "extra").length,
    feePen: mine.reduce((s, u) => s + Number(u.fee_pen || 0), 0),
  };
}

/** Pasos para que otras webs hablen de la marca y la enlacen. Dependen de cómo opera (presencia comercial). */
export type OffSiteStep = { id: string; title: string; why: string; how: string; href?: string };

export function offSiteSteps(mode: PresenceMode, instagram: string | null): OffSiteStep[] {
  const steps: OffSiteStep[] = [
    {
      id: "ig-bio",
      title: "Pon el link de tu tienda en Instagram, TikTok y WhatsApp Business",
      why: "Es tu primer enlace y el que más visitas trae. Google también ve que la marca y la web son la misma.",
      how: `En Instagram: Editar perfil › Enlaces${instagram ? ` (@${instagram})` : ""}. En WhatsApp Business: Herramientas › Perfil de empresa › Sitio web.`,
    },
    {
      id: "facebook",
      title: "Crea o completa tu página de Facebook con el link",
      why: "Google la muestra al buscar tu marca y suma una señal de que eres un negocio real.",
      how: "En la página: Información › Sitio web. Usa el mismo nombre, teléfono y ciudad que en tu web.",
    },
    ...(hasVenue(mode) || mode === "home"
      ? [{
          id: "gbp",
          title: "Ten tu Perfil de Empresa en Google verificado",
          why: "Es lo que sale en Google Maps y en «cerca de mí». Las reseñas de ahí pesan mucho.",
          how: mode === "home" ? "Como negocio de área de servicio: sin dirección pública y con tus distritos." : "Con la misma dirección y horario que tu página de locales.",
          href: "https://business.google.com/",
        }]
      : []),
    {
      id: "bing",
      title: "Agrega tu tienda a Bing Webmaster Tools",
      why: "Bing alimenta a ChatGPT, Copilot y DuckDuckGo. Se importa desde Search Console en un minuto.",
      how: "bing.com/webmasters › Agregar sitio › Importar desde Google Search Console.",
      href: "https://www.bing.com/webmasters",
    },
    {
      id: "directories",
      title: "Regístrate en 3 directorios o guías de tu rubro y ciudad",
      why: "Cada directorio serio es un enlace y una mención con tu nombre, ciudad y teléfono.",
      how: "Busca en Google «[lo que vendes] en [tu ciudad]» y anótate en las guías que salen arriba. Usa siempre los mismos datos.",
    },
    {
      id: "partners",
      title: "Pide a proveedores, aliados y clientes empresa que te enlacen",
      why: "Un enlace desde una web relacionada vale más que muchos de webs al azar.",
      how: "Ofrece una foto o un texto corto para su sección de aliados, clientes o dónde comprar.",
    },
    {
      id: "press",
      title: "Busca una nota en un blog, medio local o con creadores de contenido",
      why: "Una mención en un medio con link es lo que más sube la autoridad.",
      how: "Cuenta algo noticioso (lanzamiento, campaña, historia de la marca) y pide que pongan el link a tu web, no solo a Instagram.",
    },
    {
      id: "reviews",
      title: "Pide reseñas a tus clientes",
      why: "Las reseñas en Google y en tu tienda dan confianza y Google las muestra con estrellas.",
      how: "Tu tienda ya pide reseña después de cada entrega. Comparte también el link de tu Perfil de Empresa, si lo tienes.",
    },
  ];
  return steps;
}

export const fmtUsd = (n: number) => `US$ ${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
