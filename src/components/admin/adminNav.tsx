import type { ReactNode } from "react";
import { AICalendar, AIUsers, AIBell, AIBox, AILayers, AIChart, AIGlobe, AIStore, AIHome, AIInstagram, AIOrders, AIPalette, AISettings, AIText, AIImage, AIBook, AIStar, AIWand, AISparkle, AIHeart, AIMail } from "./AdminIcons";

/**
 * Menú lateral del admin, estándar para todas las marcas.
 * Grupos desplegables (key estable: se recuerda abierto/cerrado en el navegador) e ítems con subopciones (`children`).
 * Un ítem con 2 o más hijos se despliega debajo de su padre; con 0 o 1 se muestra como link simple.
 * Para agregar una subopción (p. ej. SEO › Google) basta sumar un hijo aquí: AdminShell no cambia.
 */
export type NavItem = { href: string; label: string; icon?: ReactNode; count?: number; exact?: boolean; children?: NavItem[] };
export type NavGroup = { key: string; label?: string; items: NavItem[] };

export type NavInput = {
  counts: { orders: number; newPosts: number; messages?: number; appointments?: number };
  /** Hay formulario de Contacto: aparece Mensajes. */
  messages?: boolean;
  inventory: boolean;
  custom: { href: string; label: string }[];
};

export function adminNav({ counts, inventory, custom, messages }: NavInput): NavGroup[] {
  return [
    { key: "inicio", items: [{ href: "/admin", label: "Inicio", icon: <AIHome />, exact: true }] },
    {
      key: "ventas",
      label: "Ventas",
      items: [
        { href: "/admin/pedidos", label: "Pedidos", icon: <AIOrders />, count: counts.orders },
        ...(messages ? [{ href: "/admin/mensajes", label: "Mensajes", icon: <AIMail />, count: counts.messages }] : []),
        { href: "/admin/clientes", label: "Clientes", icon: <AIHeart /> },
        { href: "/admin/citas", label: "Citas", icon: <AICalendar />, count: counts.appointments },
        { href: "/admin/resenas", label: "Reseñas", icon: <AIStar /> },
        { href: "/admin/reclamaciones", label: "Reclamaciones", icon: <AIBook /> },
        { href: "/admin/ventas", label: "Ventas y márgenes", icon: <AIChart /> },
      ],
    },
    {
      key: "catalogo",
      label: "Catálogo",
      items: [
        { href: "/admin/productos", label: "Productos", icon: <AIBox /> },
        ...(inventory ? [{ href: "/admin/inventario", label: "Inventario", icon: <AILayers /> }] : []),
        { href: "/admin/instagram", label: "Instagram", icon: <AIInstagram />, count: counts.newPosts },
      ],
    },
    {
      key: "tienda",
      label: "Tu tienda",
      items: [
        { href: "/admin/apariencia", label: "Apariencia", icon: <AIPalette /> },
        { href: "/admin/textos", label: "Textos", icon: <AIText /> },
        { href: "/admin/novedades", label: "Novedades", icon: <AISparkle /> },
        { href: "/admin/fotos", label: "Fotos", icon: <AIImage /> },
        { href: "/admin/locales", label: "Tiendas físicas", icon: <AIStore /> },
        {
          href: "/admin/seo",
          label: "SEO",
          icon: <AIGlobe />,
          children: [
            { href: "/admin/seo", label: "Ajustes", exact: true },
            { href: "/admin/seo/asesor", label: "Asesor IA" },
            { href: "/admin/seo/mejorar", label: "Qué mejorar" },
            { href: "/admin/seo/google", label: "Resumen de Google" },
            { href: "/admin/seo/palabras", label: "Palabras clave" },
            { href: "/admin/seo/cambios", label: "Cambios" },
            { href: "/admin/seo/ventas", label: "Ventas desde Google" },
            { href: "/admin/seo/enlaces", label: "Enlaces" },
          ],
        },
      ],
    },
    // Páginas a medida prendidas: su panel va aparte, en su propio grupo.
    { key: "a-medida", label: "A medida", items: custom.map((p) => ({ ...p, icon: <AIWand /> })) },
    {
      key: "config",
      label: "Configuración",
      items: [
        { href: "/admin/notificaciones", label: "Notificaciones", icon: <AIBell /> },
        { href: "/admin/usuarios", label: "Usuarios", icon: <AIUsers /> },
        { href: "/admin/ajustes", label: "Ajustes", icon: <AISettings /> },
      ],
    },
  ];
}

export function isOn(path: string, item: { href: string; exact?: boolean }) {
  return item.exact ? path === item.href : path === item.href || path.startsWith(`${item.href}/`);
}

/** El ítem o alguno de sus hijos es la página actual. */
export function isOnTree(path: string, item: NavItem): boolean {
  return isOn(path, item) || !!item.children?.some((c) => isOnTree(path, c));
}

/** Filtra por permisos (también los hijos) y quita grupos vacíos. */
export function filterNav(groups: NavGroup[], allowed: (href: string) => boolean): NavGroup[] {
  const keep = (i: NavItem): NavItem | null => {
    if (!allowed(i.href)) return null;
    return i.children ? { ...i, children: i.children.map(keep).filter((c): c is NavItem => !!c) } : i;
  };
  return groups
    .map((g) => ({ ...g, items: g.items.map(keep).filter((i): i is NavItem => !!i) }))
    .filter((g) => g.items.length > 0);
}

export const flatNav = (groups: NavGroup[]): NavItem[] => groups.flatMap((g) => g.items);
