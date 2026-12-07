// Pruebas de los planes (Free, Pro, Deluxe): npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PLANS, meters, nextPlan, overLimit, plansFrom, rulesFrom, topPct, usageFromRpc } from "../src/lib/plans.ts";

test("planes: valores por defecto y null = sin límite", () => {
  const p = plansFrom({ deluxe: { price: 70, orders: null } });
  assert.equal(p.deluxe.price, 70);
  assert.equal(p.deluxe.orders, null);
  assert.equal(p.free.storageMb, DEFAULT_PLANS.free.storageMb);
});

test("reglas: fuera de rango vuelve al valor por defecto", () => {
  assert.equal(rulesFrom({ overMonths: 3 }).overMonths, 3);
  assert.equal(rulesFrom({ overMonths: 0 }).overMonths, 2);
  assert.equal(rulesFrom({ nearPct: 120 }).nearPct, 80);
});

test("tope: visitas o pedidos, no el espacio", () => {
  const free = DEFAULT_PLANS.free;
  assert.equal(overLimit(3001, 0, free), true);
  assert.equal(overLimit(10, 31, free), true);
  assert.equal(overLimit(3000, 30, free), false);
  assert.equal(overLimit(10 ** 9, 10 ** 9, DEFAULT_PLANS.deluxe), true); // deluxe: visitas con tope
  assert.equal(nextPlan("free"), "pro");
  assert.equal(nextPlan("deluxe"), null);
});

test("cerca del tope y barras", () => {
  const u = usageFromRpc({ plan: "free", storage_mb: 45, visits: 100, orders: 1, limits: null, rules: null })!;
  assert.equal(Math.round(topPct(u, u.plans.free)), 90);
  const m = meters(u);
  assert.equal(m[0].level, "near");
  assert.equal(m[1].left, "Te quedan 2,900");
});
