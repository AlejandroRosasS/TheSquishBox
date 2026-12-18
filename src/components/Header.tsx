"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { useBlocked } from "@/lib/useClosedToday";
import { longDay } from "@/lib/policies";
import { useStore } from "./StoreContext";
import { useCart } from "./cart/CartProvider";
import { Logo } from "./Logo";
import { IconBag, IconClose, IconMenu, IconSearch } from "./Icons";
import { plural } from "@/lib/format";
import { storeNav } from "@/lib/customPages";

/** Links viejos «/tienda?linea=x» equivalen a la página de la línea «/tienda/x». */
const lineHref = (href: string) => {
  const [p, q] = href.split("?");
  const l = p === "/tienda" && q ? new URLSearchParams(q).get("linea") : null;
  return l ? `/tienda/${encodeURIComponent(l)}` : href;
};

function isActive(href: string, path: string) {
  return lineHref(href) === path;
}

function Nav() {
  const { tenant, storefront } = useStore();
  const path = usePathname();
  return (
    <nav className="nav only-d" aria-label="Principal">
      {storeNav(tenant, storefront).map((n, i) => (
        <Link key={i} href={lineHref(n.href)} className={isActive(n.href, path) ? "on" : ""} aria-current={isActive(n.href, path) ? "page" : undefined}>
          {n.label}
        </Link>
      ))}
    </nav>
  );
}

export function Header() {
  const { tenant, storefront } = useStore();
  const { closed, reopen } = useBlocked();
  const cart = useCart();
  const [menu, setMenu] = useState(false);
  const closeRef = useRef<HTMLButtonElement>(null);
  const path = usePathname();

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- cerrar el menú al navegar
    setMenu(false);
  }, [path]);

  // Celular: la cabecera se esconde al bajar y vuelve al subir (en PC queda siempre fija; ver store.css).
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    let last = window.scrollY;
    let ticking = false;
    const onScroll = () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        const y = window.scrollY;
        if (y < 120) setHidden(false);
        else if (y - last > 8) setHidden(true);
        else if (last - y > 8) setHidden(false);
        if (Math.abs(y - last) > 8 || y < 120) last = y;
        ticking = false;
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    if (!menu) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && setMenu(false);
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  const count = cart.ready ? cart.count : 0;

  return (
    <>
      <div className="announce">{storefront.announce}</div>
      {closed && reopen && (
        <div className="announce closed-day" role="status">
          Hoy no estamos recibiendo pedidos{closed.note ? ` · ${closed.note}` : ""}. Volvemos el {longDay(reopen)}.
        </div>
      )}
      <header className={`header header-main${hidden ? " hide" : ""}`} onFocus={() => setHidden(false)}>
        <div className="wrap header-in">
          <Suspense fallback={<nav className="nav only-d" aria-label="Principal" />}>
            <Nav />
          </Suspense>
          <button className="icon-btn only-m" type="button" aria-label="Abrir menú" aria-expanded={menu} onClick={() => setMenu(true)}>
            <IconMenu />
          </button>
          <Logo tenant={tenant} href="/" className="logo-slot" />
          <div className="h-actions">
            <Link className="icon-btn only-d" href="/tienda" aria-label="Buscar">
              <IconSearch />
            </Link>
            <button
              className="icon-btn"
              type="button"
              aria-label={count ? `Carrito, ${plural(count, "producto", "productos")}` : "Carrito"}
              onClick={cart.openDrawer}
            >
              <IconBag />
              {count > 0 && <span className="cart-count">{count}</span>}
            </button>
          </div>
        </div>
      </header>

      {menu && (
        <div className="drawer-root">
          <button className="drawer-bg" type="button" aria-label="Cerrar menú" tabIndex={-1} onClick={() => setMenu(false)} />
          <aside className="drawer left" role="dialog" aria-modal="true" aria-label="Menú">
            <div className="drawer-h">
              <Logo tenant={tenant} size="sm" />
              <button ref={closeRef} className="icon-btn" type="button" aria-label="Cerrar menú" onClick={() => setMenu(false)}>
                <IconClose />
              </button>
            </div>
            <nav className="mmenu" aria-label="Menú principal">
              <Link href="/">Inicio</Link>
              <Link href="/tienda">Toda la tienda</Link>
              {storeNav(tenant, storefront).map((n, i) => (
                <Link key={i} href={lineHref(n.href)}>
                  {n.label}
                </Link>
              ))}
              <Link href="/carrito">Carrito</Link>
            </nav>
          </aside>
        </div>
      )}
    </>
  );
}
