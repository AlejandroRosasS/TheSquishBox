import type { ReactNode } from "react";
import type { TenantBundle } from "@/tenants";
import type { EnabledCustomPage } from "@/lib/customPages";
import { ArrangementStorePage } from "./configurador-arreglos/StorePage";

/** Pantalla de la tienda de cada página a medida, por clave de módulo (ver src/lib/customPages.ts). null = no hay. */
export function renderStorePage(bundle: TenantBundle, page: EnabledCustomPage): ReactNode | null {
  switch (page.key) {
    case "configurador-arreglos":
      return <ArrangementStorePage bundle={bundle} page={page} />;
    default:
      return null;
  }
}
