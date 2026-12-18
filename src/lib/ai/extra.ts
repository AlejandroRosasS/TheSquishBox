import { serviceClient } from "@/lib/db/service";
import { loadBundleFromDb } from "@/lib/db/bundle";
import { orderCode, partyCode } from "@/lib/db/orders";
import { crmAccessFrom, crmCan, customersFrom, daysSince, hasConsent } from "@/lib/crm";
import { claudeJson, claudeResearch, addUsage } from "./claude";
import { usageCostUsd, type AiTip, type GeoCheck, type MentionsPlan, type PostRead } from "./config";
import { EXTRA_SCHEMAS, EXTRA_SYSTEM } from "./prompts";
import { loadBusiness } from "./business";
import { bizContext } from "./biz";
import { addDays, periodTotals, productStats, salesSeries, type BizSnapshot } from "./metrics";
import { gate, loadProfile, photoUrl, recordUsage, type Ctx } from "./server";

/**
 * Fases B y C del mapa de IA: leer un post de Instagram, los consejos rápidos de cada menú (un solo formato) y las
 * dos acciones con búsqueda web (GEO y menciones). Solo servidor. A Claude nunca le llegan celulares, correos ni
 * documentos de los clientes: solo nombre de pila, distrito y compras.
 */

type R<T> = { ok: true; message: string; data: T } | { ok: false; message: string };
const cut = (s: string, n: number) => (s.length > n ? `${s.slice(0, n)}…` : s);
const first = (name: unknown) => String(name ?? "").trim().split(/\s+/)[0] || null;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp", "image/gif"] as const;

// ─────────── Convertir post en producto ───────────

/** Instagram › Convertir en producto: nombre, línea, opciones y descripción (mira la foto si está en la tienda). */
export async function readPost(c: Ctx, caption: string, img: string): Promise<R<PostRead & { credits: number }>> {
  const db = serviceClient();
  const g = await gate(db, c, "post", false);
  if (!g.ok) return g;
  const b = await loadBundleFromDb(c.slug);
  if (!b) return { ok: false, message: "No encontramos la tienda en la base." };
  const lines = b.catalog.lines.map((l) => ({ id: l.id, nombre: l.name }));
  const parecidos = b.catalog.products.filter((p) => p.status !== "draft").slice(0, 25).map((p) => ({ nombre: p.name, linea: p.line, opciones: p.variants.map((v) => `${v.label}: S/ ${v.price.toFixed(2)}`) }));
  let image: { data: string; mediaType: (typeof PHOTO_TYPES)[number] } | undefined;
  const url = img ? photoUrl(c.slug, img) : null;
  if (url) {
    try {
      const res = await fetch(url, { cache: "no-store" });
      const type = (res.headers.get("content-type") ?? "").split(";")[0].trim();
      const bytes = await res.arrayBuffer();
      if (res.ok && PHOTO_TYPES.includes(type as (typeof PHOTO_TYPES)[number]) && bytes.byteLength < 3_700_000) image = { data: Buffer.from(bytes).toString("base64"), mediaType: type as (typeof PHOTO_TYPES)[number] };
    } catch {
      /* sin foto: solo el texto */
    }
  }
  const context = `Tienda: ${b.tenant.name}.\nLíneas (JSON): ${JSON.stringify(lines)}\nProductos parecidos (JSON): ${cut(JSON.stringify(parecidos), 6000)}`;
  const model = g.cfg.models.post;
  const r = await claudeJson<PostRead>({ model, system: EXTRA_SYSTEM.post, context, task: `Texto del post:\n${cut(caption || "(sin texto)", 2200)}${image ? "\n\nLa foto del post va arriba." : ""}`, schema: EXTRA_SCHEMAS.post, effort: "low", maxTokens: 6000, image });
  const credits = await recordUsage(db, c.tenantId, c.userId, "post", model, r, true);
  if (!r.ok) return r;
  const line = lines.some((l) => l.id === r.data.line) ? r.data.line : "";
  const variants = r.data.variants.slice(0, 8).map((v) => ({ label: cut(v.label.trim() || "Única", 40), price: typeof v.price === "number" && v.price > 0 ? Math.round(v.price * 100) / 100 : null }));
  return { ok: true, message: `Listo (${credits} créditos).`, data: { name: cut(r.data.name.trim(), 60), line, variants: variants.length ? variants : [{ label: "Única", price: null }], description: r.data.description.trim(), why: r.data.why, credits } };
}

