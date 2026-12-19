import type { TenantBundle } from "@/tenants";
import type { Line, Product, Variant } from "./types";
import { asset } from "./assets";
import { hasOptions, quoteOnly, visibleProducts } from "./catalog";
import { googleCategoryOf, googleItemId, googlePhotos, googleShippingRate, productTypeOf, saleOf, variantAvailable, variantPath } from "./googleShopping";
import { taxonomyUrl } from "./googleTaxonomy";
import { businessOf, isPlaceholder, isShown, LEGAL_ROUTES } from "./legal";
import { absoluteUrl, linePath, lineSeo, productPath, productSeo } from "./seo";
import { policiesOf, returnFeesOf, type ReturnFeeKind } from "./policies";
import { closuresLd, directionsUrl, fullAddress, localPath, openingHoursLd, publicLocales, type Local } from "./locales";
import { areaServedLd, deliveryDistricts, presenceOf, sellsOnline } from "./presence";

/** Zonas que atiende la marca (Shopin › Presencia comercial + distritos de delivery). */
const areaServed = (bundle: TenantBundle) => areaServedLd(presenceOf(bundle.tenant), deliveryDistricts(bundle.storefront.checkout?.deliveryRates));

/**
 * Datos estructurados (schema.org, JSON-LD) para Google. Todo sale del tenant: sirven para cualquier marca.
 * Sin dominio público (ni el de la marca ni el de Vercel) no se generan: Google exige URLs absolutas.
 */
type Ld = Record<string, unknown>;

const price = (n: number) => n.toFixed(2);

function abs(bundle: TenantBundle, path: string) {
  return absoluteUrl(bundle.tenant.domain, path);
}

function images(bundle: TenantBundle, list: string[]): string[] {
  return list.map((src) => abs(bundle, asset(bundle.tenant.slug, src))).filter((u): u is string => !!u);
}

/** Google Merchant Center solo acepta addressRegion en estos países; en el resto (ej. Perú) marca «Invalid region» y no muestra el producto. */
const REGION_COUNTRIES = new Set(["US", "AU", "JP"]);

const days = (min: number, max: number): Ld => ({ "@type": "QuantitativeValue", minValue: min, maxValue: max, unitCode: "DAY" });

/**
 * Envío de la oferta (Google: shippingDetails). Merchant Center no admite zonas dentro de Perú: va UNA tarifa para el país.
 * Google pide que no sea menor que la del checkout (si no es exacta, sobreestimar), así que se usa la que la marca puso en
 * Ajustes › Entregas y cambios o, si está en 0, la MÁS ALTA de los distritos activos con precio fijo. Sin ninguna, no se publica.
 */
export function shippingLd(bundle: TenantBundle): Ld | undefined {
  const { tenant, storefront } = bundle;
  const rate = googleShippingRate(bundle);
  if (rate == null) return undefined;
  const p = policiesOf(storefront);
  const country = tenant.locale.split("-")[1];
  return {
    "@type": "OfferShippingDetails",
    shippingRate: { "@type": "MonetaryAmount", value: price(rate), currency: tenant.currency },
    shippingDestination: { "@type": "DefinedRegion", addressCountry: country, ...(p.shipRegion && REGION_COUNTRIES.has(country) ? { addressRegion: [p.shipRegion] } : {}) },
    deliveryTime: { "@type": "ShippingDeliveryTime", handlingTime: days(p.handlingDaysMin, p.handlingDaysMax), transitTime: days(p.transitDaysMin, p.transitDaysMax) },
  };
}

const FEES = {
  free: "https://schema.org/FreeReturn",
  customer: "https://schema.org/ReturnFeesCustomerResponsibility",
  fixed: "https://schema.org/ReturnShippingFees",
} as const;

