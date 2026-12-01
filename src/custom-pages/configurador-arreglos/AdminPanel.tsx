"use client";

/**
 * Panel a medida del configurador de arreglos. Por ahora el esqueleto: lo que se configurará aquí
 * (bandas, insumos, simulador, paletas, fotos) llega en las siguientes partes.
 */
const PARTS = [
  { title: "Bandas de precio", text: "Tres bandas con su nombre y rango de precio. Cada banda decide qué flores e insumos ve el cliente." },
  { title: "Insumos del configurador", text: "Flores, floreros y extras tomados del inventario, con foto y color. Aquí ves costo, precio y margen de cada uno." },
  { title: "Simulador", text: "Arma combinaciones y mira cuánto suman el costo, el precio y el margen, y si caben en su banda." },
  { title: "Paletas preferidas", text: "Combinaciones de colores con nombre que el cliente puede elegir en vez de escoger flor por flor." },
  { title: "Fotos del cliente", text: "Hasta 3 fotos de referencia. Se envían por Telegram y correo, y se borran al confirmarse el envío o a los 3 días." },
];

export function ArrangementAdminPanel() {
  return (
    <div className="a-grid2 am-grid">
      {PARTS.map((p) => (
        <section key={p.title} className="a-card" aria-label={p.title}>
          <div className="row between g3">
            <h2 className="a-h2">{p.title}</h2>
            <span className="st prep">Próximamente</span>
          </div>
          <p className="a-cap">{p.text}</p>
        </section>
      ))}
    </div>
  );
}