// ─────────── Consejos rápidos (un formato para todos los menús) ───────────

export const TIP_KINDS = ["day", "pending", "agenda", "themes", "claim", "price", "fair", "catalog", "options", "buy", "igIdeas", "caption", "policies", "alert", "proposal", "quote", "group"] as const;
export type TipKind = (typeof TIP_KINDS)[number];
export type TipInput = { ref?: string; text?: string; data?: unknown };

type Builder = (x: { c: Ctx; snap: BizSnapshot; input: TipInput }) => Promise<string | { error: string }>;

const OPEN = ["new", "preparing", "ready", "waiting", "in_transit"];
const STATUS_ES: Record<string, string> = { new: "nuevo", preparing: "en preparación", ready: "listo", waiting: "esperando delivery", in_transit: "en tránsito", delivered: "entregado", cancelled: "cancelado" };

const productFrom = async (c: Ctx, ref: string | undefined) => {
  const b = await loadBundleFromDb(c.slug);
  const p = b?.catalog.products.find((x) => x.id === ref);
  return p ? { b: b!, p } : null;
};
const recentCaptions = async (c: Ctx) => {
  const { data } = await serviceClient().from("ig_posts").select("caption").eq("tenant_id", c.tenantId).is("deleted_at", null).order("taken_at", { ascending: false }).limit(8);
  return (data ?? []).map((r) => cut(String(r.caption ?? ""), 400)).filter(Boolean);
};

