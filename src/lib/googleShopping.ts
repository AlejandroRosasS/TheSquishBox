import type { TenantBundle } from "@/tenants";
import type { GoogleCategory, Product, Variant } from "./types";
import { asset } from "./assets";
import { hasOptions, isSoldOut, minQty, unitsLeft, visibleProducts } from "./catalog";
import { policiesOf } from "./policies";
import { productPath, productSeo } from "./seo";
import { xmlText } from "./googleTaxonomy";

/**
 * Datos para Google Shopping que comparten el JSON-LD de cada producto y el feed de Merchant Center
 * (/feeds/google.xml). Todo sale de la marca: sirve para cualquier tenant.
 */

/**
 * Costo de envío que se le informa a Google: una sola tarifa para todo el país (Merchant Center no admite zonas en Perú).
 * La de Textos › Envíos y cambios o, en 0, la MÁS ALTA de los distritos activos con precio fijo (Google pide no informar
 * menos de lo que cobra el checkout). null = no hay ninguna tarifa fija: no se informa envío.
 */
export function googleShippingRate(bundle: TenantBundle): number | null {
  const p = policiesOf(bundle.storefront);
  if (p.googleShippingRate > 0) return p.googleShippingRate;
  const rates = Object.values(bundle.storefront.checkout.deliveryRates).filter((r): r is number => typeof r === "number" && r >= 0);
  return rates.length ? Math.max(...rates) : null;
}

/** Categoría de Google del producto: la suya propia o, si no tiene, la de su línea. */
export function googleCategoryOf(bundle: TenantBundle, p: Product): GoogleCategory | undefined {
  const g = bundle.seo.googleCategories;
  const own = g?.products?.[p.id];
  if (own?.id) return own;
  const line = g?.lines?.[p.line];
  return line?.id ? line : undefined;
}

/** Tipo de producto (clasificación propia de la marca): el nombre de su línea. */
export function productTypeOf(bundle: TenantBundle, p: Product): string | undefined {
  return bundle.catalog.lines.find((l) => l.id === p.line)?.name || p.line || undefined;
}

/** Sku de cada opción para Google (el mismo en el JSON-LD y en el feed). Sin opciones = el id del producto. */
export const googleItemId = (p: Product, v: Variant) => (hasOptions(p) ? `${p.id}-${v.id}` : p.id);

/** Link a la página del producto con una opción ya elegida (la página la preselecciona con `?opcion=`). */
export const variantPath = (p: Product, v: Variant) => `${productPath(p)}?opcion=${encodeURIComponent(v.id)}`;

/** ¿La opción se puede comprar? (igual que la página: stock suficiente para el pedido mínimo). */
export const variantAvailable = (p: Product, v: Variant) => !isSoldOut(p) && unitsLeft(p, v) >= minQty(p);

/** Precio de campaña vigente de una opción: precio regular (tachado), precio de oferta y fechas. */
export function saleOf(v: Variant): { regular: number; sale: number; startsAt?: string; endsAt: string } | null {
  if (v.listPrice == null || v.listPrice <= v.price || !v.campaign) return null;
  return { regular: v.listPrice, sale: v.price, startsAt: v.campaign.startsAt, endsAt: v.campaign.endsAt };
}

const money = (n: number, currency: string) => `${n.toFixed(2)} ${currency}`;

/**
 * Feed de productos para Merchant Center (RSS 2.0 con el espacio de nombres `g:` de Google).
 * Una fila por opción (con `item_group_id` cuando el producto tiene opciones), con los mismos ids y precios que el
 * JSON-LD y la página. Fuera: borradores y opciones con precio de referencia (Google exige el precio real).
 * `origin`: https://dominio-de-la-marca. `listed` = false: feed vacío (tienda aún no lanzada o sin indexar).
 */
export function googleFeedXml(bundle: TenantBundle, origin: string, listed: boolean): string {
  const { tenant, seo } = bundle;
  const country = tenant.locale.split("-")[1] ?? "";
  const pol = policiesOf(bundle.storefront);
  const ship = googleShippingRate(bundle);
  const abs = (path: string) => (/^https?:\/\//.test(path) ? path : `${origin}${path.startsWith("/") ? "" : "/"}${path}`);
  const img = (src: string) => abs(asset(tenant.slug, src));
  const tag = (name: string, value: string | undefined) => (value ? `<g:${name}>${xmlText(value)}</g:${name}>` : "");

  const items: string[] = [];
  for (const p of listed ? visibleProducts(bundle.catalog) : []) {
    const meta = productSeo(seo, p);
    const options = hasOptions(p);
    const category = googleCategoryOf(bundle, p);
    const type = productTypeOf(bundle, p);
    for (const v of p.variants) {
      if (v.priceIsReference) continue;
      const photos = v.image ? [v.image, ...p.images.filter((i) => i !== v.image)] : p.images;
      if (!photos.length) continue; // Google exige foto.
      const sale = saleOf(v);
      const fields = [
        tag("id", googleItemId(p, v)),
        tag("title", options ? `${meta.title} – ${v.label}` : meta.title),
        tag("description", meta.description || meta.title),
        tag("link", abs(options ? variantPath(p, v) : productPath(p))),
        tag("image_link", img(photos[0])),
        ...photos.slice(1, 11).map((src) => tag("additional_image_link", img(src))),
        tag("availability", variantAvailable(p, v) ? "in_stock" : "out_of_stock"),
        tag("price", money(sale ? sale.regular : v.price, tenant.currency)),
        ...(sale
          ? [tag("sale_price", money(sale.sale, tenant.currency)), sale.startsAt ? tag("sale_price_effective_date", `${sale.startsAt}/${sale.endsAt}`) : ""]
          : []),
        tag("condition", "new"),
        tag("brand", tenant.name),
        // Productos propios o hechos a mano: sin código de barras (GTIN) ni código de fabricante (MPN). No se inventan.
        tag("identifier_exists", "no"),
        tag("google_product_category", category?.id),
        tag("product_type", type),
        options ? tag("item_group_id", p.id) : "",
        tag("custom_label_0", type),
        tag("custom_label_1", v.campaign?.name),
        ship != null && country
          ? `<g:shipping><g:country>${xmlText(country)}</g:country><g:price>${money(ship, tenant.currency)}</g:price><g:min_transit_time>${pol.transitDaysMin}</g:min_transit_time><g:max_transit_time>${pol.transitDaysMax}</g:max_transit_time></g:shipping>`
          : "",
        tag("min_handling_time", String(pol.handlingDaysMin)),
        tag("max_handling_time", String(pol.handlingDaysMax)),
      ].filter(Boolean);
      items.push(`<item>${fields.join("")}</item>`);
    }
  }
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:g="http://base.google.com/ns/1.0">
<channel>
<title>${xmlText(tenant.name)}</title>
<link>${xmlText(origin)}</link>
<description>${xmlText(`Productos de ${tenant.name} para Google Merchant Center`)}</description>
${items.join("\n")}
</channel>
</rss>
`;
}
