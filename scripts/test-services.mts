// Pruebas de los servicios adicionales (periodos de cobro): npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { servicePeriodEnd } from "../src/lib/billing/math.ts";

test("servicios: pago único no tiene periodo", () => {
  assert.equal(servicePeriodEnd("2026-12-16", "once"), "2026-12-16");
});

test("servicios: mensual suma un mes y respeta fin de mes", () => {
  assert.equal(servicePeriodEnd("2026-12-16", "monthly"), "2027-01-16");
  assert.equal(servicePeriodEnd("2027-01-31", "monthly"), "2027-02-28");
});

test("servicios: anual suma 12 meses", () => {
  assert.equal(servicePeriodEnd("2026-12-16", "yearly"), "2027-12-16");
  assert.equal(servicePeriodEnd("2028-02-29", "yearly"), "2029-02-28");
});
