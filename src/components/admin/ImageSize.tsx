"use client";

import { FORMATS, OTHER_IMAGES, idealSize, slotSpec, type FormatId, type ImageSpec, type Slot } from "@/lib/media";
import { HelpLink } from "./HelpLink";

/**
 * Tamaño ideal de cada imagen de la tienda, visible junto a cada carga del admin.
 * Estándar del panel: toda carga de imagen muestra su tamaño ideal (ancho × alto en px y forma)
 * y un «¿Qué es esto?» con dónde se ve y cómo dejarla así. Las medidas salen de `lib/media.ts`.
 */

function General() {
  return (
    <>
      <p>El <b>tamaño ideal</b> se da en píxeles, <b>ancho × alto</b>. Con esa medida la foto se ve nítida en celulares y pantallas grandes sin pesar de más.</p>
      <p>Si tu foto es más grande pero tiene la misma forma (proporción), también sirve: la tienda la achica sola. Si tiene otra forma, la tienda la recorta para llenar el espacio, y con <b>Encuadrar</b> eliges qué parte se ve.</p>
      <p><b>Cómo dejarla así:</b> en Canva, «Crear un diseño» › «Tamaño personalizado» con esas medidas; o en el celular, al editar la foto, «Recortar» con la proporción indicada (4:5, 1:1…).</p>
      <p>Para fotos usa JPG o WebP (PNG solo si necesitas fondo transparente, como en el logo). Lo ideal es que pese menos de 1 MB.</p>
    </>
  );
}

function SpecRows({ specs }: { specs: ImageSpec[] }) {
  return (
    <ul className="stack g2" style={{ margin: 0, padding: 0, listStyle: "none" }}>
      {specs.map((s) => (
        <li key={s.label} className="stack g1">
          <span><b>{s.label}:</b> {s.size} · {s.shape}</span>
        </li>
      ))}
    </ul>
  );
}

/** «¿Qué es esto?» con el detalle de una imagen: tamaño, dónde se ve y consejo. */
export function SizeHelp({ specs }: { specs: ImageSpec[] }) {
  const first = specs[0];
  return (
    <HelpLink title={`Tamaño ideal · ${first.label.split(" · ")[0]}`}>
      <SpecRows specs={specs} />
      <p><b>Dónde se ve:</b> {first.where}</p>
      {first.tip && <p><b>Consejo:</b> {first.tip}</p>}
      <General />
    </HelpLink>
  );
}

/** Línea con el tamaño ideal + ayuda, para cargas que no son fotos con formato (logo, QR, insumos). */
export function ImageSizeHint({ spec }: { spec: keyof typeof OTHER_IMAGES }) {
  const s: ImageSpec = OTHER_IMAGES[spec];
  return (
    <span className="row g2 wrap-row" style={{ alignItems: "center" }}>
      <span className="a-cap">Tamaño ideal: <b style={{ color: "var(--a-text)" }}>{s.size}</b> · {s.shape}</span>
      <SizeHelp specs={[s]} />
    </span>
  );
}

/** Medidas ideales de una sección, siempre para escritorio y para celular. */
export function SlotSizes({ slot }: { slot: Slot }) {
  const rows: [string, FormatId][] = [["Escritorio", slot.d], ["Celular", slot.m]];
  return (
    <dl className="a-dims">
      {rows.map(([who, f]) => (
        <div key={who}>
          <dt>{who}</dt>
          <dd><b>{idealSize(f)}</b> · {FORMATS[f].label.toLowerCase()}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Ayuda de una sección con formato (portada, accesos, producto…). */
export function SlotSizeHelp({ slot }: { slot: Slot }) {
  return <SizeHelp specs={slotSpec(slot)} />;
}
