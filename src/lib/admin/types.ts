import type { Line, Product, ProductVideo } from "@/lib/types";

export type OrderStatus = "nuevo" | "prep" | "listo" | "espera" | "transito" | "entregado" | "cancelado";
/** `name` y `variantLabel`: copia guardada al comprar (pedidos de la base), por si el producto cambia o se borra. */
/** `campaignId`/`campaign`/`listPrice`: si se vendió con precio de una campaña de oferta (nombre y precio regular del momento). */
export type DemoOrderLine = { productId: string; variantId: string; qty: number; price: number; name?: string; variantLabel?: string; details?: { q: string; a: string }[]; campaignId?: string; campaign?: string; listPrice?: number };
export type LogEntry = { t: string; when: string };
export type Note = { who: string; when: string; text: string };

export type DemoOrder = {
  id: string;
  client: string;
  phone: string;
  email: string;
  /** Marcó en el checkout «quiero recibir promociones» (undefined = pedido anterior a la casilla). */
  marketing?: boolean;
  createdAt: string;
  payment: string;
  /** Medio de pago tal como lo guarda la base (`tarjeta`, `yape`…), para IGV y comisiones. */
  payMethod?: string;
  lines: DemoOrderLine[];
  district: string;
  address: string;
  reference: string;
  date: string;
  doc: string;
  deliveryFee: number;
  /** Delivery «a coordinar» (sin tarifa fija): true mientras el costo no se haya acordado con el cliente. */
  deliveryToAgree?: boolean;
  /** El costo del delivery se acordó con el cliente después de la compra. */
  deliveryAgreed?: boolean;
  /** Courier de la zona (ej. «Olva»), si la marca lo anotó en Tarifas de delivery. */
  courier?: string;
  deliveryReal: number | null;
  gift: string;
  notes: Note[];
  log: LogEntry[];
  status: OrderStatus;
  delivery: string;
};

export type PartyStatus = "nueva" | "cotizada" | "aceptada" | "descartada";
export type PartyRequest = {
  id: string;
  name: string;
  when: string;
  phone: string;
  mail: string;
  qty: string;
  theme: string;
  box?: string;
  size: string;
  extras: string;
  date: string;
  district: string;
  idea: string;
  img: string;
  refs: string[];
  status: PartyStatus;
  price: string;
  deliveryFee: string;
  proposal: string;
  /** Mensaje del formulario de Contacto (no es una cotización): motivo + mensaje (en `idea`). */
  contact?: boolean;
  reason?: string;
  /** Cotización de un producto «a cotizar» (código Q-0000). La fecha va en `date` y el mensaje en `idea`. */
  quote?: { productId: string; product: string; answers: { q: string; a: string }[]; budget: string; marketing: boolean; consentAt: string };
  /** Cita reservada en una agenda (código R-0000). La nota del cliente va en `idea`. */
  appointment?: { agendaId: string; agenda: string; modality: string; type: string; minutes: number; startsAt: string; endsAt: string; status: string; product: string; marketing: boolean; consentAt: string };
  /** Arreglo armado en el configurador a medida (código A-0000). */
  arrangement?: {
    band: string;
    range: string;
    palette: string;
    lines: { name: string; kind: string; colorName: string; color: string; qty: number; unit: string; amount: number }[];
    estimate: number;
    photos: number;
    photosPurged: boolean;
  };
};

export type IgPost = {
  id: string;
  img: string;
  kind: "new" | "done" | "content";
  name: string;
  reel?: boolean;
  caption?: string;
  variants?: string[];
  line?: string;
  /** Solo con Instagram conectado (datos reales de ig_posts). */
  mediaId?: string;
  images?: string[];
  /** Videos copiados del post (módulo de videos), pegados a su portada. */
  videos?: ProductVideo[];
  /** Precio sugerido desde el caption por opción (mismo orden que variants); null = el caption no lo dice. */
  prices?: (number | null)[];
  permalink?: string;
  deleted?: boolean;
};

export type Channel = { on: boolean; status: string; recipients: string[]; bot?: string; detail?: string; bad?: string };

export type SaleLine = [productId: string, variantId: string, channel: string, units: number, deliveryIn: number, deliveryOut: number, orders: number];

export type AdminDemo = {
  today: string;
  costs: Record<string, Record<string, number>>;
  lineNotes: Record<string, string>;
  deliveryCosts: Record<string, number>;
  orders: DemoOrder[];
  partyRequests: PartyRequest[];
  igPosts: IgPost[];
  weekSales: { total: number; count: number; contribution: number; bars: number[] };
  notifications: { telegram: Channel; email: Channel; whatsapp: Channel };
  sales: {
    lines: SaleLine[];
    fair: { name: string; dates: string; days: number; fixedCosts: { label: string; amount: number }[] };
    recent: { date: string; detail: string; note: string; channel: string; revenue: number; contribution: number }[];
  };
};

/** Catálogo que edita el admin: el del tenant + costos internos y notas por línea. */
/**
 * `igImages`: las fotos que trajo Instagram (se guardan aunque el equipo las reemplace).
 * `igPostId`: id del post en Meta del que salió el producto (products.ig_post_id).
 * `photosSynced`: false cuando el equipo cambió las fotos a mano; la sincronización ya no las toca.
 */
export type AdminProduct = Product & { stockMode?: "stock" | "none"; available?: boolean; lowAlert?: boolean; igSynced?: boolean; igImages?: string[]; igVideos?: ProductVideo[]; photosSynced?: boolean; igPostId?: string };
export type AdminCatalog = {
  lines: Line[];
  products: AdminProduct[];
  costs: Record<string, Record<string, number>>;
  lineNotes: Record<string, string>;
};
