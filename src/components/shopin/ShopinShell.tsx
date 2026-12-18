import Link from "next/link";
import type { ReactNode } from "react";
import { SignOutButton } from "./ShopinLogin";
import { ShopinLogo } from "./ShopinLogo";

const NAV = [
  { href: "/app", label: "Marcas", key: "marcas" },
  { href: "/app/oportunidades", label: "Oportunidades", key: "oportunidades" },
  { href: "/app/planes", label: "Planes", key: "planes" },
  { href: "/app/servicios", label: "Servicios", key: "servicios" },
  { href: "/app/ia", label: "Asesor IA", key: "ia" },
  { href: "/app/whatsapp", label: "WhatsApp", key: "whatsapp" },
  { href: "/app/cobros", label: "Cobros", key: "cobros" },
  { href: "/app/comprobantes", label: "Comprobantes", key: "comprobantes" },
  { href: "/app/costos", label: "Costos", key: "costos" },
  { href: "/app/salud", label: "Salud", key: "salud" },
  { href: "/app/avisos", label: "Avisos", key: "avisos" },
  { href: "/app/usuarios", label: "Usuarios", key: "usuarios" },
] as const;

/** Marco de Shopin: logo, menú y la persona que entró. El contador (accountant) solo ve Comprobantes; Usuarios es solo para Dueños. */
export function ShopinShell({ current, email, role, children }: { current: (typeof NAV)[number]["key"]; email: string; role?: string; children: ReactNode }) {
  // Usuarios solo para Dueños; si la pantalla no pasa el perfil, se muestra (la página igual lo valida).
  const nav = role === "accountant" ? NAV.filter((n) => n.key === "comprobantes") : NAV.filter((n) => n.key !== "usuarios" || !role || role === "owner");
  return (
    <>
      <header className="shp-top">
        <Link className="shp-logo" href={role === "accountant" ? "/app/comprobantes" : "/app"}><ShopinLogo height={30} /></Link>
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
