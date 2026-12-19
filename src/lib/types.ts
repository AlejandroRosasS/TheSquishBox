import type { LocalesConfig } from "./locales";

export type PaletteTokens = {
  name: string;
  bg: string;
  surface: string;
  primary: string;
  onPrimary: string;
  accent: string;
  text: string;
  text2: string;
  border: string;
};

export type Tenant = {
  slug: string;
  name: string;
  instagram: string;
  city: string;
  tagline: string;
  motto: string;
  domain: string;
  whatsapp: string;
  currency: string;
  locale: string;
  fonts: { display: string; body: string; googleFontsUrl?: string };
  /** Subtítulo debajo del nombre en el menú del panel (se edita en Admin › Apariencia). */
  panelSubtitle?: string;
  /** Ícono de la pestaña del navegador y de Google (cuadrado). Sin él se usa el logo con imagen. */
  favicon?: string;
  /** Fondo de la franja del logo (cabecera de la tienda). Vacío = el «Fondo» de la paleta. */
  headerBg?: string;
  /** Letras e íconos de esa franja. Vacío = el «Texto» de la paleta. */
  headerText?: string;
  /** Íconos de esa franja (menú del celular, buscar, carrito). Vacío = igual que headerText. */
  headerIcons?: string;
  logo: {
    /** "image": se muestra con su forma propia (redonda, cuadrada o alargada), sin recortarla. */
    type: "css" | "image";
    lines?: { text: string; color: string }[];
    background?: string;
    image?: string;
  };
  brandColors: Record<string, string>;
  defaultPalette: string;
  palettes: Record<string, PaletteTokens>;
  highlights: string[];
  /**
   * Página de pedido especial de la marca. `form`: "party" = formulario de cotización (/fiesta);
   * "contact" = formulario en la página Contacto (/contacto) con motivo y mensaje; /fiesta redirige ahí. Sin `form` = "party".
   */
  customOrder: { enabled: boolean; label: string; description: string; adminLabel?: string; adminShort?: string; form?: "party" | "contact" };
  payments: {
    provider: string;
    methods: string[];
    /** Yape manual: el cliente yapea a este número (o QR) y manda la captura por WhatsApp. */
    yape?: { phone: string; holder?: string; qr?: string };
  };
  fulfillment: { delivery: string; pickup: string };
  salesChannels: string[];
  notes?: string;
  /** Páginas a medida prendidas por la marca (ver src/lib/customPages.ts), por clave de módulo. */
  customPages?: Record<string, { enabled: boolean; label: string; path: string; /** Datos públicos del módulo (sin costos), los publica su panel. */ data?: unknown }>;
  /** Locales (tiendas físicas) de la marca: se editan en Admin › Tiendas físicas (ver src/lib/locales.ts). */
  locales?: Partial<LocalesConfig>;
  /** Presencia comercial (online, física, showroom, a domicilio): se elige en Shopin (ver src/lib/presence.ts). */
  presence?: { mode?: string; country?: string; city?: string; coverage?: string; areas?: string[] };
};

export type Variant = {
  id: string;
  label: string;
  price: number;
  priceIsReference: boolean;
  stock: number;
  /** Id de la variante en la base de datos (cuando la tienda lee de Supabase). */
  dbId?: string;
  /** Foto opcional de esta opción (una de las fotos del producto). */
  image?: string;
  /** Con una campaña vigente: `price` es el de oferta y este el regular (se muestra tachado). */
  listPrice?: number;
  /** Campaña vigente que da el precio de oferta. */
  /** `left`: unidades que quedan a precio de oferta (solo si la campaña tiene tope para esta opción). */
  campaign?: { id: string; name: string; startsAt?: string; endsAt: string; left?: number };
};

