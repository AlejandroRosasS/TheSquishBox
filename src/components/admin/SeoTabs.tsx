import Link from "next/link";

// Barra común de las páginas de SEO: Ajustes, Asesor IA, Qué mejorar, Resumen de Google, Palabras clave, Cambios, Ventas desde Google y Enlaces.
const TABS = [
  { href: "/admin/seo", label: "Ajustes" },
  { href: "/admin/seo/asesor", label: "Asesor IA" },
  { href: "/admin/seo/mejorar", label: "Qué mejorar" },
  { href: "/admin/seo/google", label: "Resumen de Google" },
  { href: "/admin/seo/palabras", label: "Palabras clave" },
  { href: "/admin/seo/cambios", label: "Cambios" },
  { href: "/admin/seo/ventas", label: "Ventas desde Google" },
  { href: "/admin/seo/enlaces", label: "Enlaces" },
] as const;

export function SeoTabs({ current }: { current: (typeof TABS)[number]["href"] }) {
  return (
    <nav className="a-seg a-tabs seo-tabs" aria-label="Secciones de SEO">
      {TABS.map((t) => (
        <Link key={t.href} href={t.href} className={t.href === current ? "on" : undefined} aria-current={t.href === current ? "page" : undefined}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
