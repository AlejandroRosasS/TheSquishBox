import type { InventoryData, SupplyState } from "@/lib/inventory";

/**
 * Resumen de insumos para el Asesor IA (Inventario y Cotizador): nombre, unidad, stock, mínimo, costo promedio,
 * merma y proveedor con sus días de entrega. Sin notas ni contactos de proveedores.
 */
export function supplySummary(d: InventoryData, states: Map<string, SupplyState>) {
  const sup = new Map(d.suppliers.map((s) => [s.id, s]));
  return d.supplies
    .filter((s) => !s.archived)
    .slice(0, 150)
    .map((s) => {
      const st = states.get(s.id);
      const last = st?.last?.supplierId ? sup.get(st.last.supplierId) : undefined;
      return {
        insumo: s.name,
        categoria: s.category || undefined,
        unidad: s.unit,
        stock: st?.stock ?? 0,
        minimo: s.minStock ?? undefined,
        costoPromedio: st?.avgCost ?? 0,
        mermaPct: s.wastePct ?? undefined,
        compra: s.purchaseUnits.length ? s.purchaseUnits.map((u) => `1 ${u.name} = ${u.factor} ${s.unit}`).join(", ") : undefined,
        proveedor: last ? { nombre: last.name, origen: last.origin, diasEntrega: last.leadDays ?? undefined } : undefined,
      };
    });
}
