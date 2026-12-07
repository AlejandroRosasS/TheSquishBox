// Pruebas de la medición de ventas en Google Analytics: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseGaCookies, purchasePayload, refundPayload, type PendingOrder } from "../src/lib/gaMeasure.ts";

test("lee client_id y sesión de las cookies de Analytics (formato nuevo y antiguo)", () => {
  assert.deepEqual(parseGaCookies("x=1; _ga=GA1.1.123456789.1764550000; _ga_AB12CD=GS2.1.s1764551234$o3$g1$t1764551300$j60$l0$h0"), {
    client_id: "123456789.1764550000",
    session_id: "1764551234",
  });
  assert.deepEqual(parseGaCookies("_ga=GA1.2.42.1700000000; _ga_ZZ=GS1.1.1700000999.5.1.1700001000.0.0.0", "G-ZZ"), {
    client_id: "42.1700000000",
    session_id: "1700000999",
  });
  // Sin la cookie de visita: solo el navegador.
  assert.deepEqual(parseGaCookies("_ga=GA1.1.42.1700000000", "G-OTRO"), { client_id: "42.1700000000" });
  // Sin Analytics (o cookies bloqueadas): nada.
  assert.equal(parseGaCookies("cart=1"), null);
  assert.equal(parseGaCookies("_ga=algo-raro"), null);
});

const order: PendingOrder = {
  id: "uuid",
  tenant_id: "t",
  number: 7,
  status: "new",
  payment_method: "yape",
  items: [
    { product: "caja-sorpresa", name: "Caja sorpresa", variant: "Grande", price: "59.00", qty: 2, list_price: "69.00", campaign: "Navidad" },
    { product: "caja-sorpresa", name: "Caja sorpresa", variant: "Grande", price: "69.00", qty: 1 },
    { product: "mochi", name: "Mochi", variant: "Único", price: 12.5, qty: 3 },
  ],
  subtotal: "224.50",
  delivery_fee: "10.00",
  ga_visit: { client_id: "123.456", session_id: "789" },
};
const t = { currency: "PEN", category: new Map([["caja-sorpresa", "Cajas"]]), withOptions: new Set(["caja-sorpresa"]) };

test("purchase: código del pedido, valor sin delivery, descuento por unidad y visita unida", () => {
  const p = purchasePayload(order, t);
  assert.equal(p.client_id, "123.456");
  const e = p.events[0];
  assert.equal(e.name, "purchase");
  assert.equal(e.params.transaction_id, "0007");
  assert.equal(e.params.currency, "PEN");
  assert.equal(e.params.value, 224.5);
  assert.equal(e.params.shipping, 10);
  assert.equal(e.params.session_id, "789");
  assert.deepEqual(e.params.items[0], {
    item_id: "caja-sorpresa", item_name: "Caja sorpresa", item_category: "Cajas", item_variant: "Grande",
    price: 59, quantity: 2, discount: 10, promotion_name: "Navidad", index: 0,
  });
  // Producto sin opciones: sin variante; sin categoría conocida: sin categoría.
  assert.equal("item_variant" in e.params.items[2], false);
  assert.equal("item_category" in e.params.items[2], false);
  assert.equal("discount" in e.params.items[1], false);
});

test("purchase sin cookies: client_id generado y sin sesión; recojo = envío 0", () => {
  const p = purchasePayload({ ...order, ga_visit: null, delivery_fee: null }, t);
  assert.match(p.client_id, /^\d+\.\d+$/);
  assert.equal("session_id" in p.events[0].params, false);
  assert.equal(p.events[0].params.shipping, 0);
});

test("refund: devolución total con el mismo código y valor de la compra", () => {
  const r = refundPayload({ ...order, status: "cancelled" }, t);
  assert.equal(r.client_id, "123.456");
  assert.equal(r.events[0].name, "refund");
  assert.deepEqual(r.events[0].params, { transaction_id: "0007", currency: "PEN", value: 224.5, shipping: 10, engagement_time_msec: 1 });
});
