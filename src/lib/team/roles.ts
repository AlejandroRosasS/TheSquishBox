/** Perfiles del equipo de una marca (tenant_members.role). Lo comparten el panel y el servidor. */
export type Role = "owner" | "admin" | "staff" | "reviewer";
/** Perfiles que se pueden elegir al invitar o cambiar un perfil. «reviewer» no está: se asigna a mano. */
export type AssignableRole = Exclude<Role, "reviewer">;

export const ROLES: { id: AssignableRole; label: string; summary: string; can: string[]; cannot: string[] }[] = [
  {
    id: "owner",
    label: "Dueño",
    summary: "Todo el panel, más invitar, cambiar perfiles y quitar accesos.",
    can: ["Todo lo de Administrador", "Invitar personas y quitar accesos", "Cambiar perfiles y mandar enlaces de contraseña"],
    cannot: [],
  },
  {
    id: "admin",
    label: "Administrador",
    summary: "Todo el panel: tienda, textos, apariencia y ajustes. Ve el equipo pero no lo cambia.",
    can: ["Pedidos, productos, inventario y ventas", "Apariencia, textos, fotos y SEO", "Notificaciones y ajustes"],
    cannot: ["Invitar o quitar usuarios"],
  },
  {
    id: "staff",
    label: "Ventas",
    summary: "El día a día: pedidos, clientes, productos, inventario, ventas, Instagram, reseñas y reclamaciones.",
    can: ["Pedidos y pedidos especiales", "Productos, precios e inventario", "Ventas, Instagram y reclamaciones"],
    cannot: ["Cambiar la tienda (apariencia, textos, fotos, SEO)", "Notificaciones, ajustes y usuarios"],
  },
];

/** Perfil que se puede asignar desde el panel (invitar, cambiar perfil). */
export const isRole = (v: unknown): v is AssignableRole => v === "owner" || v === "admin" || v === "staff";
/** Cualquier perfil guardado en la base, incluido el oculto «reviewer». */
export const isMemberRole = (v: unknown): v is Role => isRole(v) || v === "reviewer";
export const roleLabel = (r: Role) => (r === "reviewer" ? "Revisor" : ROLES.find((x) => x.id === r)?.label ?? r);

/** Puede cambiar la tienda y la configuración (en la base: is_manager). */
export const isManager = (r: Role) => r === "owner" || r === "admin";

/** Secciones que ve el perfil Ventas. El resto del panel es para Dueño y Administrador. */
const STAFF_SECTIONS = ["/admin/pedidos", "/admin/mensajes", "/admin/clientes", "/admin/citas", "/admin/fiestas", "/admin/productos", "/admin/inventario", "/admin/instagram", "/admin/ventas", "/admin/reclamaciones", "/admin/resenas", "/admin/perfil"];

/**
 * Perfil oculto «Revisor» (reviewer): para que un tercero (p. ej. Culqi al revisar el cobro de planes) vea solo
 * Ajustes y pueda pagar el plan. No aparece al invitar: se asigna en la base y se quita desde Usuarios.
 * En la base no es gerencia (is_manager), así que no puede guardar cambios de la tienda.
 */
export const REVIEWER_HOME = "/admin/ajustes";

export function canSee(role: Role, path: string): boolean {
  if (role === "reviewer") return path === REVIEWER_HOME || path.startsWith(`${REVIEWER_HOME}/`);
  if (isManager(role)) return true;
  if (path === "/admin" || path === "/admin/") return true;
  return STAFF_SECTIONS.some((s) => path === s || path.startsWith(`${s}/`));
}