const BUILDERS: Record<TipKind, Builder> = {
  /** Inicio: «Resúmeme el día». */
  day: async ({ snap }) => {
    const t = snap.today;
    const stats = productStats(snap);
    const nums = {
      hoy: periodTotals(snap, t, t),
      ayer: periodTotals(snap, addDays(t, -1), addDays(t, -1)),
      ultimos7: periodTotals(snap, addDays(t, -6), t),
      semanaAnterior: periodTotals(snap, addDays(t, -13), addDays(t, -7)),
      pedidosAbiertos: snap.sales.filter((s) => s.kind !== "manual" && OPEN.includes(s.status)).map((s) => ({ ref: s.ref, estado: STATUS_ES[s.status] ?? s.status, dia: s.day })),
      porAgotarse: stats.filter((p) => p.daysLeft !== null && p.daysLeft <= 10).slice(0, 8).map((p) => ({ producto: p.name, stock: p.stock, diasQueAlcanza: p.daysLeft })),
      reseñasPorAprobar: snap.reviews.filter((r) => r.status === "pending").length,
      reseñasSinResponder: snap.reviews.filter((r) => !r.replied && r.status === "approved").length,
      citasProximas: snap.appointments.filter((a) => a.day >= t && a.day <= addDays(t, 3)).length,
      visitasHoy: snap.traffic.find((v) => v.day === t)?.visits ?? 0,
    };
    return `Pantalla: Inicio. El dueño pide: «Resúmeme el día». Datos (JSON): ${JSON.stringify(nums)}\n\nResume cómo va el día y la semana y qué atender primero hoy.`;
  },
  /** Pedidos: «Ordenar mis pendientes». */
  pending: async ({ c }) => {
    const { data } = await serviceClient().from("orders").select("number, kind, status, payment_status, delivery, items, party, created_at").eq("tenant_id", c.tenantId).in("status", OPEN).order("created_at").limit(60);
    const rows = (data ?? []).map((o) => {
      const d = (o.delivery ?? {}) as { mode?: string; date?: string; district?: string };
      return { pedido: o.kind === "party" ? partyCode(o.number as number, o.party) : `#${orderCode(o.number as number)}`, estado: STATUS_ES[o.status as string] ?? o.status, pago: o.payment_status, entrega: d.mode === "pickup" ? "recojo" : `delivery ${d.district ?? ""}`.trim(), fechaDeseada: d.date ?? null, creado: String(o.created_at).slice(0, 10), productos: (Array.isArray(o.items) ? o.items : []).map((i: { name?: string; qty?: number }) => `${i.name ?? ""} x${i.qty ?? 1}`) };
    });
    if (!rows.length) return { error: "No tienes pedidos pendientes ahora. ¡Todo al día!" };
    return `Pantalla: Pedidos. El dueño pide: «Ordena mis pendientes». Pedidos abiertos (JSON): ${JSON.stringify(rows)}\n\nOrdénalos por urgencia (fecha deseada, pago, estado) y di qué hacer con cada grupo. En points usa el código del pedido en el título.`;
  },
  /** Citas: «Cómo llenar mi agenda». */
  agenda: async ({ snap }) => {
    const t = snap.today;
    const by = (from: string, to: string) => {
      const m: Record<string, number> = {};
      for (const a of snap.appointments) if (a.day >= from && a.day <= to) m[`${a.type}:${a.status}`] = (m[`${a.type}:${a.status}`] ?? 0) + 1;
      return m;
    };
    return `Pantalla: Citas. El dueño pide: «¿Cómo lleno mi agenda?». Citas por tipo y estado (JSON): ${JSON.stringify({ proximos30: by(t, addDays(t, 30)), ultimos60: by(addDays(t, -60), addDays(t, -1)) })}\n\nDa ideas concretas para conseguir más citas (dónde anunciarlas, a quién invitar, qué horarios empujar) y un mensaje para invitar a clientes.`;
  },
  /** Reseñas: «Qué dicen mis clientes». */
  themes: async ({ snap }) => {
    const rows = snap.reviews.slice(0, 80).map((r) => ({ estrellas: r.rating, texto: cut(r.body, 400), producto: r.product, dia: r.day }));
    if (rows.length < 3) return { error: "Con menos de 3 reseñas todavía no hay temas que resumir. Pide reseñas desde esta pantalla." };
    return `Pantalla: Reseñas. El dueño pide: «¿Qué dicen mis clientes?». Reseñas (JSON): ${JSON.stringify(rows)}\n\nAgrupa en temas (lo que más gusta, lo que se repite como queja) con cuántas reseñas dicen cada cosa, y qué cambiar. Una frase real de ejemplo en cada tema si la hay.`;
  },
  /** Reclamaciones: «Borrador de respuesta». */
  claim: async ({ c, input }) => {
    if (!input.ref || !UUID.test(input.ref)) return { error: "Falta el reclamo." };
    const { data: x } = await serviceClient().from("complaints").select("code, kind, consumer, item, detail, request, created_at, status").eq("tenant_id", c.tenantId).eq("id", input.ref).maybeSingle();
    if (!x) return { error: "No encontramos ese reclamo." };
    const it = (x.item ?? {}) as { type?: string; description?: string; amount?: number; orderNumber?: string };
    const info = { codigo: x.code, tipo: x.kind, cliente: first((x.consumer as { name?: string } | null)?.name), fecha: String(x.created_at).slice(0, 10), bien: { tipo: it.type, descripcion: it.description, monto: it.amount, pedido: it.orderNumber }, detalle: cut(String(x.detail ?? ""), 2000), pedido: cut(String(x.request ?? ""), 1000) };
    return `Pantalla: Libro de reclamaciones. El dueño pide un borrador de respuesta. Hoja (JSON): ${JSON.stringify(info)}\n\nEn points: qué revisar antes de responder y el plazo legal (en Perú, 15 días hábiles para responder un reclamo). En drafts: una respuesta formal y amable (label «Respuesta»), sin aceptar culpas que no constan y sin inventar hechos; deja entre corchetes lo que el dueño debe completar.`;
  },
  /** Ventas: «¿Y si cambio el precio?». */
  price: async ({ c, snap, input }) => {
    const x = await productFrom(c, input.ref);
    if (!x) return { error: "Elige un producto." };
    const st = productStats(snap).find((p) => p.id === x.p.id);
    const weeks = salesSeries({ ...snap, sales: snap.sales.map((s) => ({ ...s, lines: s.lines.filter((l) => l.product === x.p.id) })).filter((s) => s.lines.length) }, addDays(snap.today, -83), snap.today, "week");
    const otros = snap.products.filter((p) => p.line === x.p.line && p.id !== x.p.id).slice(0, 10).map((p) => ({ nombre: p.name, opciones: p.variants.map((v) => `${v.label}: S/ ${v.price}`) }));
    return `Pantalla: Ventas y márgenes. El dueño pide: «¿Y si cambio el precio de ${x.p.name}?»${input.text ? ` Precio que está pensando: ${cut(input.text, 60)}.` : ""} Datos (JSON): ${JSON.stringify({ producto: st ?? { nombre: x.p.name }, opciones: snap.products.find((p) => p.id === x.p.id)?.variants, semanas: weeks, mismaLinea: otros })}\n\nSimula subir y bajar el precio (por ejemplo ±10%): cuántas unidades tendría que vender para ganar lo mismo, el margen por unidad, y qué recomiendas. Explica que es una estimación.`;
  },
  /** Ventas › Ferias: «¿Valió la pena la feria?». */
  fair: async ({ c, input }) => {
    if (!input.ref || !UUID.test(input.ref)) return { error: "Elige una feria." };
    const db = serviceClient();
    const { data: f } = await db.from("fairs").select("id, name, place, starts_on, ends_on, costs, note").eq("tenant_id", c.tenantId).eq("id", input.ref).maybeSingle();
    if (!f) return { error: "No encontramos esa feria." };
    const { data: sales } = await db.from("manual_sales").select("items, total, sold_at").eq("tenant_id", c.tenantId).eq("fair_id", f.id).limit(500);
    const { data: priv } = await db.from("catalog_private").select("costs").eq("tenant_id", c.tenantId).maybeSingle();
    const costs = (priv?.costs ?? {}) as Record<string, Record<string, number>>;
    let units = 0;
    let cost = 0;
    const byProduct: Record<string, number> = {};
    for (const s of sales ?? []) for (const i of (Array.isArray(s.items) ? s.items : []) as { product?: string; variant?: string; name?: string; qty?: number }[]) {
      const q = Number(i.qty) || 0;
      units += q;
      byProduct[i.name ?? i.product ?? "?"] = (byProduct[i.name ?? i.product ?? "?"] ?? 0) + q;
      cost += q * (costs[i.product ?? ""]?.[i.variant ?? ""] ?? 0);
    }
    const total = (sales ?? []).reduce((a, s) => a + Number(s.total), 0);
    const gastos = (Array.isArray(f.costs) ? f.costs : []) as { label: string; amount: number }[];
    return `Pantalla: Ventas › Ferias. El dueño pide: «¿Valió la pena la feria ${f.name}?». Datos (JSON): ${JSON.stringify({ feria: { nombre: f.name, lugar: f.place, desde: f.starts_on, hasta: f.ends_on, nota: f.note }, ventas: { tickets: sales?.length ?? 0, unidades: units, ingresos: total, costoProductos: cost || null, porProducto: byProduct }, gastosFeria: gastos })}\n\nCalcula la ganancia (ingresos − costo de productos − gastos de la feria), el ticket promedio y si conviene repetirla. Si faltan costos, dilo.`;
  },
  /** Productos: «Revisar mi catálogo». */
  catalog: async ({ c, snap }) => {
    const b = await loadBundleFromDb(c.slug);
    if (!b) return { error: "No encontramos la tienda." };
    const st = new Map(productStats(snap).map((p) => [p.id, p]));
    const rows = b.catalog.products.map((p) => ({ id: p.id, nombre: p.name, linea: p.line, estado: p.status, fotos: p.images.length, palabrasDescripcion: p.description.split(/\s+/).filter(Boolean).length, opciones: p.variants.map((v) => `${v.label}: S/ ${v.price}`), vendidas90: st.get(p.id)?.units90 ?? 0, reseñas: p.rating?.count ?? 0 }));
    return `Pantalla: Productos. El dueño pide: «Revisa mi catálogo». Productos (JSON): ${cut(JSON.stringify(rows), 30000)}\n\nBusca: fotos que faltan (menos de 3), descripciones cortas (menos de 40 palabras), nombres poco claros, precios que no cuadran dentro de una línea, productos sin ventas en 90 días, borradores olvidados y líneas con un solo producto. En points usa el nombre del producto.`;
  },
  /** Producto: «Opciones y precio». */
  options: async ({ c, snap, input }) => {
    const x = await productFrom(c, input.ref);
    if (!x) return { error: "Guarda el producto primero." };
    const st = productStats(snap).find((p) => p.id === x.p.id);
    const otros = x.b.catalog.products.filter((p) => p.line === x.p.line && p.id !== x.p.id).slice(0, 12).map((p) => ({ nombre: p.name, opciones: p.variants.map((v) => `${v.label}: S/ ${v.price}`) }));
    return `Pantalla: editor de producto. El dueño pide ideas de «opciones y precio» para ${x.p.name}. Datos (JSON): ${JSON.stringify({ producto: { nombre: x.p.name, descripcion: cut(x.p.description, 800), opciones: snap.products.find((p) => p.id === x.p.id)?.variants ?? x.p.variants.map((v) => ({ label: v.label, price: v.price })) }, numeros: st ?? null, mismaLinea: otros })}\n\nPropón opciones (tamaños, packs, versión regalo) y una escalera de precios con su margen si hay costos. No inventes costos: si faltan, dilo.`;
  },
  /** Inventario: «Qué comprar esta semana» (insumos los manda el panel; productos con stock, de la base). */
  buy: async ({ snap, input }) => {
    const stats = productStats(snap).filter((p) => p.stock !== null).slice(0, 40).map((p) => ({ producto: p.name, stock: p.stock, vendidas30: p.units30, diasQueAlcanza: p.daysLeft }));
    const supplies = Array.isArray(input.data) ? cut(JSON.stringify(input.data), 20000) : "[]";
    return `Pantalla: Inventario. El dueño pide: «¿Qué compro esta semana?». Productos con stock (JSON): ${JSON.stringify(stats)}\nInsumos (JSON: nombre, unidad, stock, mínimo, costo promedio, proveedor y días de entrega): ${supplies}\n\nArma la lista de compras de esta semana (qué, cuánto y a quién), primero lo que se acaba antes. Di el gasto estimado con el costo promedio.`;
  },
  /** Instagram: «Ideas de posts». */
  igIdeas: async ({ c, snap }) => {
    const prof = await loadProfile(serviceClient(), c.tenantId);
    const top = productStats(snap).slice(0, 8).map((p) => ({ producto: p.name, vendidas90: p.units90, stock: p.stock }));
    return `Pantalla: Instagram. El dueño pide: «Dame ideas de posts». Datos (JSON): ${JSON.stringify({ hoy: snap.today, masVendidos: top, temporadas: prof.profile?.seasons ?? null, ultimosCaptions: await recentCaptions(c) })}\n\nDa 6 ideas de posts o reels para las próximas 2 semanas (tema, formato, producto, por qué ahora) pensando en fechas cercanas de Perú. En drafts, 2 captions listos con el tono de sus últimos posts.`;
  },
  /** Producto: «Caption para este producto». */
  caption: async ({ c, input }) => {
    const x = await productFrom(c, input.ref);
    if (!x) return { error: "Guarda el producto primero." };
    return `Pantalla: editor de producto. El dueño pide un caption de Instagram para ${x.p.name}. Datos (JSON): ${JSON.stringify({ producto: { nombre: x.p.name, descripcion: cut(x.p.description, 800), opciones: x.p.variants.map((v) => `${v.label}: S/ ${v.price}`), link: `/p/${x.p.id}` }, ultimosCaptions: await recentCaptions(c) })}\n\nEn drafts: 3 captions distintos (corto, con historia, con llamado a comprar) con el tono de sus últimos posts y 5 a 8 hashtags al final. En points, cuándo publicarlo y qué foto usar.`;
  },
  /** Ajustes: «Revisar mis políticas». */
  policies: async ({ c }) => {
    const b = await loadBundleFromDb(c.slug);
    if (!b) return { error: "No encontramos la tienda." };
    const sf = b.storefront as unknown as Record<string, unknown>;
    return `Pantalla: Ajustes y Textos. El dueño pide: «Revisa mis políticas». Datos (JSON): ${cut(JSON.stringify({ envios: sf.policies ?? null, checkout: sf.checkout ?? null }), 15000)}\n\nRevisa que las políticas de envío, cambios y pagos sean claras para el cliente y coherentes entre sí (plazos, costos, quién paga el envío del cambio, anticipación). Señala lo confuso, lo que falta y lo que puede traer reclamos, con el texto sugerido en drafts.`;
  },
  /** Alertas del panel: «¿Qué hago?». */
  alert: async ({ input }) => {
    const t = (input.text ?? "").trim();
    if (!t) return { error: "Falta el aviso." };
    return `Pantalla: aviso del panel. El aviso dice: «${cut(t, 400)}». El dueño pregunta: «¿Qué hago?».\n\nExplica en headline qué significa el aviso para su negocio y en points los pasos concretos, en orden, con la pantalla donde se hace cada uno. Usa los datos de la tienda si ayudan. Máximo 4 puntos.`;
  },
  /** Pedidos para fiestas / a medida: «Armar propuesta». */
  proposal: async ({ c, input }) => {
    if (!input.ref || !UUID.test(input.ref)) return { error: "Falta el pedido." };
    const { data: o } = await serviceClient().from("orders").select("number, kind, customer, delivery, items, party, total").eq("tenant_id", c.tenantId).eq("id", input.ref).maybeSingle();
    if (!o) return { error: "No encontramos ese pedido." };
    const b = await loadBundleFromDb(c.slug);
    const d = (o.delivery ?? {}) as { mode?: string; date?: string; district?: string };
    const party = { ...((o.party ?? {}) as Record<string, unknown>) };
    delete party.refs;
    const catalogo = (b?.catalog.products ?? []).filter((p) => p.status !== "draft").slice(0, 40).map((p) => ({ nombre: p.name, opciones: p.variants.map((v) => `${v.label}: S/ ${v.price}`) }));
    return `Pantalla: pedido especial (fiesta o a medida). El dueño pide: «Ármame la propuesta». Pedido (JSON): ${cut(JSON.stringify({ pedido: o.kind === "party" ? partyCode(o.number as number, o.party) : `#${orderCode(o.number as number)}`, cliente: first((o.customer as { name?: string } | null)?.name), entrega: d.mode === "pickup" ? "recojo" : d.district ?? null, fecha: d.date ?? null, detalle: party, productos: o.items }), 6000)}\nCatálogo con precios (JSON): ${cut(JSON.stringify(catalogo), 12000)}${input.text ? `\nNota del dueño: ${cut(input.text, 500)}` : ""}\n\nArma 2 o 3 alternativas usando productos y precios reales del catálogo (cantidades y total de cada una). En drafts: la propuesta lista para mandar por WhatsApp (label «Propuesta»), con las alternativas y lo que falta confirmar. Si algo no está en el catálogo, dilo y deja el precio entre corchetes.`;
  },
  /** Cotizador: «Cotizar este pedido» (insumos y reglas de precio los manda el panel). */
  quote: async ({ input }) => {
    const t = (input.text ?? "").trim();
    if (t.length < 10) return { error: "Escribe qué pidió el cliente (por ejemplo: «arreglo de 20 rosas rojas con follaje para el sábado»)." };
    return `Pantalla: Cotizador. El cliente pidió: «${cut(t, 1500)}». Insumos y reglas de precio de la tienda (JSON): ${cut(JSON.stringify(input.data ?? {}), 20000)}\n\nArma la receta con los insumos REALES de la lista (nombre exacto, cantidad en su unidad, costo con el costo promedio y la merma), el costo total, y el precio con las reglas de precio de la tienda. En points: una línea por insumo («20 tallos de Rosa roja: S/ 60.00») y al final costo y precio. Si falta un insumo en la lista, dilo. En drafts: el mensaje de cotización para el cliente (label «Para el cliente»).`;
  },
  /** Clientes: «Mensaje para un grupo». */
  group: async ({ c, input }) => {
    const db = serviceClient();
    const acc = await db.rpc("crm_access", { tenant_slug: c.slug });
    if (acc.error || !acc.data || !crmCan(crmAccessFrom(acc.data), "write")) return { error: "«Escribir» a tus clientes se abre con un plan superior (Ajustes › Suscripción)." };
    const list = await db.rpc("crm_customers", { tenant_slug: c.slug });
    const now = Date.now();
    const all = customersFrom(list.data).filter(hasConsent);
    const seg = input.ref === "loyal" ? "fieles (2 o más compras)" : input.ref === "new" ? "nuevos (1 compra en los últimos 30 días)" : "que no compran hace más de 60 días";
    const pick = all.filter((x) => (input.ref === "loyal" ? x.orders >= 2 : input.ref === "new" ? x.orders === 1 && (daysSince(x.firstAt, now) ?? 999) <= 30 : (daysSince(x.lastAt, now) ?? 0) > 60));
    if (!pick.length) return { error: `No hay clientes con permiso en el grupo «${seg}».` };
    const prods: Record<string, number> = {};
    for (const x of pick) for (const p of x.products) prods[p] = (prods[p] ?? 0) + 1;
    const { data: settings } = await db.from("crm_settings").select("coupon").eq("tenant_id", c.tenantId).maybeSingle();
    return `Pantalla: Clientes. El dueño quiere escribirle al grupo de clientes ${seg}. Resumen (JSON): ${JSON.stringify({ clientes: pick.length, productosQueCompraron: Object.entries(prods).sort((a, b) => b[1] - a[1]).slice(0, 10), cupon: settings?.coupon || null })}\n\nEn drafts: 2 mensajes de WhatsApp distintos para este grupo, cortos y cálidos, con {nombre} donde va el nombre de pila del cliente. En points: cuándo mandarlo y qué esperar.`;
  },
};

