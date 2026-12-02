"use client";

import { FORMATS, OTHER_IMAGES, SLOTS, idealSize, slotSpec, type FormatId, type ImageSpec, type Slot } from "@/lib/media";
import { HelpLink } from "./HelpLink";

/**
 * Tamaño ideal de cada imagen de la tienda, visible junto a cada carga del admin.
 * Estándar del panel: toda carga de imagen muestra su tamaño ideal (ancho × alto en px y forma)
 * y un «¿Qué es esto?» con dónde se ve y cómo dejarla así. Las medidas salen de `lib/media.ts`.
 */

/** «Ideal: 1080 × 1350 px» para una foto con formato. */
export function IdealSize({ format, prefix = "Tamaño ideal" }: { format: FormatId; prefix?: string }) {
  return (
    <span className="a-cap">
      {prefix}: <b style={{ color: "var(--a-text)" }}>{idealSize(format)}</b> <span className="sr-only">(ancho por alto), </span>· {FORMATS[format].label.toLowerCase()}
    </span>
  );
}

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

/** Ayuda de una sección con formato (portada, accesos, producto…). */
export function SlotSizeHelp({ slot }: { slot: Slot }) {
  return <SizeHelp specs={slotSpec(slot)} />;
}

/** Tabla con el tamaño ideal de todas las imágenes de la tienda. */
export function ImageSizesTable() {
  const rows: ImageSpec[] = [...Object.values(SLOTS).flatMap((s) => slotSpec(s)), ...Object.values(OTHER_IMAGES)];
  return (
    <div style={{ overflowX: "auto" }}>
      <table className="a-sizes">
        <thead><tr><th scope="col">Imagen</th><th scope="col">Tamaño ideal (ancho × alto)</th><th scope="col">Forma</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}><td>{r.label}</td><td><b>{r.size}</b></td><td>{r.shape}</td></tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** «Ver tamaños ideales»: la tabla completa con la explicación general. */
export function ImageSizesGuide() {
  return (
    <HelpLink title="Tamaño ideal de cada imagen de la tienda" label="¿Cómo dejo mi foto así?">
      <General />
    </HelpLink>
  );
}