/**
 * Campaña de oferta: entre `startsAt` y `endsAt` (ISO) las opciones listadas se venden a su precio de campaña.
 * `prices`: {"<id del producto>": {"<id de la opción>": 59}}. Se editan en Admin › Productos › Precios.
 * `limits` (opcional, mismo formato): máximo de unidades que se venden a ese precio; luego vuelve el regular.
 * `left` (solo en la tienda): unidades que quedan de cada opción con tope.
 */
export type Campaign = {
  id: string;
  name: string;
  startsAt: string;
  endsAt: string;
  prices: Record<string, Record<string, number>>;
  limits?: Record<string, Record<string, number>>;
  left?: Record<string, Record<string, number>>;
};

/**
 * simple: un solo precio (exactamente 1 variante, varias fotos).
 * options: el cliente elige una opción y cada una tiene su precio (2 o más variantes, sin tope).
 */
export type ProductKind = "simple" | "options";

/**
 * Video de un producto. Va "pegado" a una de sus fotos (`poster`, que debe estar en `images`):
 * la tienda muestra esa foto con un botón de play y el video carga recién al tocarlo.
 * Así la portada sigue siendo una foto (Google Shopping la exige) y la página no se vuelve pesada.
 */
export type ProductVideo = { src: string; poster: string };

export type Product = {
  id: string;
  name: string;
  line: string;
  badge?: string;
  status: "published" | "sold_out" | "draft";
  /** simple = 1 variante; options = 2 o más. Si falta se deduce de variants.length. */
  kind?: ProductKind;
  /** Pregunta del selector de opciones; si falta se usa storefront.product.variantQuestion. */
  optionsLabel?: string;
  description: string;
  variants: Variant[];
  images: string[];
  /** Videos (MP4) sobre algunas fotos. Solo con Supabase; sin videos, no viene. */
  videos?: ProductVideo[];
  /** false = se vende sin contar unidades (siempre disponible salvo que se marque agotado). */
  trackStock?: boolean;
  /** Pedido mínimo por línea del carrito (unidades de una misma opción). Si falta, 1. */
  minQty?: number;
  /** Promedio y cantidad de reseñas APROBADAS (solo con Supabase). Sin reseñas, no viene. */
  rating?: { avg: number; count: number };
  /** Id en la base (uuid), solo con Supabase. */
  dbId?: string;
  /** Direcciones anteriores (/p/<vieja>): redirigen a la actual. */
  oldSlugs?: string[];
  /**
   * Último cambio importante de la página del producto (ISO): texto, fotos, precio, disponibilidad o SEO.
   * Va como `lastmod` en el sitemap. Solo con Supabase; sin fecha confiable, no viene.
   */
  updatedAt?: string;
  /**
   * Cómo se vende (combinables): buy = carrito; quote = «Pedir cotización» (sin precio fijo);
   * book = «Reservar una cita» en la agenda `bookAgenda` (Admin › Citas).
   * Si falta, solo «buy». Ver canBuy/canQuote en catalog.ts.
   */
  saleModes?: SaleMode[];
  /** Precio orientativo «Desde S/ X» de un producto que se cotiza (sin él dice «A cotizar»). */
  priceFrom?: number;
  /** Descripción larga por secciones («Qué incluye», «Cómo trabajamos»…). Líneas que empiezan con «- » son lista. */
  sections?: ProductSection[];
  /** Preguntas propias del formulario de cotización (máx. 5). */
  quoteQuestions?: string[];
  /** Agenda donde se reserva (modo «book»). */
  bookAgenda?: string;
  /**
   * Datos que se piden al agregar al carrito (p. ej. «¿Para niño o niña?»). La respuesta viaja con la línea
   * del pedido y sale en Pedidos y en los avisos. Máx. MAX_BUY_QUESTIONS.
   */
  buyQuestions?: BuyQuestion[];
};

/**
 * Pregunta al comprar. `options` con 2 o más = el cliente elige una; vacío = escribe la respuesta.
 * `id` no cambia al editar el texto: es lo que el carrito y la base usan para unir pregunta y respuesta.
 */
