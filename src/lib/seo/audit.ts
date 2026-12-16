/**
 * Puntaje SEO propio (0 a 100), calculado con los datos de la tienda: no rastrea HTML, porque el HTML lo
 * generamos nosotros. Funciona desde el día 1, aunque Google todavía no muestre la tienda.
 * Sin dependencias de servidor: lo usan el admin (navegador), Shopin y el informe por Telegram.
 */
import type { TenantBundle } from "@/tenants";
import { quoteOnly, visibleProducts } from "@/lib/catalog";
import { lineSeoKey, productSeo, publicLines, SEO_LIMITS } from "@/lib/seo";
import { googleCategoryOf } from "@/lib/googleShopping";
import { analyticsIdOf, tagManagerIdOf } from "@/lib/analytics";
import { plainText } from "@/lib/format";
import { deliveryDistricts, hasVenue, presenceOf, sellsOnline } from "@/lib/presence";
import { publicLocales } from "@/lib/locales";

export type CheckLevel = "error" | "warn" | "info";

export type AuditCheck = {
  /** Clave estable (para guardar Hecho / Descartar). */
  key: string;
  title: string;
  /** Peso en el puntaje y cuánto se cumple (0 a 1). */
  weight: number;
  ratio: number;
  level: CheckLevel;
  /** Hecho (con números), por qué importa y qué hacer. */
  fact: string;
  why: string;
  action: string;
  edit: { href: string; label: string };
  /** Productos o páginas afectados (los primeros). */
  items?: { name: string; href: string }[];
};

export type Audit = { score: number; checks: AuditCheck[]; passed: string[] };

const MIN_DESC = 50;
const HOME_DESC = { min: 70, max: SEO_LIMITS.description };

const productHref = (id: string) => `/admin/productos/${encodeURIComponent(id)}`;
const len = (s: string | undefined) => plainText(s ?? "").trim().length;

/**
 * Arma los chequeos. `connected`: la tienda ya está conectada a Search Console (null = no se sabe).
 * `homeSpeed`: puntaje de PageSpeed del inicio en celular (null = todavía no se midió).
 */
