// Pruebas de las monedas del hub (src/lib/billing/currency.ts) y del aviso al producto (notify.ts). Sin base ni red.
import { test } from "node:test";
import assert from "node:assert/strict";
import { chargeCurrency, hubCurrencies, money } from "../src/lib/billing/currency.ts";
import { notificationBody } from "../src/lib/billing/notifyBody.ts";
import { checkSignature, parseClientKeys, signedHeaders } from "../src/lib/billing/signature.ts";

test("sin ajuste, el hub cobra solo soles", () => {
  assert.deepEqual(hubCurrencies(undefined), ["PEN"]);
  assert.deepEqual(hubCurrencies({ currencies: ["USD"] }), ["PEN", "USD"]);
  assert.deepEqual(hubCurrencies({ currencies: ["EUR", "USD", "USD"] }), ["PEN", "USD"]);
});

test("sin currency en el pedido: soles, como antes", () => {
  assert.equal(chargeCurrency(undefined, ["PEN"]), "PEN");
  assert.equal(chargeCurrency("", ["PEN"]), "PEN");
});

test("dólares solo si el hub los cobra (control positivo y negativo)", () => {
  assert.equal(chargeCurrency("USD", ["PEN", "USD"]), "USD");
  const no = chargeCurrency("USD", ["PEN"]);
  assert.notEqual(no, "PEN", "nunca cae a soles con el número de otra moneda");
  assert.match(String(no), /todavía no cobra en USD/);
});

test("una moneda desconocida es error", () => {
  assert.match(String(chargeCurrency("EUR", ["PEN", "USD"])), /PEN o USD/);
  assert.match(String(chargeCurrency("usd", ["PEN", "USD"])), /PEN o USD/);
});

test("formato con moneda", () => {
  assert.equal(money(19.9, "PEN"), "S/ 19.90");
  assert.equal(money(35.4, "USD"), "US$ 35.40");
  assert.equal(money(3, undefined), "S/ 3.00");
});

const KEY = "q".repeat(40);
const ROW = { id: 7, product: "qoti", account_id: 1, kind: "renewal", plan: "full", amount: 35.4, currency: "USD", period_start: "2027-01-10", period_end: "2027-02-10", live: false };

test("aviso al producto: firmado y verificable con su llave", () => {
  const body = JSON.stringify(notificationBody("qoti", { event: "charge.paid", attempt: 7, chargeId: "chr_test_1", invoiceId: 3 }, ROW, "tenant-1"));
  const h = signedHeaders(KEY, "qoti", "POST", "https://qoti.example/api/hub/aviso?x=1", body);
  const keys = parseClientKeys(JSON.stringify({ qoti: KEY }));
  const hdr = { product: h["x-billing-product"], timestamp: h["x-billing-timestamp"], nonce: h["x-billing-nonce"], signature: h["x-billing-signature"] };
  assert.deepEqual(checkSignature(keys, hdr, "POST", "/api/hub/aviso?x=1", body), { ok: true, product: "qoti" });
  assert.equal(checkSignature(keys, hdr, "POST", "/api/hub/aviso", body).ok, false, "la query es parte de la firma");
  const b = JSON.parse(body);
  assert.deepEqual([b.externalId, b.currency, b.status, b.amount], ["tenant-1", "USD", "paid", 35.4]);
});
