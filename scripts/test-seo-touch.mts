// Qué productos y líneas cuentan como modificados (lastmod del sitemap) al publicar SEO: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { seoChanges } from "../src/lib/admin/seoTouch.ts";

test("solo los productos y líneas cuyo SEO cambió", () => {
  const prev = { products: { a: { title: "A" }, b: { title: "B" } }, pages: { home: { title: "x", description: "" }, "linea:cajas": { title: "C", description: "" } } };
  const next = { products: { a: { title: "A nuevo" }, b: { title: "B" } }, pages: { home: { title: "y", description: "" }, "linea:cajas": { title: "C2", description: "" } } };
  assert.deepEqual(seoChanges(prev, next), { products: ["a"], lines: ["cajas"] });
});

test("foto y categoría de Google también cuentan", () => {
  const next = { googleImages: { c: "img/c.jpg" }, googleCategories: { products: { d: { id: 1 } }, lines: { mystery: { id: 2 } } } };
  assert.deepEqual(seoChanges({}, next as never), { products: ["c", "d"], lines: ["mystery"] });
});

test("sin cambios, nada", () => {
  const doc = { products: { a: { title: "A" } } };
  assert.deepEqual(seoChanges(doc, structuredClone(doc)), { products: [], lines: [] });
});