export type BuyQuestion = { id: string; label: string; options: string[]; required: boolean };
/** Respuestas de una línea del pedido, ya con el texto de la pregunta (así quedan aunque luego se edite). */
export type LineDetail = { q: string; a: string };

export type SaleMode = "buy" | "quote" | "book";
export type ProductSection = { title: string; body: string };

export type Line = { id: string; name: string; order: number };

export type Catalog = {
  pricesNote?: string;
  lines: Line[];
  products: Product[];
  collectibleModels?: {
    note: string;
    items: { name: string; size?: string; image: string }[];
  };
  tips?: string[];
  benefits?: string[];
};

export type Link = { label: string; href: string };

/** Círculo de Inicio (tipo historia de IG). `icon`: clave de la librería de figuras (src/components/Figures.tsx). `bg`/`fg`: colores propios (vacío = los de la marca). `image`: foto propia en vez de figura (se recorta en círculo). */
export type Highlight = Link & { icon?: string; bg?: string; fg?: string; image?: string };

/** Tipo de caja del pedido para fiestas. price = precio referencial por caja (0 = a cotizar). */
export type PartyBox = { name: string; sizes: { name: string; price: number }[] };
/** `imageMobile`: foto distinta para celular (opcional; si no hay, se usa `image` con otro encuadre). */
type Img = { image: string; imageMobile?: string; alt: string };

/** Textos e imágenes de la tienda pública (lo que en los mockups estaba escrito a mano). */
/** `hidden`: datos que no se muestran en Contacto ni en el pie (ver BUSINESS_TOGGLES). Razón social y RUC siempre se ven. */
export type Business = { legalName: string; ruc: string; address: string; email: string; phone: string; hours: string; hidden?: string[] };
export type LegalPageKey = "terms" | "returns" | "shipping" | "privacy";
export type LegalDoc = { title: string; lead: string; sections: { title: string; text: string }[] };

/** Una novedad de Inicio. `until` (AAAA-MM-DD, hora de Lima) = se muestra hasta ese día inclusive; sin fecha no vence. */
export type NewsItem = {
  id: string;
  image: string;
  alt: string;
  caption: string;
  href: string;
  until?: string;
  /** Post de Instagram del que salió (ig_posts.id). */
  igPostId?: string;
  reel?: boolean;
};

