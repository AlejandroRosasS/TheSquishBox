import type { PlatformRole } from "./access";

/** Perfiles de Shopin: qué ve cada uno. Se usan en Shopin › Usuarios y en los correos de invitación. */
export const PLATFORM_ROLES: { role: PlatformRole; label: string; help: string }[] = [
  { role: "owner", label: "Dueño", help: "Ve y cambia todo, incluidos usuarios, planes, cobros y comprobantes." },
  { role: "support", label: "Soporte", help: "Ve las marcas, su salud y los avisos técnicos. No cambia planes, cobros ni comprobantes." },
  { role: "accountant", label: "Contador", help: "Solo entra a Comprobantes: registra serie y número de cada comprobante." },
];

export const isPlatformRole = (v: unknown): v is PlatformRole => v === "owner" || v === "support" || v === "accountant";
export const platformRoleLabel = (r: PlatformRole) => PLATFORM_ROLES.find((x) => x.role === r)?.label ?? r;
