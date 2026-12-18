import type { SupabaseClient } from "@supabase/supabase-js";
import { analyticsIdOf } from "@/lib/analytics";
import { notLiveTenantIds } from "@/lib/demo";
import { purchasePayload, refundPayload, type PendingOrder, type TenantItemInfo } from "@/lib/gaMeasure";

/**
 * Compras confirmadas → Google Analytics 4 (Measurement Protocol), desde el servidor.
 *
 * Un pedido cuenta como compra recién cuando su pago queda confirmado (`payment_status = 'paid'`):
 * Yape cuando el equipo marca «pago recibido»; tarjeta cuando Culqi cobra. Lo llama el cron de avisos
 * (cada minuto), así que la compra llega a Analytics a más tardar un minuto después de confirmarse.
 *
 * - Una sola vez por pedido: `ga_purchase_at` se reserva antes de mandar (si falla la red, se libera y se reintenta).
 * - Solo marcas con ID de medición (Admin › SEO) y «API secret» (Admin › SEO) puestos. Sin eso no se manda nada.
 * - Pedidos cancelados, fallidos, devueltos o por confirmar no se mandan.
 * - Sin datos personales: solo el código del pedido, productos, montos y el identificador anónimo de la visita.
 */

const ENDPOINT = "https://www.google-analytics.com/mp/collect";
/** Pedidos confirmados de más de estos días ya no se mandan (Analytics los pondría en la fecha de hoy). */
const MAX_AGE_DAYS = 14;

type TenantGa = TenantItemInfo & { measurementId: string; secret: string };

export type GaPurchaseResult = { sent: number; failed: number };

/** Datos de la marca para armar la compra: ID de medición, secreto, moneda, categorías y qué productos tienen opciones. */
async function tenantGa(db: SupabaseClient, tenantId: string, secret: string): Promise<TenantGa | null> {
  const [docs, lines, products] = await Promise.all([
    db.from("site_docs").select("kind, body").eq("tenant_id", tenantId).eq("stage", "published").in("kind", ["seo", "tenant"]),
    db.from("product_lines").select("id, name").eq("tenant_id", tenantId),
    db.from("products").select("slug, line, kind").eq("tenant_id", tenantId),
  ]);
  const doc = Object.fromEntries((docs.data ?? []).map((d) => [d.kind, d.body as Record<string, unknown>]));
  const measurementId = analyticsIdOf(doc.seo?.analyticsId as string | undefined);
  const currency = (doc.tenant?.currency as string | undefined) ?? "";
  if (!measurementId || !currency) return null;
  const lineName = new Map((lines.data ?? []).map((l) => [l.id as string, l.name as string]));
  const category = new Map<string, string>();
  const withOptions = new Set<string>();
  for (const p of products.data ?? []) {
    const name = p.line ? lineName.get(p.line) ?? p.line : "";
    if (name) category.set(p.slug, name);
    if (p.kind === "options") withOptions.add(p.slug);
  }
  return { measurementId, secret, currency, category, withOptions };
}

