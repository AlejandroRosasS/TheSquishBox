import type { Line, Product, Variant } from "./types";
import { hasOptions } from "./catalog";
import { parseGaCookies } from "./gaMeasure";

/**
 * Google Analytics 4 por marca. El ID de medición se pone en Admin › SEO › Avanzado;
 * vacío o mal escrito = la tienda no carga nada. El admin nunca lo carga.
 */

/** Devuelve el ID limpio («G-XXXXXXX») o null si no tiene la forma de un ID de GA4. */
export function analyticsIdOf(raw: string | undefined | null): string | null {
  const id = (raw ?? "").trim().toUpperCase();
  return /^G-[A-Z0-9]{4,20}$/.test(id) ? id : null;
}

/** Devuelve el ID limpio de Google Tag Manager («GTM-XXXXXXX») o null si no tiene esa forma. */
export function tagManagerIdOf(raw: string | undefined | null): string | null {
  const id = (raw ?? "").trim().toUpperCase();
  return /^GTM-[A-Z0-9]{4,12}$/.test(id) ? id : null;
}

type Gtag = (cmd: "event", name: string, params: Record<string, unknown>) => void;

type TagWindow = { gtag?: Gtag; dataLayer?: unknown[]; __storeGtm?: boolean };

/**
 * Manda un evento a GA4 y/o a Google Tag Manager. No hace nada si la tienda no tiene ninguno
 * (ni en las vistas previas del admin). A GTM le llega en el formato de e-commerce de GA4
 * (`{ event, ecommerce }`), listo para usarlo con un activador «Evento personalizado».
 */
export function track(name: string, params: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  if (window.location.pathname.startsWith("/admin")) return;
  const w = window as unknown as TagWindow;
  try {
    if (typeof w.gtag === "function") w.gtag("event", name, params);
  } catch {}
  try {
    if (w.__storeGtm) {
      const { items, currency, value, ...rest } = params;
      const dl = (w.dataLayer = w.dataLayer || []);
      if (items) {
        dl.push({ ecommerce: null }); // Google pide limpiar el e-commerce anterior antes de cada evento.
        dl.push({ event: name, ecommerce: { currency, value, items, ...rest } });
      } else {
        dl.push({ event: name, ...params });
      }
    }
  } catch {}
}

/** Producto en el formato `items` de los eventos de e-commerce de GA4. */
export function gaItem(p: Product, v: Variant, qty: number, lines: Line[], index?: number) {
  return {
    item_id: p.id,
    item_name: p.name,
    item_category: lines.find((l) => l.id === p.line)?.name ?? (p.line || undefined),
    item_variant: hasOptions(p) ? v.label : undefined,
    price: v.price,
    quantity: qty,
    // Con campaña vigente: cuánto se descuenta por unidad respecto del precio regular.
    ...(v.listPrice != null && v.listPrice > v.price ? { discount: gaValue(v.listPrice - v.price) } : {}),
    ...(v.campaign ? { promotion_name: v.campaign.name } : {}),
    ...(index != null ? { index } : {}),
  };
}

/** Suma redondeada a céntimos (GA4 no necesita más precisión). */
export const gaValue = (n: number) => Math.round(n * 100) / 100;

/** «Vio su carrito»: en la página del carrito y al abrir el carrito lateral desde el ícono. */
export function trackViewCart(currency: string, cartLines: { product: Product; variant: Variant; qty: number; lineTotal: number }[], lines: Line[]) {
  track("view_cart", {
    currency,
    value: gaValue(cartLines.reduce((s, l) => s + l.lineTotal, 0)),
    items: cartLines.map((l, i) => gaItem(l.product, l.variant, l.qty, lines, i)),
  });
}

/**
 * Clic en un botón o link de WhatsApp. No es una venta: solo dice desde dónde escribieron.
 * `location`: lugar del botón (pie, contacto, confirmacion). `inquiry`: tipo de consulta según la página.
 */
export function trackWhatsApp(location: string, inquiry: string, extra?: { item_id?: string; item_name?: string }) {
  track("whatsapp_click", {
    link_location: location,
    inquiry_type: inquiry,
    page_path: typeof window === "undefined" ? undefined : window.location.pathname,
    ...extra,
  });
}

/**
 * Identificador anónimo del navegador en Google Analytics (cookie `_ga`) y la visita actual (cookie `_ga_<ID>`).
 * Se guarda con el pedido para que la compra, que se manda desde el servidor cuando el pago se confirma,
 * quede unida a la misma visita (y a su origen: Instagram, Google, anuncios…). No es un dato personal.
 * Devuelve null si el navegador no tiene las cookies (bloqueadas, o la tienda sin Analytics).
 */
export function gaVisit(measurementId?: string | null): { client_id: string; session_id?: string } | null {
  if (typeof document === "undefined") return null;
  return parseGaCookies(document.cookie, measurementId);
}

/** Identificadores del clic en un anuncio de Google que trae el link (gclid; gbraid/wbraid en iPhone). */
export type AdClick = { gclid?: string; gbraid?: string; wbraid?: string };
const AD_CLICK_KEY = "store.adClick";
/** Google Ads acepta conversiones hasta 90 días después del clic. */
const AD_CLICK_DAYS = 90;
const AD_ID = /^[A-Za-z0-9_-]{10,200}$/;

/**
 * Al entrar desde un anuncio de Google, guarda en el navegador el código del clic (viene en el link). Se manda con
 * el pedido para poder subir a Google Ads las ventas confirmadas aunque Analytics esté bloqueado. No es un dato personal.
 */
export function rememberAdClick(search: string): void {
  if (typeof window === "undefined") return;
  const q = new URLSearchParams(search);
  const click: AdClick = {};
  for (const k of ["gclid", "gbraid", "wbraid"] as const) {
    const v = q.get(k);
    if (v && AD_ID.test(v)) click[k] = v;
  }
  if (!Object.keys(click).length) return;
  try { localStorage.setItem(AD_CLICK_KEY, JSON.stringify({ ...click, t: Date.now() })); } catch {}
}

/** El último clic en un anuncio de este navegador, si fue hace menos de 90 días. */
export function adClick(): AdClick | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = JSON.parse(localStorage.getItem(AD_CLICK_KEY) ?? "null") as (AdClick & { t?: number }) | null;
    if (!raw || typeof raw.t !== "number" || Date.now() - raw.t > AD_CLICK_DAYS * 86_400_000) return null;
    const out: AdClick = {};
    for (const k of ["gclid", "gbraid", "wbraid"] as const) if (typeof raw[k] === "string" && AD_ID.test(raw[k]!)) out[k] = raw[k];
    return Object.keys(out).length ? out : null;
  } catch {
    return null;
  }
}
