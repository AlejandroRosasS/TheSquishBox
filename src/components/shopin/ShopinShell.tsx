import Link from "next/link";
import type { ReactNode } from "react";
import { SignOutButton } from "./ShopinLogin";

const NAV = [
  { href: "/shopin", label: "Marcas", key: "marcas" },
  { href: "/shopin/oportunidades", label: "Oportunidades", key: "oportunidades" },
  { href: "/shopin/planes", label: "Planes", key: "planes" },
  { href: "/shopin/cobros", label: "Cobros", key: "cobros" },
  { href: "/shopin/comprobantes", label: "Comprobantes", key: "comprobantes" },
  { href: "/shopin/costos", label: "Costos", key: "costos" },
  { href: "/shopin/salud", label: "Salud", key: "salud" },
  { href: "/shopin/avisos", label: "Avisos", key: "avisos" },
] as const;

/** Marco de Shopin: logo, menú y la persona que entró. El contador (accountant) solo ve Comprobantes. */
export function ShopinShell({ current, email, role, children }: { current: (typeof NAV)[number]["key"]; email: string; role?: string; children: ReactNode }) {
  const nav = role === "accountant" ? NAV.filter((n) => n.key === "comprobantes") : NAV;
  return (
    <>
      <header className="shp-top">
        <Link className="shp-logo" href={role === "accountant" ? "/shopin/comprobantes" : "/shopin"}>SHOPIN</Link>
        <nav className="shp-nav" aria-label="Secciones">
          {nav.map((n) => (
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