export async function sendGaPurchases(db: SupabaseClient, max = 20): Promise<GaPurchaseResult> {
  const result: GaPurchaseResult = { sent: 0, failed: 0 };
  // Sin la migración 0021 la tabla no existe: no se manda nada y no se rompe el cron.
  const secrets = await db.from("analytics_secrets").select("tenant_id, ga_api_secret");
  if (secrets.error || !secrets.data?.length) return result;
  const secretOf = new Map(secrets.data.map((s) => [s.tenant_id as string, s.ga_api_secret as string]));

  // Marcas en demo (aún no en producción): sus pedidos de prueba nunca van a Analytics, ni después de lanzar.
  // Se marcan como ya mandados (compra y devolución) para que no salgan cuando la marca pase a producción.
  const demo = [...(await notLiveTenantIds(db))].filter((id) => secretOf.has(id));
  if (demo.length) {
    const now = new Date().toISOString();
    await db.from("orders").update({ ga_purchase_at: now, ga_refund_at: now }).in("tenant_id", demo).is("ga_purchase_at", null).eq("payment_status", "paid");
    for (const id of demo) secretOf.delete(id);
    if (!secretOf.size) return result;
  }

  const since = new Date(Date.now() - MAX_AGE_DAYS * 86_400_000).toISOString();
  const { data, error } = await db
    .from("orders")
    .select("id, tenant_id, number, status, payment_method, items, subtotal, delivery_fee, ga_visit")
    .in("tenant_id", [...secretOf.keys()])
    .is("ga_purchase_at", null)
    .eq("payment_status", "paid")
    .eq("kind", "store")
    .neq("status", "cancelled")
    .gte("created_at", since)
    .order("created_at")
    .limit(max);
  if (error || !data?.length) return result;

  const tenants = new Map<string, TenantGa | null>();
  for (const o of data as PendingOrder[]) {
    if (!tenants.has(o.tenant_id)) tenants.set(o.tenant_id, await tenantGa(db, o.tenant_id, secretOf.get(o.tenant_id) as string));
    const t = tenants.get(o.tenant_id);
    if (!t) continue; // marca sin ID de medición: no se manda (cuando lo ponga, se mandan los de los últimos días)

    // Reserva: si otra llamada (otro despliegue, el cron) ya lo tomó, se salta.
    const claim = await db.from("orders").update({ ga_purchase_at: new Date().toISOString() }).eq("id", o.id).is("ga_purchase_at", null).select("id");
    if (claim.error || !claim.data?.length) continue;

    try {
      const url = `${ENDPOINT}?measurement_id=${encodeURIComponent(t.measurementId)}&api_secret=${encodeURIComponent(t.secret)}`;
      const res = await fetch(url, { method: "POST", body: JSON.stringify(purchasePayload(o, t)), signal: AbortSignal.timeout(8_000) });
      if (!res.ok) throw new Error(`GA ${res.status}`);
      result.sent++;
    } catch {
      // Se libera para reintentar en el próximo minuto.
      await db.from("orders").update({ ga_purchase_at: null }).eq("id", o.id);
      result.failed++;
    }
  }
  return result;
}

/**
 * Pedidos ya contados como compra que después se cancelaron o se marcaron «Devuelto» → evento `refund` en GA4,
 * una sola vez (`ga_refund_at`). Sin la migración 0027 la columna no existe: no se manda nada.
 */
export async function sendGaRefunds(db: SupabaseClient, max = 20): Promise<GaPurchaseResult> {
  const result: GaPurchaseResult = { sent: 0, failed: 0 };
  const secrets = await db.from("analytics_secrets").select("tenant_id, ga_api_secret");
  if (secrets.error || !secrets.data?.length) return result;
  const secretOf = new Map(secrets.data.map((s) => [s.tenant_id as string, s.ga_api_secret as string]));

  const since = new Date(Date.now() - 90 * 86_400_000).toISOString();
  const { data, error } = await db
    .from("orders")
    .select("id, tenant_id, number, status, payment_method, items, subtotal, delivery_fee, ga_visit")
    .in("tenant_id", [...secretOf.keys()])
    .not("ga_purchase_at", "is", null)
    .is("ga_refund_at", null)
    .or("status.eq.cancelled,payment_status.eq.refunded")
    .gte("created_at", since)
    .order("created_at")
    .limit(max);
  if (error || !data?.length) return result;

  const tenants = new Map<string, TenantGa | null>();
  for (const o of data as PendingOrder[]) {
    if (!tenants.has(o.tenant_id)) tenants.set(o.tenant_id, await tenantGa(db, o.tenant_id, secretOf.get(o.tenant_id) as string));
    const t = tenants.get(o.tenant_id);
    if (!t) continue;
    const claim = await db.from("orders").update({ ga_refund_at: new Date().toISOString() }).eq("id", o.id).is("ga_refund_at", null).select("id");
    if (claim.error || !claim.data?.length) continue;
    try {
      const url = `${ENDPOINT}?measurement_id=${encodeURIComponent(t.measurementId)}&api_secret=${encodeURIComponent(t.secret)}`;
      const res = await fetch(url, { method: "POST", body: JSON.stringify(refundPayload(o, t)), signal: AbortSignal.timeout(8_000) });
      if (!res.ok) throw new Error(`GA ${res.status}`);
      result.sent++;
    } catch {
      await db.from("orders").update({ ga_refund_at: null }).eq("id", o.id);
      result.failed++;
    }
  }
  return result;
}