export type Storefront = {
  brand: {
    ink: string;
    emphasis: string;
    highlights: { bg: string; fg: string }[];
  };
  announce: string;
  nav: Link[];
  hero: Img & {
    eyebrow: string;
    title: string;
    lead: string;
    primaryCta: Link;
    secondaryCta: Link;
  };
  highlights: Highlight[];
  tiles: (Img & { eyebrow: string; title: string; href: string })[];
  featured: { eyebrow: string; title: string; productIds: string[]; viewAll: string; viewAllMobile: string };
  partyBand: Img & { eyebrow: string; title: string; lead: string; steps: string[]; cta: string };
  inside: Img & { eyebrow: string; title: string; lead: string; body: string };
  /** `photos`: fotos del recuadro de modelos. Si no hay, se usan los modelos del catálogo (`max` como tope). */
  models: { eyebrow: string; title: string; footnote: string; max: number; photos?: { image: string; alt: string }[] };
  tips: { eyebrow: string; title: string; items: { title: string; text: string }[] };
  /** Novedades: tira tipo reel en Inicio con fotos del momento (posts de Instagram o subidas). */
  news: { showOnHome: boolean; eyebrow: string; title: string; items: NewsItem[] };
  /** `legal` y `legalLinks` son de la versión anterior (antes de las páginas legales): ya no se muestran. */
  footer: { about: string; shop: Link[]; help: Link[]; legal?: string; legalLinks?: string };
  /** Datos de la empresa: se muestran en el pie, Contacto, páginas legales y Libro de reclamaciones. */
  business: Business;
  contact: { eyebrow: string; title: string; lead: string };
  legalPages: Record<LegalPageKey, LegalDoc>;
  complaints: { title: string; lead: string };
  catalog: {
    title: string;
    lead: string;
    allLabel: string;
    priceRanges: { label: string; min?: number; max?: number }[];
    partyCta: { title: string; text: string; cta: string };
  };
  product: {
    variantQuestion: string;
    partyHint: string;
    deliveryNote: string;
    tipsTitle: string;
    /** Texto de los tips (cuidados) en cada producto; vacío = no se muestra el recuadro. */
    tipsText?: string;
    soldOutAllText: string;
    soldOutVariantText: string;
    moreTitle: string;
  };
  /** Reseñas: bloque del producto, sección de Inicio y la página del link que recibe el cliente. */
  reviews: {
    showOnHome: boolean;
    eyebrow: string;
    title: string;
    productTitle: string;
    verifiedLabel: string;
    replyLabel: string;
    formTitle: string;
    formLead: string;
    nameHelp: string;
    commentPlaceholder: string;
    submit: string;
    thanksTitle: string;
    thanksText: string;
    invalidTitle: string;
    invalidText: string;
    /** {nombre}, {marca} y {link} se reemplazan al enviar. */
    whatsappMessage: string;
    emailSubject: string;
    emailText: string;
    emailButton: string;
    /**
     * Link para pedir reseñas de la marca en Google (Perfil de Empresa › «Pedir reseñas»).
     * Vacío = Admin › Reseñas no ofrece el botón de Google.
     */
    googleUrl?: string;
    /** Mensaje de WhatsApp para pedir la reseña en Google; {nombre}, {marca} y {link}. */
    googleMessage?: string;
  };
  cart: {
    emptyTitle: string;
    emptyLead: string;
    emptyPrimary: Link;
    emptySecondary: Link;
    popularTitle: string;
    popularIds: string[];
    deliveryNote: string;
  };
  checkout: {
    deliveryLabel: string;
    pickupLabel: string;
    pickupNote: string;
    giftHint: string;
    /** Casilla «quiero recibir promociones» (Ley 29733: sin marcar por defecto). Vacío = no se muestra. */
    marketingLabel?: string;
    deliveryRates: Record<string, number | null>;
    /** Courier por distrito o zona (ej. «Olva»), sobre todo en los de delivery «a coordinar». */
    deliveryCouriers?: Record<string, string>;
    deliveryRatesAreExample: boolean;
    defaultDistrict: string;
    /** Días sin atención o sin entregas (Admin › Ajustes › Delivery). Ver src/lib/blockedDays.ts. */
    blockedDays?: import("./blockedDays").BlockedDay[];
    /** Días de entrega por zona (Editar tarifas › Días de entrega). Ver src/lib/delivery.ts. */
    deliveryDays?: Record<string, import("./delivery").ZoneDays>;
    /** Días de la semana, franjas y hora de corte (Ajustes › Entregas y cambios). Ver src/lib/schedule.ts. */
    schedule?: Partial<import("./schedule").Schedule>;
  };
  /** Envíos y cambios para Google y las páginas legales (ver src/lib/policies.ts). */
  policies?: Partial<import("./policies").Policies>;
  confirmation: { title: string; lead: string; collectNote: string };
  party: {
    productId: string;
    eyebrow: string;
    title: string;
    lead: string;
    image: string;
    imageAlt: string;
    steps: { title: string; text: string }[];
    quantityQuestion?: string;
    quantities: string[];
    /** Texto del campo para escribir una cantidad que no está entre las opciones. */
    otherQuantityLabel?: string;
    defaultQuantity: string;
    /** Pregunta para elegir el tipo de caja (va primero). */
    boxQuestion?: string;
    /** Tipos de caja; cada uno con sus propias opciones de squishies por caja. Se editan en Admin › Textos. */
    boxes?: PartyBox[];
    sizeQuestion: string;
    unsureLabel: string;
    extrasLabel: string;
    extrasOptions: string[];
    districts: string[];
    commentsPlaceholder: string;
    footnote: string;
    sentTitle: string;
    sentLead: string;
  };
  /** Formulario de la página Contacto (/contacto). Se edita en Admin › Textos › Contacto. */
  contactForm: {
    formTitle: string;
    reasonLabel: string;
    reasons: string[];
    messageLabel: string;
    messagePlaceholder: string;
    submitLabel: string;
    footnote: string;
    sentTitle: string;
    sentLead: string;
  };
  notFound: Img & { title: string; lead: string };
  /** Diseño de los correos de la marca (citas, reseñas, equipo, plan). Colores vacíos = los de la franja del logo y el «Principal» de la paleta. */
  emails: { headerBg: string; headerText: string; buttonBg: string; buttonText: string; signature: string; note: string };
  /**
   * Página "en construcción" del dominio principal mientras la tienda vive en demo.<dominio>.
   * `title`: el texto entre *asteriscos* va resaltado. `photos`: hasta 6 fotos decorativas.
   * `colors`: fija los colores de la página (fondo `ink`, botón `pink`, etc.); si faltan, salen de la paleta.
   */
  comingSoon?: {
    /** "playful" (por defecto: fondo oscuro, manchas de color, fotos flotando) o "editorial" (sobrio, sin animaciones). */
    layout?: "playful" | "editorial";
    metaDescription: string;
    tape: string;
    title: string;
    lead: string;
    photos: string[];
    /** Solo "editorial": texto del enlace a WhatsApp (se oculta si el número es un placeholder). */
    whatsappLabel?: string;
    colors?: Partial<Record<"ink" | "pink" | "teal" | "lime" | "purple" | "yellow", string>>;
  };
};