/** Un consejo rápido de cualquier menú. */
export async function runTip(c: Ctx, kind: TipKind, input: TipInput): Promise<R<AiTip & { credits: number }>> {
  const db = serviceClient();
  const g = await gate(db, c, "tip", false);
  if (!g.ok) return g;
  const snap = await loadBusiness(db, c.tenantId, 120);
  const task = await BUILDERS[kind]({ c, snap, input });
  if (typeof task !== "string") return { ok: false, message: task.error };
  const context = await bizContext(db, c, snap);
  const model = g.cfg.models.tip;
  const r = await claudeJson<AiTip>({ model, system: EXTRA_SYSTEM.tip, context, task, schema: EXTRA_SCHEMAS.tip, effort: "medium", maxTokens: 12000 });
  const credits = await recordUsage(db, c.tenantId, c.userId, "tip", model, r, true);
  if (!r.ok) return r;
  return { ok: true, message: `Listo (${credits} créditos).`, data: { headline: r.data.headline, points: r.data.points.slice(0, 12), drafts: r.data.drafts.slice(0, 4), credits } };
}

// ─────────── Búsqueda web: GEO y menciones ───────────

async function storeFacts(c: Ctx) {
  const b = await loadBundleFromDb(c.slug);
  const prof = await loadProfile(serviceClient(), c.tenantId);
  if (!b) return null;
  return {
    name: b.tenant.name,
    text: JSON.stringify({ tienda: b.tenant.name, dominio: b.tenant.domain || undefined, instagram: b.tenant.instagram, ciudad: b.tenant.city, lineas: b.catalog.lines.map((l) => l.name), productos: b.catalog.products.filter((p) => p.status !== "draft").slice(0, 12).map((p) => p.name), perfil: prof.profile ? { publico: prof.profile.audience, zonas: prof.profile.zones, palabrasClave: prof.profile.keywords?.slice(0, 10), diferenciales: prof.profile.differentiators } : undefined }),
  };
}

