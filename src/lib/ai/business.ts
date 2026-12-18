import type { SupabaseClient } from "@supabase/supabase-js";
import { orderCode, partyCode } from "@/lib/db/orders";
import { todayLima } from "@/lib/news";
import { addDays, type BizLine, type BizProduct, type BizSale, type BizSnapshot } from "./metrics";

/**
 * Foto del negocio de una marca para los números gratis y las herramientas de la IA. Solo servidor.
 * Lee siempre filtrando por tenant_id. Del cliente solo guarda el nombre de pila y el distrito:
 * el celular y el correo no salen de aquí (custKey es interno y no se le pasa a Claude).
 */

type VariantRow = { id: string; key: string; label: string; price: number | string; stock: number | null; position: number };
type ProductRow = { id: string; slug: string; name: string; line: string; status: string; product_variants: VariantRow[] };
type OrderRow = {
  id: string;
  number: number;
  kind: string;
  status: string;
  payment_status: string | null;
  customer: { name?: string; phone?: string } | null;
  delivery: { district?: string; mode?: string } | null;
  items: { product?: string; variant?: string; variant_id?: string; name?: string; qty?: number; price?: number; cost?: number; campaign?: string }[] | null;
  party: unknown;
  delivery_fee: number | string | null;
  total: number | string | null;
  created_at: string;
  delivered_at: string | null;
};
type ManualRow = {
  ref: string | null;
  channel: string;
  client: string | null;
  items: { product?: string; variant?: string; name?: string; variant_label?: string; qty?: number; price?: number; cost?: number; campaign?: string }[] | null;
  delivery_in: number | string | null;
  total: number | string | null;
  sold_at: string;
};

const limaDay = (iso: string) => todayLima(Date.parse(iso));
const firstName = (s: string | null | undefined) => (s ?? "").trim().split(/\s+/)[0] || null;
const digits = (s: string | null | undefined) => (s ?? "").replace(/\D/g, "").slice(-9);
/** Clave interna de cliente: djb2 del celular o del nombre (no se puede volver al número). */
function keyOf(seed: string): string {
  let h = 5381;
  for (let i = 0; i < seed.length; i++) h = ((h << 5) + h + seed.charCodeAt(i)) | 0;
  return `c${(h >>> 0).toString(36)}`;
}

