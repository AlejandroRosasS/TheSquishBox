// Pruebas de los días sin atención o sin entregas: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { blockedDaysOf, closedOnDay, limaToday, nextOpenDay, nextShippingDay, rangeLabel, shippingBlockOn } from "../src/lib/blockedDays.ts";

const sf = (blockedDays: unknown) => ({ checkout: { blockedDays } }) as never;
const list = blockedDaysOf(sf([
  { id: "a", from: "2026-12-25", to: "2026-12-25", kind: "closed", note: "Navidad" },
  { id: "b", from: "2026-12-28", to: "2026-12-26", kind: "noShipping", note: "" },
  { id: "c", from: "2026-12-29", to: "2026-12-29", kind: "noDelivery", note: "Feria" },
  { from: "mal" },
]));

test("normaliza: descarta fechas malas y ordena desde ≤ hasta", () => {
  assert.equal(list.length, 3);
  assert.deepEqual([list[1].from, list[1].to], ["2026-12-26", "2026-12-28"]);
  assert.deepEqual(blockedDaysOf(sf(undefined)), []);
});

test("cerrado: no hay ventas y vuelve al día siguiente libre", () => {
  assert.equal(closedOnDay(list, "2026-12-25")?.id, "a");
  assert.equal(closedOnDay(list, "2026-12-26"), null);
  assert.equal(nextOpenDay(list, "2026-12-25"), "2026-12-26");
});

test("entregas: sin delivery bloquea solo delivery; sin entregas bloquea ambos", () => {
  assert.equal(shippingBlockOn(list, "2026-12-29", "pickup"), null);
  assert.equal(shippingBlockOn(list, "2026-12-29", "delivery")?.id, "c");
  assert.equal(shippingBlockOn(list, "2026-12-27", "pickup")?.id, "b");
  assert.equal(nextShippingDay(list, "2026-12-25", "delivery"), "2026-12-30");
  assert.equal(nextShippingDay(list, "2026-12-25", "pickup"), "2026-12-29");
});

test("textos y hora de Lima", () => {
  assert.equal(rangeLabel({ from: "2026-12-25", to: "2026-12-25" }), "25 de diciembre");
  assert.equal(rangeLabel({ from: "2026-12-30", to: "2027-01-02" }), "del 30 de diciembre al 2 de enero");
  assert.equal(limaToday(new Date("2026-12-19T03:00:00Z")), "2026-12-18");
});