export function seoAudit(bundle: TenantBundle, connected: boolean | null = null, homeSpeed: number | null = null): Audit {
  const { seo, tenant, catalog } = bundle;
  const products = visibleProducts(catalog);
  const sellable = products.filter((p) => !quoteOnly(p));
  const lines = publicLines(catalog);
  const all: (AuditCheck & { ok: boolean; pass: string })[] = [];
  const add = (c: Omit<AuditCheck, "ratio" | "level"> & { ratio: number; level?: CheckLevel; pass: string }) => {
    const ratio = Math.max(0, Math.min(1, c.ratio));
    all.push({ ...c, ratio, level: c.level ?? (ratio < 0.5 ? "error" : "warn"), ok: ratio >= 0.999 });
  };
  const share = (ok: number, total: number) => (total ? ok / total : 1);

  add({
    key: "indexing",
    title: "Tu tienda está oculta para Google",
    weight: 15,
    ratio: seo.indexing ? 1 : 0,
    level: "error",
    fact: "La opción «Mostrar en Google» está apagada.",
    why: "Mientras esté apagada, Google no muestra ninguna página de tu tienda.",
    action: "Préndela en SEO › Avanzado cuando la tienda esté lista.",
    edit: { href: "/admin/seo#seo-adv", label: "Ir a Avanzado" },
    pass: "Google puede mostrar tu tienda",
  });

  add({
    key: "domain",
    title: "Tu tienda no tiene dominio propio",
    weight: 5,
    ratio: tenant.domain ? 1 : 0,
    level: "error",
    fact: "La marca todavía no tiene dominio.",
    why: "Google necesita links completos y estables para guardar tus páginas.",
    action: "Pide a Shopin conectar tu dominio.",
    edit: { href: "/admin/ajustes", label: "Ir a Ajustes" },
    pass: "Dominio propio",
  });

  const title = plainText(seo.siteTitle).trim();
  const titleOk = title.length >= 15 && title.length <= SEO_LIMITS.title;
  add({
    key: "home-title",
    title: !title ? "Tu página de inicio no tiene título" : title.length > SEO_LIMITS.title ? "El título de tu inicio es muy largo" : "El título de tu inicio es muy corto",
    weight: 8,
    ratio: titleOk ? 1 : title ? 0.5 : 0,
    fact: `El título tiene ${title.length} letras.`,
    why: `Es lo primero que se lee en Google. Ideal: entre 15 y ${SEO_LIMITS.title} letras, con lo que vendes y tu ciudad (por ejemplo, «Cajas de regalo en Lima | ${tenant.name}»).`,
    action: "Escribe un título que diga qué vendes y dónde.",
    edit: { href: "/admin/seo#seo-gen", label: "Ir a Página de inicio" },
    pass: "Título del inicio",
  });

  const d = len(seo.description);
  const dOk = d >= HOME_DESC.min && d <= HOME_DESC.max;
  add({
    key: "home-desc",
    title: !d ? "Tu inicio no tiene descripción para Google" : d > HOME_DESC.max ? "La descripción de tu inicio es muy larga" : "La descripción de tu inicio es muy corta",
    weight: 8,
    ratio: dOk ? 1 : d ? 0.5 : 0,
    fact: `La descripción tiene ${d} letras.`,
    why: `Google la muestra debajo del título. Ideal: entre ${HOME_DESC.min} y ${HOME_DESC.max} letras que inviten a entrar.`,
    action: "Cuenta qué vendes, para quién y cómo se pide (delivery, Yape).",
    edit: { href: "/admin/seo#seo-gen", label: "Ir a Página de inicio" },
    pass: "Descripción del inicio",
  });

  add({
    key: "share-image",
    title: "Falta la imagen al compartir",
    weight: 4,
    ratio: seo.shareImage ? 1 : 0,
    level: "warn",
    fact: "No hay imagen para cuando compartes el link.",
    why: "En WhatsApp, Instagram y Facebook tu link se ve sin foto y recibe menos clics.",
    action: "Sube una foto horizontal de tus productos.",
    edit: { href: "/admin/seo#seo-share", label: "Ir a Imagen al compartir" },
    pass: "Imagen al compartir",
  });

  if (homeSpeed !== null) {
    add({
      key: "speed",
      title: homeSpeed < 50 ? "Tu inicio carga lento en celular" : "Tu inicio puede cargar más rápido en celular",
      weight: 8,
      ratio: homeSpeed >= 90 ? 1 : homeSpeed / 100,
      level: homeSpeed < 50 ? "error" : "warn",
      fact: `PageSpeed le da ${homeSpeed} de 100 en celular.`,
      why: "Google premia las páginas rápidas, y quien entra desde Instagram se va si la tienda tarda.",
      action: "Mira qué arreglar en Velocidad en celular, más abajo.",
      edit: { href: "/admin/seo/mejorar#velocidad", label: "Ver velocidad" },
      pass: "Inicio rápido en celular",
    });
  }

  // Presencia comercial (Shopin): local publicado si recibe clientes, zonas si entrega, ciudad en el inicio.
  const presence = presenceOf(tenant);
  if (hasVenue(presence.mode)) {
    const locs = publicLocales(tenant).length;
    add({
      key: "venue",
      title: "Tu local no aparece en la tienda",
      weight: 8,
      ratio: locs ? 1 : 0,
      level: "error",
      fact: "Tu marca recibe clientes, pero no hay ningún local publicado con dirección.",
      why: "Google Maps y las búsquedas «cerca de mí» necesitan tu dirección y tu horario en la web, iguales a los de tu Perfil de Empresa.",
      action: "Publica tu local con dirección, horario y foto en Tiendas físicas.",
      edit: { href: "/admin/locales", label: "Ir a Tiendas físicas" },
      pass: "Local publicado",
    });
  }
  if (sellsOnline(presence.mode) && presence.coverage === "districts") {
    const n = deliveryDistricts(bundle.storefront.checkout?.deliveryRates).length;
    add({
      key: "coverage",
      title: "No dices a qué distritos llegas",
      weight: 4,
      ratio: n ? 1 : 0,
      level: "warn",
      fact: "No hay distritos de delivery activos.",
      why: "Google usa tus zonas de entrega para mostrarte a quien busca desde ahí.",
      action: "Activa los distritos a los que entregas en Ajustes › Delivery.",
      edit: { href: "/admin/ajustes#delivery", label: "Ir a Delivery" },
      pass: "Zonas de entrega",
    });
  }
  const city = presence.city.trim();
  if (city && presence.coverage !== "country") {
    const norm = (x: string) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
    const inHome = norm(`${seo.siteTitle ?? ""} ${seo.description ?? ""}`).includes(norm(city));
    add({
      key: "home-city",
      title: `Tu inicio no menciona ${city}`,
      weight: 4,
      ratio: inHome ? 1 : 0,
      level: "warn",
      fact: `Ni el título ni la descripción de tu inicio dicen «${city}».`,
      why: "Muchas búsquedas llevan la ciudad («… en Lima»). Si no la dices, Google duda de dónde eres.",
      action: `Agrega «${city}» al título o a la descripción de tu inicio.`,
      edit: { href: "/admin/seo#seo-gen", label: "Ir a Página de inicio" },
      pass: `Menciona ${city}`,
    });
  }

  if (connected !== null) {
    add({
      key: "search-console",
      title: "Tu tienda no está conectada a Search Console",
      weight: 5,
      ratio: connected ? 1 : 0,
      level: "warn",
      fact: "Todavía no recibimos datos de Google para tu tienda.",
      why: "Sin Search Console no sabemos por qué búsquedas te encuentran.",
      action: "Pide a Shopin conectarla (es un paso único).",
      edit: { href: "/admin/seo/google", label: "Ver Resumen de Google" },
      pass: "Conectada a Search Console",
    });
  }

  const gaOn = Boolean(analyticsIdOf(seo.analyticsId) || tagManagerIdOf(seo.tagManagerId));
  add({
    key: "analytics",
    title: "Google Analytics no está conectado",
    weight: 5,
    ratio: gaOn ? 1 : 0,
    level: "warn",
    fact: "No hay ID de Google Analytics ni de Tag Manager.",
    why: "Sin Analytics no sabes cuántas visitas de Google terminan en compra.",
    action: "Pega el ID «G-…» en SEO › Avanzado.",
    edit: { href: "/admin/seo#seo-adv", label: "Ir a Avanzado" },
    pass: "Google Analytics",
  });

  const shortDesc = products.filter((p) => len(productSeo(seo, p).description) < MIN_DESC);
  add({
    key: "product-desc",
    title: "Productos con descripción muy corta",
    weight: 15,
    ratio: share(products.length - shortDesc.length, products.length),
    fact: `${shortDesc.length} de ${products.length} productos tienen menos de ${MIN_DESC} letras de descripción.`,
    why: "Google entiende de qué trata un producto por su texto. Con una frase no sabe para qué búsquedas mostrarlo.",
    action: "Cuenta qué trae, medidas, para quién es y para qué ocasión. Usa las palabras con las que te buscan.",
    edit: { href: shortDesc[0] ? productHref(shortDesc[0].id) : "/admin/productos", label: "Ir a editar" },
    items: shortDesc.slice(0, 8).map((p) => ({ name: p.name, href: productHref(p.id) })),
    pass: "Descripciones de productos",
  });

  const seen = new Map<string, number>();
  for (const p of products) {
    const k = plainText(productSeo(seo, p).description).trim().toLowerCase();
    if (k.length >= MIN_DESC) seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  const dup = products.filter((p) => (seen.get(plainText(productSeo(seo, p).description).trim().toLowerCase()) ?? 0) > 1);
  add({
    key: "product-dup",
    title: "Productos con la misma descripción",
    weight: 5,
    ratio: share(products.length - dup.length, products.length),
    level: "warn",
    fact: `${dup.length} productos repiten la descripción de otro.`,
    why: "Google muestra solo una de las páginas repetidas y esconde las demás.",
    action: "Escribe una descripción distinta para cada producto.",
    edit: { href: dup[0] ? productHref(dup[0].id) : "/admin/productos", label: "Ir a editar" },
    items: dup.slice(0, 8).map((p) => ({ name: p.name, href: productHref(p.id) })),
    pass: "Descripciones únicas",
  });

  const onePhoto = products.filter((p) => p.images.length < 2);
  add({
    key: "product-photos",
    title: "Productos con una sola foto",
    weight: 8,
    ratio: share(products.length - onePhoto.length, products.length),
    level: "warn",
    fact: `${onePhoto.length} de ${products.length} productos tienen menos de 2 fotos.`,
    why: "Con más fotos (otro ángulo, en uso) Google Imágenes y Shopping te muestran más y la gente confía más.",
    action: "Agrega al menos 2 fotos por producto.",
    edit: { href: onePhoto[0] ? productHref(onePhoto[0].id) : "/admin/productos", label: "Ir a editar" },
    items: onePhoto.slice(0, 8).map((p) => ({ name: p.name, href: productHref(p.id) })),
    pass: "Fotos de productos",
  });

  const noCat = sellable.filter((p) => !googleCategoryOf(bundle, p));
  add({
    key: "google-category",
    title: "Productos sin categoría de Google",
    weight: 5,
    ratio: share(sellable.length - noCat.length, sellable.length),
    level: "info",
    fact: `${noCat.length} de ${sellable.length} productos no tienen categoría de Google.`,
    why: "Con la categoría correcta, Google Shopping te muestra en las búsquedas adecuadas.",
    action: "Elige la categoría de cada línea en SEO › Google Shopping.",
    edit: { href: "/admin/seo#seo-gs", label: "Ir a Google Shopping" },
    items: noCat.slice(0, 8).map((p) => ({ name: p.name, href: "/admin/seo#seo-gs" })),
    pass: "Categorías de Google",
  });

  const refPrice = sellable.filter((p) => p.variants.some((v) => v.priceIsReference));
  add({
    key: "price-reference",
    title: "Productos con precio referencial",
    weight: 5,
    ratio: share(sellable.length - refPrice.length, sellable.length),
    fact: `${refPrice.length} productos tienen precio referencial.`,
    why: "Google no muestra precios «referenciales» en Shopping y no los envía al feed.",
    action: "Pon el precio real.",
    edit: { href: refPrice[0] ? productHref(refPrice[0].id) : "/admin/productos", label: "Ir a editar" },
    items: refPrice.slice(0, 8).map((p) => ({ name: p.name, href: productHref(p.id) })),
    pass: "Precios reales",
  });

  const lineNoDesc = lines.filter((l) => len(seo.pages[lineSeoKey(l.id)]?.description) < MIN_DESC);
  add({
    key: "line-desc",
    title: "Líneas sin descripción para Google",
    weight: 8,
    ratio: share(lines.length - lineNoDesc.length, lines.length),
    level: "warn",
    fact: `${lineNoDesc.length} de ${lines.length} páginas de línea no tienen descripción.`,
    why: "Cada línea tiene su propia página en Google (por ejemplo, «Cajas de regalo»). Sin texto compite peor.",
    action: "Escribe 1 o 2 frases por línea con las palabras con las que te buscan.",
    edit: { href: "/admin/seo#seo-pages", label: "Ir a Otras páginas" },
    items: lineNoDesc.slice(0, 8).map((l) => ({ name: l.name, href: "/admin/seo#seo-pages" })),
    pass: "Descripciones de líneas",
  });

  const shop = len(seo.pages.tienda?.description);
  add({
    key: "shop-desc",
    title: "La página «Tienda» no tiene descripción",
    weight: 4,
    ratio: shop >= MIN_DESC ? 1 : 0,
    level: "info",
    fact: "La página con todos tus productos usa la descripción general.",
    why: "Una descripción propia ayuda a que Google la muestre en búsquedas de catálogo.",
    action: "Escribe una descripción para la página Tienda.",
    edit: { href: "/admin/seo#seo-pages", label: "Ir a Otras páginas" },
    pass: "Descripción de la Tienda",
  });

  const total = all.reduce((s, c) => s + c.weight, 0) || 1;
  const got = all.reduce((s, c) => s + c.weight * c.ratio, 0);
  const order: Record<CheckLevel, number> = { error: 0, warn: 1, info: 2 };
  const checks = all
    .filter((c) => !c.ok)
    .sort((a, b) => order[a.level] - order[b.level] || b.weight * (1 - b.ratio) - a.weight * (1 - a.ratio))
    .map((c): AuditCheck => ({ key: c.key, title: c.title, weight: c.weight, ratio: c.ratio, level: c.level, fact: c.fact, why: c.why, action: c.action, edit: c.edit, items: c.items }));
  return { score: Math.round((got / total) * 100), checks, passed: all.filter((c) => c.ok).map((c) => c.pass) };
}

export const scoreLabel = (n: number) => (n >= 85 ? "Muy bien" : n >= 70 ? "Bien" : n >= 50 ? "Regular" : "Necesita trabajo");
export const scoreTone = (n: number) => (n >= 85 ? "ok" : n >= 70 ? "ok" : n >= 50 ? "warn" : "err");
