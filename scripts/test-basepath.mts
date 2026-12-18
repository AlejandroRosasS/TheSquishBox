import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeBasePath } from "../src/lib/basePath.ts";

test("subcarpeta: se normaliza o se descarta", () => {
  assert.equal(normalizeBasePath(undefined), "");
  assert.equal(normalizeBasePath(""), "");
  assert.equal(normalizeBasePath("/shopin/demo"), "/shopin/demo");
  assert.equal(normalizeBasePath("shopin/demo/"), "/shopin/demo");
  assert.equal(normalizeBasePath("/Shopin Demo"), "");
  assert.equal(normalizeBasePath("https://x.com/a"), "");
});

test("con subcarpeta: rutas propias la llevan una sola vez; externas quedan igual", async () => {
  process.env.NEXT_PUBLIC_BASE_PATH = "/shopin/demo";
  const m = await import(`../src/lib/basePath.ts?con=${Date.now()}`);
  assert.equal(m.withBase("/tienda"), "/shopin/demo/tienda");
  assert.equal(m.withBase("/"), "/shopin/demo/");
  assert.equal(m.withBase("/shopin/demo/tenants/x.png"), "/shopin/demo/tenants/x.png");
  assert.equal(m.withBase("https://cdn.com/x.png"), "https://cdn.com/x.png");
  assert.equal(m.withBase("//cdn.com/x.png"), "//cdn.com/x.png");
  assert.equal(m.absoluteFrom("https://www.prep4sales.com/shopin/demo", "/p/casco"), "https://www.prep4sales.com/shopin/demo/p/casco");
  assert.equal(m.absoluteFrom("https://www.prep4sales.com/shopin/demo", "/shopin/demo/tenants/x.png"), "https://www.prep4sales.com/shopin/demo/tenants/x.png");
});

test("sin subcarpeta (Squish, Bloom): todo igual que antes", async () => {
  delete process.env.NEXT_PUBLIC_BASE_PATH;
  const m = await import(`../src/lib/basePath.ts?sin=${Date.now()}`);
  assert.equal(m.BASE_PATH, "");
  assert.equal(m.withBase("/tienda"), "/tienda");
  assert.equal(m.absoluteFrom("https://www.squish.pe", "/p/x"), "https://www.squish.pe/p/x");
});