async function webAction<T extends { sources: { title: string; url: string }[] }>(c: Ctx, action: "geo" | "mentions", task: string, maxSearches: number): Promise<R<T & { credits: number }>> {
  const db = serviceClient();
  const g = await gate(db, c, action, false);
  if (!g.ok) return g;
  const facts = await storeFacts(c);
  if (!facts) return { ok: false, message: "No encontramos la tienda en la base." };
  const model = g.cfg.models[action];
  const context = `Datos de la tienda (JSON): ${facts.text}`;
  const res = await claudeResearch({ model, system: EXTRA_SYSTEM[action], context, task, maxSearches });
  if (!res.ok) {
    if (res.usage) await recordUsage(db, c.tenantId, c.userId, action, model, { ok: false, message: res.message, usage: res.usage, costUsd: res.costUsd }, true);
    return res;
  }
  const j = await claudeJson<T>({ model, system: action === "geo" ? EXTRA_SYSTEM.geoJson : EXTRA_SYSTEM.mentionsJson, context, task: `Notas de la investigación:\n${cut(res.text, 30000)}`, schema: EXTRA_SCHEMAS[action], effort: "low", maxTokens: 10000 });
  // Se cobra la investigación y el armado juntos (mismo modelo).
  const usage = j.usage ? addUsage(res.usage, j.usage) : res.usage;
  const merged = j.ok ? { ...j, usage, costUsd: usageCostUsd(model, usage) } : { ok: false as const, message: j.message, usage, costUsd: usageCostUsd(model, usage) };
  const credits = await recordUsage(db, c.tenantId, c.userId, action, model, merged, true);
  if (!j.ok) return j;
  return { ok: true, message: `Listo (${credits} créditos).`, data: { ...j.data, sources: res.sources, credits } };
}

/** SEO › Qué mejorar: «¿Qué dice ChatGPT de mi tienda?». */
export function geoCheck(c: Ctx) {
  return webAction<GeoCheck>(c, "geo", "Inventa 5 preguntas que un cliente en Perú le haría a ChatGPT o Gemini para encontrar lo que vende esta tienda (por producto, ocasión y zona; no por el nombre de la tienda). Búscalas una por una en la web y anota quién aparece y si aparece la tienda. Al final, qué le falta a la tienda para aparecer.", 8);
}

/** SEO › Enlaces: «Dónde conseguir menciones». */
export function mentionsPlan(c: Ctx) {
  return webAction<MentionsPlan>(c, "mentions", "Busca de 6 a 12 lugares reales donde esta tienda puede conseguir una mención o un enlace (directorios, guías, blogs, medios, ferias, comunidades) en su ciudad o en Perú, para su rubro. Anota el link y cómo pedir aparecer.", 6);
}
