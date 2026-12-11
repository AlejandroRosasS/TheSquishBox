// Pruebas de la firma de los pedidos al hub de cobros (src/lib/billing/signature.ts). Sin base ni red.
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkSignature, parseClientKeys, sign } from "../src/lib/billing/signature.ts";

const KEY = "k".repeat(40);
const keys = parseClientKeys(JSON.stringify({ qoti: KEY }));
const NOW = 1_800_000_000;
const ts = String(NOW);
const nonce = "n0nce-1234567890ab";
const path = "/shopin/api/billing/accounts/emp-1/charges";
const body = '{"kind":"start","plan":"full","periodStart":"2026-12-10","periodEnd":"2027-01-10","amount":118}';
const good = { product: "qoti", timestamp: ts, nonce, signature: sign(KEY, ts, nonce, "POST", path, body) };

test("una firma correcta pasa (control positivo)", () => {
  assert.deepEqual(checkSignature(keys, good, "POST", path, body, NOW), { ok: true, product: "qoti" });
});

test("cualquier cambio del pedido rompe la firma", () => {
  assert.equal(checkSignature(keys, good, "POST", path, body.replace("118", "1"), NOW).ok, false);
  assert.equal(checkSignature(keys, good, "POST", path.replace("emp-1", "emp-2"), body, NOW).ok, false);
  assert.equal(checkSignature(keys, good, "PUT", path, body, NOW).ok, false);
  assert.equal(checkSignature(keys, { ...good, nonce: nonce + "x" }, "POST", path, body, NOW).ok, false);
  assert.equal(checkSignature(keys, { ...good, signature: sign("x".repeat(40), ts, nonce, "POST", path, body) }, "POST", path, body, NOW).ok, false);
});

test("la firma vence a los 5 minutos, hacia adelante y hacia atrás", () => {
  assert.equal(checkSignature(keys, good, "POST", path, body, NOW + 300).ok, true);
  assert.equal(checkSignature(keys, good, "POST", path, body, NOW + 301).ok, false);
  assert.equal(checkSignature(keys, good, "POST", path, body, NOW - 301).ok, false);
});

test("producto sin llave, o con la llave de otro, no pasa", () => {
  assert.equal(checkSignature(keys, { ...good, product: "cashin" }, "POST", path, body, NOW).ok, false);
  assert.equal(checkSignature(new Map(), good, "POST", path, body, NOW).ok, false);
});

test("faltan cabeceras: no pasa", () => {
  for (const k of ["timestamp", "nonce", "signature", "product"] as const) {
    const h = { ...good, [k]: undefined };
    assert.equal(checkSignature(keys, h, "POST", path, body, NOW).ok, false, k);
  }
});

test("BILLING_CLIENT_KEYS: ignora llaves cortas, nombres raros, shopin y JSON roto", () => {
  const m = parseClientKeys(JSON.stringify({ qoti: KEY, corta: "abc", "Mal Nombre": KEY, shopin: KEY }));
  assert.deepEqual([...m.keys()], ["qoti"]);
  assert.equal(parseClientKeys("{no es json").size, 0);
  assert.equal(parseClientKeys(undefined).size, 0);
  assert.equal(parseClientKeys("[]").size, 0);
});
