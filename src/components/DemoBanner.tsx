/** Franja de la tienda en demo: avisa que todo es de prueba (ver src/lib/demo.ts). */
export function DemoBanner() {
  return (
    <p className="demo-banner no-print" role="note">
      <b>Tienda en demostración.</b> Los pedidos son de prueba: no pagues, no yapees ni dejes reclamos aquí.
    </p>
  );
}