/** Costo de un tipo de cambio para Google: el tipo y, solo si la marca cobra una tarifa fija, el monto. */
function feesLd(bundle: TenantBundle, kind: ReturnFeeKind, amount: number, prefix: "return" | "customerRemorseReturn" | "itemDefectReturn"): Ld {
  const feesKey = prefix === "return" ? "returnFees" : `${prefix}Fees`;
  return {
    [feesKey]: FEES[kind],
    ...(kind === "fixed" ? { [`${prefix}ShippingFeesAmount`]: { "@type": "MonetaryAmount", value: price(amount), currency: bundle.tenant.currency } } : {}),
  };
}

/**
 * Política de cambios (Google: hasMerchantReturnPolicy), con el link a la página Cambios y devoluciones.
 * Sale de Admin › Ajustes › Entregas y cambios. Va igual en la tienda (OnlineStore) y en cada oferta.
 * - `returnFees` siempre va (Google lo marca como faltante si no está). Es el costo por defecto.
 * - Cambios por fallas: `itemDefectReturnFees` (puede ser gratis aunque el resto lo pague el cliente).
 * - Cambios por arrepentimiento: `customerRemorseReturnFees`, solo si la marca los acepta. Schema.org no tiene un valor
 *   para «no acepta arrepentimiento»: con «Solo por fallas» el costo por defecto = el de fallas, y la página enlazada lo aclara.
 * - Los montos (`…ShippingFeesAmount`) solo van con una tarifa fija mayor que 0 (Google lo pide así).
 */
export function returnPolicyLd(bundle: TenantBundle): Ld {
  const { tenant, storefront } = bundle;
  const p = policiesOf(storefront);
  const country = tenant.locale.split("-")[1];
  const link = abs(bundle, LEGAL_ROUTES.returns);
  if (!p.returnsAccepted || p.returnDays < 1)
    return { "@type": "MerchantReturnPolicy", applicableCountry: country, returnPolicyCategory: "https://schema.org/MerchantReturnNotPermitted", merchantReturnLink: link };
  const fees = returnFeesOf(p);
  return {
    "@type": "MerchantReturnPolicy",
    applicableCountry: country,
    returnPolicyCountry: country,
    returnPolicyCategory: "https://schema.org/MerchantReturnFiniteReturnWindow",
    merchantReturnDays: p.returnDays,
    returnMethod: "https://schema.org/ReturnByMail",
    ...feesLd(bundle, p.returnsOnlyDefects ? fees.defect : fees.remorse, p.returnShippingFee, "return"),
    ...(p.returnsOnlyDefects ? {} : feesLd(bundle, fees.remorse, p.returnShippingFee, "customerRemorseReturn")),
    ...feesLd(bundle, fees.defect, p.returnShippingFee, "itemDefectReturn"),
    merchantReturnLink: link,
  };
}

/**
 * Oferta de una opción: el precio es el mismo que muestra la página y cobra el checkout (Google exige que coincidan).
 * Con campaña vigente: precio de oferta + precio regular tachado (StrikethroughPrice) y las fechas de la campaña.
 */
function offerLd(bundle: TenantBundle, p: Product, v: Variant, url: string): Ld {
  const { tenant } = bundle;
  const sale = saleOf(v);
  return {
    "@type": "Offer",
    priceCurrency: tenant.currency,
    price: price(v.price),
    ...(sale
      ? {
          priceSpecification: [{ "@type": "UnitPriceSpecification", priceType: "https://schema.org/StrikethroughPrice", price: price(sale.regular), priceCurrency: tenant.currency }],
          validFrom: sale.startsAt,
          priceValidUntil: sale.endsAt.slice(0, 10),
        }
      : {}),
    availability: variantAvailable(p, v) ? "https://schema.org/InStock" : "https://schema.org/OutOfStock",
    itemCondition: "https://schema.org/NewCondition",
    url,
    seller: { "@type": "Organization", name: tenant.name },
    shippingDetails: shippingLd(bundle),
    hasMerchantReturnPolicy: returnPolicyLd(bundle),
  };
}

