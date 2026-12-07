/**
 * Piezas puras de la medición de ventas en Google Analytics (sin imports, para poder probarlas con `npm test`):
 * leer las cookies de Analytics del navegador y armar el evento `purchase` que manda el servidor.
 */

export type OrderItem = { product?: string; name?: string; variant?: string; price?: number | string; qty?: number | string; list_price?: number | string; campaign?: string };
export type PendingOrder = {
  id: string;
  tenant_id: string;
  number: number;
  status: string;
  payment_method: string | null;
  items: OrderItem[];
  subtotal: number | string;
  delivery_fee: number | string | null;
  ga_visit: { client_id?: string; session_id?: string; gclid?: string; gbraid?: string; wbraid?: string } | null;
};
export type TenantItemInfo = { currency: string; category: Map<string, string>; withOptions: Set<string> };

const money = (n: unknown) => Math.round(Number(n || 0) * 100) / 100;

/**
 * Identificador anónimo del navegador (`_ga` = GA1.1.<aleatorio>.<fecha> → client_id «<aleatorio>.<fecha>») y la
 * visita actual (`_ga_<ID>`: GS2.1.s<sesión>$o… o el formato antiguo GS1.1.<sesión>.<n>…). Null sin cookie `_ga`.
 * `measurementId` elige la cookie de visita de esa propiedad; sin él, se usa la primera `_ga_…`.
 */
export function parseGaCookies(cookieHeader: string, measurementId?: string | null): { client_id: string; session_id?: string } | null {
  const cookies = new Map<string, string>();
  for (const part of cookieHeader.split(/;\s*/)) {
    const i = part.indexOf("=");
    if (i <= 0) continue;
    let v = part.slice(i + 1);
    try { v = decodeURIComponent(v); } catch {}
    cookies.set(part.slice(0, i).trim(), v);
  }
  const ga = /^GA\d\.\d+\.(\d+\.\d+)$/.exec(cookies.get("_ga") ?? "");
  if (!ga) return null;
  const key = measurementId ? `_ga_${measurementId.replace(/^G-/i, "")}` : [...cookies.keys()].find((k) => k.startsWith("_ga_"));
  const raw = (key && cookies.get(key)) || "";
  const session = /^GS2\.\d+\.s(\d+)/.exec(raw)?.[1] ?? /^GS1\.\d+\.(\d+)\./.exec(raw)?.[1];
  return { client_id: ga[1], ...(session ? { session_id: session } : {}) };
}

/** El cuerpo del evento `purchase` en el formato de comercio electrónico de GA4. */
export function purchasePayload(o: PendingOrder, t: TenantItemInfo) {
  const clientId = o.ga_visit?.client_id ?? `${Math.floor(Math.random() * 2_147_483_647)}.${Math.floor(Date.now() / 1000)}`;
  const items = (o.items ?? []).map((it, index) => {
    const price = money(it.price);
    const list = it.list_price != null ? money(it.list_price) : null;
    return {
      item_id: it.product ?? "",
      item_name: it.name ?? "",
      ...(it.product && t.category.has(it.product) ? { item_category: t.category.get(it.product) } : {}),
      ...(it.product && t.withOptions.has(it.product) && it.variant ? { item_variant: it.variant } : {}),
      price,
      quantity: Number(it.qty || 0),
      ...(list != null && list > price ? { discount: money(list - price) } : {}),
      ...(it.campaign ? { promotion_name: it.campaign } : {}),
      index,
    };
  });
  return {
    client_id: clientId,
    events: [
      {
        name: "purchase",
        params: {
          transaction_id: String(o.number).padStart(4, "0"),
          currency: t.currency,
          // Productos después de descuentos, sin delivery (los precios ya incluyen IGV).
          value: money(o.subtotal),
          shipping: money(o.delivery_fee),
          ...(o.payment_method ? { payment_type: o.payment_method } : {}),
          items,
          // Une la compra a la visita en la que se hizo el pedido (origen, campaña…).
          ...(o.ga_visit?.session_id ? { session_id: o.ga_visit.session_id } : {}),
          engagement_time_msec: 1,
        },
      },
    ],
  };
}


/**
 * Devolución total de un pedido ya contado como compra (GA4 `refund`): mismo código de pedido y el mismo valor,
 * así Analytics descuenta la venta completa. Sin `items` = devolución total.
 */
export function refundPayload(o: PendingOrder, t: TenantItemInfo) {
  const clientId = o.ga_visit?.client_id ?? `${Math.floor(Math.random() * 2_147_483_647)}.${Math.floor(Date.now() / 1000)}`;
  return {
    client_id: clientId,
    events: [
      {
        name: "refund",
        params: {
          transaction_id: String(o.number).padStart(4, "0"),
          currency: t.currency,
          value: money(o.subtotal),
          shipping: money(o.delivery_fee),
          engagement_time_msec: 1,
        },
      },
    ],
  };
}