export type SeoPage = { title: string; description: string };

/** SEO de la tienda (tenants/<slug>/seo.json). Se edita desde Admin › SEO. */
export type Seo = {
  siteTitle: string;
  titleTemplate: string;
  description: string;
  shareImage: string;
  pages: Record<string, SeoPage>;
  products: Record<string, Partial<SeoPage>>;
  indexing: boolean;
  googleVerification: string;
  /** Código de la etiqueta «msvalidate.01» de Bing Webmaster Tools (lo pone Shopin). Vacío = sin etiqueta. */
  bingVerification?: string;
  /** ID de medición de Google Analytics 4 («G-…»). Vacío = la tienda no carga Analytics. */
  analyticsId?: string;
  /** ID de contenedor de Google Tag Manager («GTM-…»). Vacío = la tienda no carga GTM. */
  tagManagerId?: string;
  /** ID de Google Merchant Center (solo números). Activa la encuesta de Google Customer Reviews al confirmar el pedido. */
  merchantId?: string;
  /** Insignia de Google Customer Reviews en la tienda. Vacío/ausente = oculta. */
  merchantBadge?: "" | "BOTTOM_RIGHT" | "BOTTOM_LEFT";
  /**
   * Categoría de la taxonomía oficial de Google para Shopping (Admin › SEO › Google Shopping).
   * `lines`: por línea de productos (id de la línea). `products`: excepción por producto (id del producto).
   * Sin categoría, Google la elige solo. Va en el feed (/feeds/google.xml) y en el JSON-LD de cada producto.
   */
  googleCategories?: { lines?: Record<string, GoogleCategory>; products?: Record<string, GoogleCategory> };
  /** Foto principal para Google por producto (una de sus fotos): {"<id del producto>": "img/…"}. Sin elegir = la primera. */
  googleImages?: Record<string, string>;
};

/** Categoría de Google: id numérico de la taxonomía y su ruta (para mostrarla sin descargar la lista). */
export type GoogleCategory = { id: string; path: string };
