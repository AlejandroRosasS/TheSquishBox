// Pruebas de las reglas de comprobantes (fase 1, emisión manual en SOL). Sin base ni red.
// La concurrencia y los candados de la base se prueban aparte en scripts/test-invoicing-db.sh (Postgres local).
import { test } from "node:test";
import assert from "node:assert/strict";
import { checkNumber, checkSeries, isStale, noticeRetryDue, normalizeReceipt, parseEmails, splitIgv, validRuc } from "../src/lib/invoicing/rules.ts";

test("RUC: dígito verificador", () => {
  assert.equal(validRuc("20131312955"), true); // SUNAT
  assert.equal(validRuc("20131312954"), false);
  assert.equal(validRuc("2013131295"), false);
  assert.equal(validRuc("30131312955"), false);
});

test("factura exige RUC válido y razón social", () => {
  assert.equal(typeof normalizeReceipt({ type: "factura", doc: "123", name: "X SAC" }), "string");
  assert.equal(typeof normalizeReceipt({ type: "factura", doc: "20131312955", name: "" }), "string");
  assert.deepEqual(normalizeReceipt({ type: "factura", doc: " 20131312955 ", name: "  Mi  Empresa SAC ", address: "Av. 1" }), { type: "factura", docType: "6", doc: "20131312955", name: "Mi Empresa SAC", address: "Av. 1" });
});

test("boleta: documento opcional, DNI de 8 dígitos", () => {
  assert.deepEqual(normalizeReceipt({ type: "boleta", doc: "", name: "Ana" }), { type: "boleta", docType: "0", doc: "", name: "Ana", address: "" });
  assert.equal((normalizeReceipt({ type: "boleta", doc: "12345678", name: "Ana" }) as { docType: string }).docType, "1");
  assert.equal(typeof normalizeReceipt({ type: "boleta", docType: "1", doc: "1234", name: "Ana" }), "string");
  // Sin tipo: se trata como boleta.
  assert.equal((normalizeReceipt(undefined) as { type: string }).type, "boleta");
});

test("IGV incluido: S/ 19.90 y S/ 69.90", () => {
  assert.deepEqual(splitIgv(19.9), { base: 16.86, igv: 3.04 });
  assert.deepEqual(splitIgv(69.9), { base: 59.24, igv: 10.66 });
  for (const t of [3, 7.77, 19.9, 49.99, 69.9, 100]) {
    const s = splitIgv(t);
    assert.equal(Math.round((s.base + s.igv) * 100), Math.round(t * 100));
  }
});

test("series: SOL y propias, nunca las de la emisión automática", () => {
  assert.deepEqual(checkSeries("factura", "e001"), { ok: true, series: "E001" });
  assert.deepEqual(checkSeries("boleta", "EB01"), { ok: true, series: "EB01" });
  assert.equal(checkSeries("boleta", "E001").ok, false);
  assert.equal(checkSeries("factura", "EB01").ok, false);
  assert.equal(checkSeries("factura", "F002", { factura: "F002", boleta: "B002" }).ok, false);
  assert.equal(checkSeries("factura", "F003", { factura: "F002" }).ok, true);
});

test("correlativo", () => {
  assert.equal(checkNumber("00012"), 12);
  assert.equal(checkNumber("0"), null);
  assert.equal(checkNumber("123456789"), null);
  assert.equal(checkNumber("12a"), null);
});

test("correos del contador", () => {
  assert.deepEqual(parseEmails("A@x.pe, b@y.com\nA@x.pe"), ["a@x.pe", "b@y.com"]);
  assert.equal(typeof parseEmails("malo"), "string");
  assert.deepEqual(parseEmails(""), []);
});

test("reintento del aviso: espera creciente", () => {
  const t0 = Date.parse("2026-12-08T10:00:00Z");
  assert.equal(noticeRetryDue(1, new Date(t0).toISOString(), t0 + 14 * 60_000), false);
  assert.equal(noticeRetryDue(1, new Date(t0).toISOString(), t0 + 15 * 60_000), true);
  assert.equal(noticeRetryDue(3, new Date(t0).toISOString(), t0 + 59 * 60_000), false);
  assert.equal(noticeRetryDue(3, new Date(t0).toISOString(), t0 + 60 * 60_000), true);
  assert.equal(noticeRetryDue(20, new Date(t0).toISOString(), t0 + 12 * 3_600_000), true);
});

test("caso tomado y olvidado se marca para revisar", () => {
  const t0 = Date.parse("2026-12-08T10:00:00Z");
  assert.equal(isStale("manual", new Date(t0).toISOString(), t0 + 47 * 3_600_000), false);
  assert.equal(isStale("manual", new Date(t0).toISOString(), t0 + 49 * 3_600_000), true);
  assert.equal(isStale("issued", new Date(t0).toISOString(), t0 + 99 * 3_600_000), false);
});