/** Categoría de Google (CategoryCode de la taxonomía oficial) y el tipo de producto propio (la línea). */
function categoryLd(bundle: TenantBundle, p: Product): Ld {
  const g = googleCategoryOf(bundle, p);
  const type = productTypeOf(bundle, p);
  const list = [
    ...(g ? [{ "@type": "CategoryCode", inCodeSet: taxonomyUrl("en-US"), codeValue: g.id }] : []),
    ...(type ? [type] : []),
  ];
  return list.length ? { category: list.length === 1 ? list[0] : list } : {};
}

/**
 * Producto para Google. Sin opciones: Product + Offer. Con opciones: ProductGroup con un Product + Offer por opción
 * (Google no acepta AggregateOffer en las fichas de comerciante). Cada opción tiene su sku (`<producto>-<opción>`)
 * y su link con la opción preseleccionada; el link canónico sigue siendo el del producto.
 */
export function productLd(bundle: TenantBundle, p: Product): Ld | null {
  const { tenant, seo } = bundle;
  const url = abs(bundle, productPath(p));
  if (!url || !p.variants.length) return null;
  const meta = productSeo(seo, p);
  const description = meta.description || p.description;
  const brand = { "@type": "Brand", name: tenant.name };
  const ld: Ld = quoteOnly(p)
    ? serviceLd(bundle, p, url, description)
    : !hasOptions(p)
    ? {
        "@context": "https://schema.org",
        "@type": "Product",
        "@id": `${url}#product`,
        name: p.name,
        description,
        sku: p.id,
        image: images(bundle, googlePhotos(bundle, p)),
        url,
        brand,
        ...categoryLd(bundle, p),
        offers: offerLd(bundle, p, p.variants[0], url),
        ...reviewLd(bundle, p),
      }
    : {
        "@context": "https://schema.org",
        "@type": "ProductGroup",
        "@id": `${url}#product`,
        name: p.name,
        description,
        productGroupID: p.id,
        image: images(bundle, googlePhotos(bundle, p)),
        url,
        brand,
        ...categoryLd(bundle, p),
        hasVariant: p.variants.map((v) => {
          const vurl = abs(bundle, variantPath(p, v)) ?? url;
          return {
            "@type": "Product",
            sku: googleItemId(p, v),
            name: `${p.name} – ${v.label}`,
            description,
            image: images(bundle, googlePhotos(bundle, p, v)),
            brand,
            offers: offerLd(bundle, p, v, vurl),
          };
        }),
        ...reviewLd(bundle, p),
      };
  const crumbs = breadcrumbLd(bundle, p);
  const { "@context": _ctx, ...node } = ld;
  void _ctx;
  const out: Ld = crumbs ? { "@context": "https://schema.org", "@graph": [node, crumbs] } : ld;
  return JSON.parse(JSON.stringify(out)) as Ld; // quita los campos vacíos (ej. sin envío publicado)
}

/**
 * Producto que solo se cotiza: Service (sin oferta, Google no acepta Product sin precio).
 * Con «Desde S/ X», una oferta con precio mínimo (PriceSpecification minPrice).
 */
function serviceLd(bundle: TenantBundle, p: Product, url: string, description: string): Ld {
  const { tenant } = bundle;
  const home = abs(bundle, "/");
  return {
    "@context": "https://schema.org",
    "@type": "Service",
    "@id": `${url}#product`,
    name: p.name,
    description,
    image: images(bundle, googlePhotos(bundle, p)),
    url,
    provider: home ? { "@id": `${home}#store` } : { "@type": "Organization", name: tenant.name },
    areaServed: areaServed(bundle),
    ...(p.priceFrom && p.priceFrom > 0
      ? { offers: { "@type": "Offer", url, priceCurrency: tenant.currency, priceSpecification: { "@type": "PriceSpecification", minPrice: price(p.priceFrom), priceCurrency: tenant.currency } } }
      : {}),
  };
}

