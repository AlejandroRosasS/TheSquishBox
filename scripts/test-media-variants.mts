// Pruebas de las copias livianas de fotos: npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { canHaveVariants, isVariant, srcSetOf, variantUrl } from "../src/lib/media.ts";

const BASE = "https://x.supabase.co/storage/v1/object/public/media/squish";

test("la copia vive al lado de la foto, en WebP", () => {
  assert.equal(variantUrl(`${BASE}/abc.jpg`, 480), `${BASE}/abc.w480.webp`);
  assert.equal(variantUrl(`${BASE}/ig/123.JPEG`, 960), `${BASE}/ig/123.w960.webp`);
  assert.equal(isVariant(`${BASE}/abc.w480.webp`), true);
  assert.equal(isVariant(`${BASE}/abc.webp`), false);
});

test("solo las fotos del bucket media pueden tener copias", () => {
  assert.equal(canHaveVariants(`${BASE}/abc.jpg`), true);
  assert.equal(canHaveVariants(`${BASE}/video/abc.mp4`), false);
  assert.equal(canHaveVariants("img/logo.png"), false);
  assert.equal(canHaveVariants("/tenants/squish/img/a.jpg"), false);
  assert.equal(canHaveVariants(`${BASE}/abc.w480.webp`), false);
});

test("srcset: copias de menor a mayor y la original con su ancho", () => {
  const src = `${BASE}/abc.jpg`;
  assert.equal(
    srcSetOf({ src, variants: [1600, 480, 960], width: 2400 }, src),
    `${BASE}/abc.w480.webp 480w, ${BASE}/abc.w960.webp 960w, ${BASE}/abc.w1600.webp 1600w, ${src} 2400w`,
  );
  // Sin ancho conocido, la original no entra (el navegador no sabría cuándo elegirla).
  assert.equal(srcSetOf({ src, variants: [480] }, src), `${BASE}/abc.w480.webp 480w`);
});

test("sin copias, o con una URL distinta a la foto, no hay srcset", () => {
  const src = `${BASE}/abc.jpg`;
  // Control positivo: con copias y la misma URL sí hay srcset.
  assert.ok(srcSetOf({ src, variants: [480] }, src));
  assert.equal(srcSetOf({ src }, src), undefined);
  assert.equal(srcSetOf({ src, variants: [] }, src), undefined);
  assert.equal(srcSetOf(undefined, src), undefined);
  assert.equal(srcSetOf({ src, variants: [480] }, "blob:local"), undefined);
});
