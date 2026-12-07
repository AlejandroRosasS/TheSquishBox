import Link from "next/link";
import type { ReactNode } from "react";
import { SignOutButton } from "./ShopinLogin";

const NAV = [
  { href: "/shopin", label: "Marcas", key: "marcas" },
  { href: "/shopin/oportunidades", label: "Oportunidades", key: "oportunidades" },
  { href: "/shopin/planes", label: "Planes", key: "planes" },
  { href: "/shopin/cobros", label: "Cobros", key: "cobros" },
  { href: "/shopin/costos", label: "Costos", key: "costos" },
  { href: "/shopin/salud", label: "Salud", key: "salud" },
  { href: "/shopin/avisos", label: "Avisos", key: "avisos" },
] as const;

/** Marco de Shopin: logo, menú (Marcas, Oportunidades, Planes, Cobros, Costos, Salud, Avisos) y la persona que entró. */
export function ShopinShell({ current, email, children }: { current: (typeof NAV)[number]["key"]; email: string; children: ReactNode }) {
  return (
    <>
      <header className="shp-top">
        <Link className="shp-logo" href="/shopin">SHOPIN</Link>
        <nav className="shp-nav" aria-label="Secciones">
          {NAV.map((n) => (
            <Link key={n.key} href={n.href} aria-current={n.key === current ? "page" : undefined}>
              {n.label}
            </Link>
          ))}
        </nav>
        <div className="shp-me">
          <span>{email}</span>
          <SignOutButton />
        </div>
      </header>
      <main className="shp-main" id="contenido">{children}</main>
    </>
  );
}

export function Loading() {
  return (
    <main className="shp-main" aria-busy="true">
      <p className="a-sub">Cargando…</p>
    </main>
  );
}