/** Migas para Google (BreadcrumbList): Inicio › Tienda › Línea › Producto. Sin «@context»: va dentro de un @graph. */
function breadcrumbLd(bundle: TenantBundle, p?: Product, l?: Line): Ld | null {
  const line = l ?? bundle.catalog.lines.find((x) => x.id === p?.line);
  const steps: [string, string][] = [["Inicio", "/"], ["Tienda", "/tienda"]];
  if (line) steps.push([line.name, linePath(line)]);
  if (p) steps.push([p.name, productPath(p)]);
  const items = steps.map(([name, path], i) => ({ "@type": "ListItem", position: i + 1, name, item: abs(bundle, path) }));
  return items.every((i) => i.item) ? { "@type": "BreadcrumbList", itemListElement: items } : null;
}

/** Página de una línea: CollectionPage con la lista de sus productos (solo links) y las migas. */
export function lineLd(bundle: TenantBundle, l: Line): Ld | null {
  const url = abs(bundle, linePath(l));
  if (!url) return null;
  const meta = lineSeo(bundle, l);
  const products = visibleProducts(bundle.catalog).filter((p) => p.line === l.id);
  const page: Ld = {
    "@type": "CollectionPage",
    "@id": `${url}#page`,
    url,
    name: meta.title,
    description: meta.description || undefined,
    isPartOf: abs(bundle, "/") ? { "@id": `${abs(bundle, "/")}#store` } : undefined,
    mainEntity: { "@type": "ItemList", itemListElement: products.map((p, i) => ({ "@type": "ListItem", position: i + 1, name: p.name, url: abs(bundle, productPath(p)) })) },
  };
  const crumbs = breadcrumbLd(bundle, undefined, l);
  return JSON.parse(JSON.stringify({ "@context": "https://schema.org", "@graph": crumbs ? [page, crumbs] : [page] })) as Ld;
}

/**
 * Estrellas para Google: solo con reseñas APROBADAS de clientes reales (link único por compra).
 * Sin reseñas no se manda nada (el producto sigue siendo válido). Se mandan las 5 más nuevas.
 */
function reviewLd(bundle: TenantBundle, p: Product): Ld {
  const mine = (bundle.reviews ?? []).filter((r) => r.productId === p.id);
  if (!p.rating || !mine.length) return {};
  return {
    aggregateRating: { "@type": "AggregateRating", ratingValue: p.rating.avg.toFixed(1), reviewCount: p.rating.count, bestRating: 5, worstRating: 1 },
    review: mine.slice(0, 5).map((r) => ({
      "@type": "Review",
      reviewRating: { "@type": "Rating", ratingValue: r.rating, bestRating: 5, worstRating: 1 },
      author: { "@type": "Person", name: r.author },
      datePublished: r.createdAt.slice(0, 10),
      ...(r.body ? { reviewBody: r.body } : {}),
    })),
  };
}

