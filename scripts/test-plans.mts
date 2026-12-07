// Pruebas de los planes (Free, Pro, Deluxe): npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { DEFAULT_PLANS, isCut, meters, monthStartIso, nextPlan, overLimit, plansFrom, rulesFrom, topPct, usageFromRpc } from "../src/lib/plans.ts";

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
  const c = (visits: number, orders: number, emails = 0, telegram = 0) => ({ visits, orders, emails, telegram });
  assert.equal(overLimit(c(3001, 0), free), true);
  assert.equal(overLimit(c(10, 31), free), true);
  assert.equal(overLimit(c(3000, 30), free), false);
  assert.equal(overLimit(c(10, 1, 101), free), true); // correos sobre el tope
  assert.equal(overLimit(c(10, 1, 100, 300), free), false);
  assert.equal(overLimit(c(10, 1, 0, 301), free), true);
  assert.equal(overLimit(c(10, 1, 10 ** 6, 10 ** 6), DEFAULT_PLANS.deluxe), false); // deluxe: avisos sin límite
  assert.equal(overLimit(c(10 ** 9, 10 ** 9), DEFAULT_PLANS.deluxe), true); // deluxe: visitas con tope
  assert.equal(nextPlan("free"), "pro");
  assert.equal(nextPlan("deluxe"), null);
});

test("tope de avisos: corta al llegar", () => {
  const q = { plan: "free" as const, used: { email: 100, telegram: 299 }, max: { email: 100, telegram: 300 } };
  assert.equal(isCut(q, "email"), true);
  assert.equal(isCut(q, "telegram"), false);
  assert.equal(isCut(q, "whatsapp"), false);
  assert.equal(isCut({ ...q, max: { email: null, telegram: null } }, "email"), false);
  assert.equal(monthStartIso(Date.parse("2026-12-01T04:59:00Z")), "2026-11-01T05:00:00.000Z");
  assert.equal(monthStartIso(Date.parse("2026-12-01T05:00:00Z")), "2026-12-01T05:00:00.000Z");
});

test("cerca del tope y barras", () => {
  const u = usageFromRpc({ plan: "free", storage_mb: 45, visits: 100, orders: 1, limits: null, rules: null })!;
  assert.equal(Math.round(topPct(u, u.plans.free)), 90);
  const m = meters(u);
  assert.equal(m[0].level, "near");
  assert.equal(m[1].left, "Te quedan 2,900");
});
