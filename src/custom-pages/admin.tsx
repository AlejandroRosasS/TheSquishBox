"use client";

import type { ComponentType } from "react";
import { ArrangementAdminPanel } from "./configurador-arreglos/AdminPanel";

/** Panel aparte de cada página a medida, por clave de módulo (ver src/lib/customPages.ts). */
export const ADMIN_PANELS: Record<string, ComponentType> = {
  "configurador-arreglos": ArrangementAdminPanel,
};