/** OnlineStore de la portada: nombre, logo, redes y los datos de contacto que la marca muestra. */
export function storeLd(bundle: TenantBundle): Ld | null {
  const { tenant, storefront, seo } = bundle;
  const url = abs(bundle, "/");
  if (!url) return null;
  const b = businessOf(tenant, storefront);
  const real = (v: string | undefined) => (isPlaceholder(v) ? undefined : v);
  const logo = tenant.logo.type === "image" && tenant.logo.image ? abs(bundle, asset(tenant.slug, tenant.logo.image)) : undefined;
  const share = seo.shareImage ? images(bundle, [seo.shareImage])[0] : undefined;
  const instagram = real(tenant.instagram) && isShown(b, "instagram") ? `https://www.instagram.com/${tenant.instagram}/` : undefined;
  const address = isShown(b, "address") ? real(b.address) : undefined;
  const country = tenant.locale.split("-")[1];
  // Solo online, online y física, o a domicilio: OnlineStore con sus zonas. Solo local o showroom: la marca
  // (Organization); cada local va aparte como Store con su dirección y horario (localesLd).
  const online = sellsOnline(presenceOf(tenant).mode);
  const ld: Ld = {
    "@context": "https://schema.org",
    "@type": online ? "OnlineStore" : "Organization",
    "@id": `${url}#store`,
    name: tenant.name,
    url,
    description: seo.description || tenant.tagline,
    logo,
    image: share ?? logo,
    sameAs: instagram ? [instagram] : undefined,
    legalName: real(b.legalName),
    taxID: real(b.ruc),
    telephone: isShown(b, "phone") ? real(b.phone) : undefined,
    email: isShown(b, "email") ? real(b.email) : undefined,
    address: address ? { "@type": "PostalAddress", streetAddress: address, addressLocality: real(tenant.city), addressCountry: country } : undefined,
    currenciesAccepted: online ? tenant.currency : undefined,
    areaServed: online ? areaServed(bundle) : undefined,
    // Política de cambios de toda la tienda (Google la muestra en el panel de la marca y la usa si un producto no trae la suya).
    hasMerchantReturnPolicy: returnPolicyLd(bundle),
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: tenant.name,
      // Solo links (ListItem), sin nodos Product: Google lee cualquier Product como ficha de producto y exige
      // offers/review/aggregateRating. El Product completo (con precio) vive en la página de cada producto.
      itemListElement: visibleProducts(bundle.catalog).map((p, i) => ({ "@type": "ListItem", position: i + 1, name: p.name, url: abs(bundle, productPath(p)) })),
    },
  };
  return JSON.parse(JSON.stringify(ld)) as Ld; // quita los campos vacíos
}

/**
 * Locales (tiendas físicas): un nodo Store por local, ligado a la tienda online de la portada.
 * Un local «solo con cita» no manda horario (Google lo leería como «abierto»).
 */
export function localesLd(bundle: TenantBundle, only?: Local): Ld | null {
  const { tenant } = bundle;
  const home = abs(bundle, "/");
  if (!home) return null;
  const all = publicLocales(tenant);
  const list = only ? all.filter((l) => l.id === only.id) : all;
  if (!list.length) return null;
  const country = tenant.locale.split("-")[1] || "PE";
  const nodes = list.map((l) => {
    const url = abs(bundle, localPath(l, all.length));
    const withHours = l.mode !== "appointment";
    return {
      "@type": "Store",
      "@id": `${url}#local`,
      name: l.name.toLowerCase().includes(tenant.name.toLowerCase()) ? l.name : `${tenant.name} · ${l.name}`,
      url,
      image: l.photos.length ? images(bundle, l.photos) : undefined,
      telephone: l.phone || l.whatsapp || undefined,
      address: { "@type": "PostalAddress", streetAddress: l.address, addressLocality: l.district || undefined, addressRegion: l.city || undefined, addressCountry: country },
      geo: l.lat !== undefined && l.lng !== undefined ? { "@type": "GeoCoordinates", latitude: l.lat, longitude: l.lng } : undefined,
      hasMap: l.mapsUrl || directionsUrl(l),
      description: l.mode === "appointment" ? `Atención solo con cita en ${fullAddress(l)}.` : undefined,
      openingHoursSpecification: withHours ? openingHoursLd(l.hours) : undefined,
      specialOpeningHoursSpecification: withHours && l.closures.length ? closuresLd(l.closures) : undefined,
      currenciesAccepted: tenant.currency,
      parentOrganization: { "@id": `${home}#store` },
    };
  });
  const ld: Ld = nodes.length === 1 ? { "@context": "https://schema.org", ...nodes[0] } : { "@context": "https://schema.org", "@graph": nodes };
  return JSON.parse(JSON.stringify(ld)) as Ld;
}

/** JSON listo para <script type="application/ld+json"> (sin "</script>" que corte el HTML). */
export function ldJson(data: Ld): string {
  return JSON.stringify(data).replace(/</g, "\\u003c");
}
