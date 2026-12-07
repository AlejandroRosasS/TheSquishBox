// Pruebas de la taxonomía de Google Shopping (buscador del admin y feed): npm test
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseTaxonomy, searchTaxonomy, taxonomyUrl, xmlText } from "../src/lib/googleTaxonomy.ts";

const SAMPLE = `# Google_Product_Taxonomy_Version: 2021-09-21
1239 - Juegos y juguetes
1253 - Juegos y juguetes > Juguetes
3074 - Juegos y juguetes > Juguetes > Juguetes antiestrés
499713 - Deportes > Fitness > Pelotas de ejercicio
\r
`;

test("lee la lista oficial (id - ruta) e ignora la versión y líneas vacías", () => {
  const list = parseTaxonomy(SAMPLE);
  assert.equal(list.length, 4);
  assert.deepEqual(list[2], { id: "3074", path: "Juegos y juguetes > Juguetes > Juguetes antiestrés" });
  assert.equal(taxonomyUrl(), "https://www.google.com/basepages/producttype/taxonomy-with-ids.es-ES.txt");
});

test("busca sin tildes, con todas las palabras y primero la categoría en sí", () => {
  const list = parseTaxonomy(SAMPLE);
  assert.deepEqual(searchTaxonomy(list, "antiestres").map((e) => e.id), ["3074"]);
  assert.deepEqual(searchTaxonomy(list, "juguetes").map((e) => e.id), ["1239", "1253", "3074"]);
  assert.deepEqual(searchTaxonomy(list, "juguetes pelotas"), []);
  assert.deepEqual(searchTaxonomy(list, "3074").map((e) => e.id), ["3074"]);
  assert.deepEqual(searchTaxonomy(list, "  "), []);
});

test("escapa texto para el XML del feed", () => {
  assert.equal(xmlText(`Caja "Rosa" & <oro>\u0001`), "Caja &quot;Rosa&quot; &amp; &lt;oro&gt;");
});
