import { test } from "node:test";
import assert from "node:assert/strict";
import { envSiteUrl } from "../src/lib/siteUrl.ts";
import { blankProduct, ensureLine, freeId, productFromPost } from "../src/lib/admin/newProduct.ts";

test("SITE_URL: solo dominios de verdad", () => {
  assert.equal(envSiteUrl("https://demo.minimaquetas.com/"), "https://demo.minimaquetas.com");
  assert.equal(envSiteUrl("demo.minimaquetas.com"), "https://demo.minimaquetas.com");
  assert.equal(envSiteUrl("http://localhost:3000"), "http://localhost:3000");
  assert.equal(envSiteUrl("demo"), null);
  assert.equal(envSiteUrl("https://demo"), null);
  assert.equal(envSiteUrl("https://<dominio>"), null);
  assert.equal(envSiteUrl(""), null);
  assert.equal(envSiteUrl(undefined), null);
});

test("marca nueva sin líneas: se crea «Productos»", () => {
  const empty = { lines: [], products: [], costs: {}, lineNotes: {} };
  const r = ensureLine(empty);
  assert.equal(r.line, "productos");
  assert.equal(r.catalog.lines.length, 1);
  const withLines = { ...empty, lines: [{ id: "cajas", name: "Cajas", order: 1 }] };
  assert.equal(ensureLine(withLines, "nope").line, "cajas");
  assert.equal(ensureLine(withLines).catalog, withLines);
});

test("ids libres y nunca «nuevo»", () => {
  assert.equal(freeId("Caja Grande", new Set()), "caja-grande");
  assert.equal(freeId("Caja Grande", new Set(["caja-grande"])), "caja-grande-2");
  assert.equal(freeId("Nuevo", new Set()), "nuevo-2");
  assert.equal(blankProduct("x").status, "draft");
});

test("post a producto: precios solo si el caption los dice", () => {
  const p = productFromPost({ id: "p1", img: "a.jpg", kind: "new", name: "Caja", caption: "Linda caja" }, { id: "caja", line: "l" });
  assert.equal(p.variants.length, 1);
  assert.equal(p.variants[0].price, 0);
  assert.equal(p.status, "draft");
  assert.equal(p.description, "Linda caja");
  const q = productFromPost({ id: "p2", img: "b.jpg", kind: "new", name: "Set", variants: ["S", "M"], prices: [10, null] }, { id: "set", line: "l" });
  assert.deepEqual(q.variants.map((v) => v.price), [10, 0]);
  assert.equal(q.kind, "options");
});

import { has, parseDoh } from "../src/lib/shopin/dns.ts";

test("DNS: lee TXT con y sin comillas, NXDOMAIN = sin registros", () => {
  const r = parseDoh({ Status: 0, Answer: [{ name: "x.com.", type: 16, data: '"google-site-verification=abc"' }, { name: "x.com.", type: 16, data: "v=spf1 include:amazonses.com ~all" }] });
  assert.equal(has(r, (v) => v.startsWith("google-site-verification=")), true);
  assert.equal(has(r, (v) => v.startsWith("v=spf1")), true);
  assert.deepEqual(parseDoh({ Status: 3 }), { ok: true, values: [], types: [] });
  assert.equal(has(parseDoh({ Status: 2 }), () => true), null);
});