/** Ventas de los últimos `days` días (por defecto 400: un año completo para comparar temporadas). */
export async function loadBusiness(db: SupabaseClient, tenantId: string, days = 400): Promise<BizSnapshot> {
  const today = todayLima();
  const since = `${addDays(today, -days)}T05:00:00Z`;
  const [prods, lines, priv, orders, manual, reviews, requests, traffic, appts, crm] = await Promise.all([
    db.from("products").select("id, slug, name, line, status, product_variants(id, key, label, price, stock, position)").eq("tenant_id", tenantId),
    db.from("product_lines").select("id, name, position").eq("tenant_id", tenantId).order("position"),
    db.from("catalog_private").select("costs").eq("tenant_id", tenantId).maybeSingle(),
    db.from("orders").select("id, number, kind, status, payment_status, customer, delivery, items, party, delivery_fee, total, created_at, delivered_at").eq("tenant_id", tenantId).gte("created_at", since).order("created_at").limit(5000),
    db.from("manual_sales").select("ref, channel, client, items, delivery_in, total, sold_at").eq("tenant_id", tenantId).gte("sold_at", since).order("sold_at").limit(5000),
    db.from("reviews").select("id, rating, body, status, reply, created_at, products(slug), review_requests(order_id)").eq("tenant_id", tenantId).order("created_at", { ascending: false }).limit(1000),
    db.from("review_requests").select("order_id").eq("tenant_id", tenantId).not("order_id", "is", null).limit(5000),
    db.from("store_traffic").select("day, visits").eq("tenant_id", tenantId).gte("day", addDays(today, -days)).order("day").limit(1000),
    db.from("appointments").select("starts_at, status, type_name").eq("tenant_id", tenantId).gte("starts_at", since).limit(3000),
    db.from("crm_contacts").select("phone", { count: "exact", head: true }).eq("tenant_id", tenantId).not("consent_at", "is", null),
  ]);

  const costs = ((priv.data?.costs ?? {}) as Record<string, Record<string, number>>) || {};
  const variantKey = new Map<string, { slug: string; key: string }>();
  const products: BizProduct[] = ((prods.data ?? []) as unknown as ProductRow[]).map((p) => {
    const vs = [...(p.product_variants ?? [])].sort((a, b) => a.position - b.position);
    for (const v of vs) variantKey.set(v.id, { slug: p.slug, key: v.key });
    return {
      id: p.slug,
      name: p.name,
      line: p.line,
      status: p.status,
      variants: vs.map((v) => {
        const c = costs[p.slug]?.[v.key];
        return { key: v.key, label: v.label, price: Number(v.price) || 0, stock: v.stock, cost: typeof c === "number" && c > 0 ? c : null };
      }),
    };
  });

  const sales: BizSale[] = [];
  const reviewed = new Set<string>(((requests.data ?? []) as { order_id: string }[]).map((r) => r.order_id));
  const reviewable: BizSnapshot["reviewable"] = [];
  const from60 = addDays(today, -60);
  for (const o of (orders.data ?? []) as unknown as OrderRow[]) {
    if (o.status === "cancelled" || ["failed", "refunded"].includes(o.payment_status ?? "")) continue;
    const items = Array.isArray(o.items) ? o.items : [];
    const ls: BizLine[] = items
      .filter((i) => i && Number(i.qty) > 0)
      .map((i) => {
        const vk = i.variant_id ? variantKey.get(i.variant_id) : undefined;
        return { product: vk?.slug ?? String(i.product ?? ""), variant: vk?.key ?? String(i.variant ?? ""), name: String(i.name ?? i.product ?? ""), qty: Number(i.qty), price: Number(i.price) || 0, cost: typeof i.cost === "number" ? i.cost : null, campaign: i.campaign ?? null };
      });
    if (!ls.length) continue;
    const phone = digits(o.customer?.phone);
    const name = firstName(o.customer?.name);
    const day = limaDay(o.created_at);
    const ref = o.kind === "party" ? partyCode(o.number, o.party) : `#${orderCode(o.number)}`;
    sales.push({
      ref,
      day,
      channel: "web",
      kind: o.kind === "party" ? "party" : "store",
      status: o.status,
      total: Number(o.total) || 0,
      delivery: Number(o.delivery_fee) || 0,
      lines: ls,
      customer: name,
      custKey: phone ? keyOf(phone) : name ? keyOf(name.toLowerCase()) : null,
      district: o.delivery?.mode === "pickup" ? "Recojo en tienda" : o.delivery?.district ?? null,
    });
    const dday = o.delivered_at ? limaDay(o.delivered_at) : day;
    if (o.status === "delivered" && dday >= from60 && !reviewed.has(o.id)) reviewable.push({ ref, day: dday, customer: name, products: [...new Set(ls.map((l) => l.name))] });
  }
  for (const s of (manual.data ?? []) as unknown as ManualRow[]) {
    const items = Array.isArray(s.items) ? s.items : [];
    const ls: BizLine[] = items
      .filter((i) => i && Number(i.qty) > 0)
      .map((i) => ({ product: String(i.product ?? ""), variant: String(i.variant ?? ""), name: String(i.name ?? i.product ?? ""), qty: Number(i.qty), price: Number(i.price) || 0, cost: typeof i.cost === "number" ? i.cost : null, campaign: i.campaign ?? null }));
    if (!ls.length) continue;
    const name = firstName(s.client);
    sales.push({
      ref: s.ref || "venta",
      day: limaDay(s.sold_at),
      channel: s.channel || "otros",
      kind: "manual",
      status: "delivered",
      total: Number(s.total) || 0,
      delivery: Number(s.delivery_in) || 0,
      lines: ls,
      customer: name,
      custKey: s.client?.trim() ? keyOf(s.client.trim().toLowerCase()) : null,
      district: null,
    });
  }
  sales.sort((a, b) => a.day.localeCompare(b.day));

  type ReviewRow = { id: string; rating: number; body: string | null; status: string; reply: string | null; created_at: string; products: { slug: string } | null };
  return {
    today,
    products,
    lines: ((lines.data ?? []) as { id: string; name: string }[]).map((l) => ({ id: l.id, name: l.name })),
    sales,
    reviews: ((reviews.data ?? []) as unknown as ReviewRow[]).map((r) => ({ id: r.id, rating: Number(r.rating), body: (r.body ?? "").slice(0, 600), product: r.products?.slug ?? "", status: r.status, day: limaDay(r.created_at), replied: Boolean(r.reply) })),
    traffic: ((traffic.data ?? []) as { day: string; visits: number }[]).map((t) => ({ day: String(t.day), visits: Number(t.visits) || 0 })),
    reviewable: reviewable.reverse(),
    appointments: ((appts.data ?? []) as { starts_at: string; status: string; type_name: string | null }[]).map((a) => ({ day: limaDay(a.starts_at), status: a.status, type: a.type_name ?? "" })),
    consented: crm.count ?? 0,
  };
}

