"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect, useSyncExternalStore, type ReactNode } from "react";
import { Logo } from "@/components/Logo";
import { useAdmin, useAdminCatalog, useOrders, useParty } from "./AdminContext";
import { AuthGate, SignOutButton } from "./AuthGate";
import { InventoryProvider, useInventory } from "./AdminInventory";
import { useBrandTenant } from "./useBrand";
import { PANEL_SUBTITLE } from "@/lib/brand";
import { useToday } from "@/lib/useToday";
import { useRole } from "./useRole";
import { AskPanel } from "./ai/AskPanel";
import { useDb } from "./DbContext";
import { canSee, isManager, REVIEWER_HOME } from "@/lib/team/roles";
import { AIMore, AISidebar, AIExternal, AIDown } from "./AdminIcons";
import { adminNav, filterNav, flatNav, isOn, isOnTree, type NavGroup, type NavItem } from "./adminNav";
import { CUSTOM_ADMIN_ROUTE, enabledCustomPages } from "@/lib/customPages";
import { isSoldOut, totalStock, LOW_STOCK } from "@/lib/catalog";
import { withBase } from "@/lib/basePath";
import { asset } from "@/lib/assets";


export function useAdminCounts() {
  const { demo } = useAdmin();
  const { orders } = useOrders();
  const { requests } = useParty();
  const { catalog } = useAdminCatalog();
  const newOrders = orders.filter((o) => o.status === "nuevo").length;
  const newParty = requests.filter((r) => r.status === "nueva").length;
  /** Por menú: cotizaciones/a medida (Pedidos), mensajes de Contacto (Mensajes) y citas por confirmar (Citas). */
  const newQuotes = requests.filter((r) => r.status === "nueva" && !r.contact && !r.appointment).length;
  const newMessages = requests.filter((r) => r.status === "nueva" && r.contact).length;
  const newAppointments = requests.filter((r) => r.appointment?.status === "pending").length;
  const newPosts = demo.igPosts.filter((p) => p.kind === "new").length;
  const lowStock = catalog.products.filter((p) => p.status !== "draft" && (isSoldOut(p) || totalStock(p) <= LOW_STOCK || p.variants.some((v) => v.stock > 0 && v.stock <= 5))).length;
  return { newOrders, newParty, newQuotes, newMessages, newAppointments, newPosts, lowStock };
}

/* Menú lateral contraído (solo íconos): preferencia del navegador, igual en todas las marcas. */
const SIDE_KEY = "admin:side";
const sideListeners = new Set<() => void>();
function subscribeSide(cb: () => void) {
  sideListeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === SIDE_KEY) cb(); };
  window.addEventListener("storage", onStorage);
  return () => { sideListeners.delete(cb); window.removeEventListener("storage", onStorage); };
}
function readSide(): boolean {
  try { return localStorage.getItem(SIDE_KEY) === "mini"; } catch { return false; }
}
function setSide(mini: boolean) {
  try { if (mini) localStorage.setItem(SIDE_KEY, "mini"); else localStorage.removeItem(SIDE_KEY); } catch { /* modo privado */ }
  sideListeners.forEach((cb) => cb());
}
/* Grupos del menú cerrados por la persona (key de cada grupo). Por defecto todos abiertos. */
const GROUPS_KEY = "admin:navgroups";
const groupListeners = new Set<() => void>();
function subscribeGroups(cb: () => void) {
  groupListeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === GROUPS_KEY) cb(); };
  window.addEventListener("storage", onStorage);
  return () => { groupListeners.delete(cb); window.removeEventListener("storage", onStorage); };
}
function readGroups(): string {
  try { return localStorage.getItem(GROUPS_KEY) ?? ""; } catch { return ""; }
}
function useClosedGroups(): [string[], (key: string, open: boolean) => void] {
  const raw = useSyncExternalStore(subscribeGroups, readGroups, () => "");
  const closed = raw ? raw.split(",") : [];
  const toggle = (key: string, open: boolean) => {
    const next = open ? [...closed.filter((k) => k !== key), key] : closed.filter((k) => k !== key);
    try { if (next.length) localStorage.setItem(GROUPS_KEY, next.join(",")); else localStorage.removeItem(GROUPS_KEY); } catch { /* modo privado */ }
    groupListeners.forEach((cb) => cb());
  };
  return [closed, toggle];
}

export function useSideCollapsed(): [boolean, (mini: boolean) => void] {
  return [useSyncExternalStore(subscribeSide, readSide, () => false), setSide];
}

/** El menú marca la sección activa con usePathname, que en rutas dinámicas debe ir dentro de Suspense. */
export function AdminShell({ children }: { children: ReactNode }) {
  return (
    <AuthGate>
      <InventoryProvider>
        <Suspense fallback={<ShellInner path="">{children}</ShellInner>}>
          <ShellWithPath>{children}</ShellWithPath>
        </Suspense>
      </InventoryProvider>
    </AuthGate>
  );
}

function ShellWithPath({ children }: { children: ReactNode }) {
  return <ShellInner path={usePathname()}>{children}</ShellInner>;
}

function ShellInner({ children, path }: { children: ReactNode; path: string }) {
  const { tenant, resolve } = useBrandTenant();
  const adminTenant = useAdmin().bundle.tenant;
  const c = useAdminCounts();
  const party = tenant.customOrder.enabled;
  // Se sabe recién en el navegador (demo: localStorage; base: se carga al entrar), así no cambia el HTML al hidratar.
  const mounted = !!useToday();
  const inventoryOn = useInventory().data.enabled;
  const inventory = mounted && inventoryOn;
  const role = useRole();
  const router = useRouter();
  const reviewer = role === "reviewer";
  // El Revisor solo ve Ajustes: cualquier otra ruta (incluido el inicio) lo lleva ahí.
  useEffect(() => {
    if (reviewer && !canSee(role, path || "/admin")) router.replace(REVIEWER_HOME);
  }, [reviewer, role, path, router]);
  const db = useDb();
  const meUser = db?.state.phase === "ready" ? db.state.user : null;
  const [mini, setMini] = useSideCollapsed();
  const meName = String(meUser?.user_metadata?.full_name ?? "").trim() || meUser?.email || "Tu cuenta";

  const allowed = (href: string) => canSee(role, href);
  const groups = filterNav(
    adminNav({
      counts: { orders: c.newOrders + c.newQuotes, messages: party ? c.newMessages : 0, appointments: c.newAppointments, newPosts: c.newPosts },
      messages: party && tenant.customOrder.form === "contact",
      inventory,
      custom: enabledCustomPages(adminTenant).map((p) => ({ href: `${CUSTOM_ADMIN_ROUTE}/${p.key}`, label: p.title })),
    }),
    allowed,
  );
  const all = flatNav(groups);
  const byHref = (h: string) => all.find((i) => i.href === h);
  const tabs = ["/admin", "/admin/pedidos", "/admin/productos", "/admin/instagram"].map(byHref).filter((i): i is NavItem => !!i);
  const moreOn = !tabs.some((t) => isOn(path, t));
  // El perfil Ventas no entra a Ajustes: su «Más» lleva a Mi perfil, que lista sus secciones.
  const moreHref = isManager(role) || reviewer ? "/admin/ajustes" : "/admin/perfil";
  const [closed, toggleGroup] = useClosedGroups();
  const activeGroup = groups.find((g) => g.label && g.items.some((i) => isOnTree(path, i)))?.key;
  useEffect(() => {
    if (activeGroup && readGroups().split(",").includes(activeGroup)) toggleGroup(activeGroup, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al cambiar de página
  }, [path, activeGroup]);

  const link = (i: NavItem, sub = false) => (
    <Link key={i.href + (sub ? ":sub" : "")} href={i.href} className={`${sub ? "a-sub " : ""}${isOn(path, i) ? "on" : ""}`} aria-current={isOn(path, i) ? "page" : undefined} title={mini ? i.label : undefined}>
      {i.icon}
      <span className="a-lbl">{i.label}</span>
      {!!i.count && <span className="cnt">{i.count}</span>}
    </Link>
  );
  // Ítem con subopciones: en el menú completo se despliega debajo; en solo íconos es un link al padre.
  const entry = (i: NavItem) => {
    if (mini || !i.children || i.children.length < 2) return link(i);
    const on = isOnTree(path, i);
    return (
      <div key={i.href} className="stack g1">
        <Link href={i.href} className={`a-parent${on ? " open" : ""}`}>
          {i.icon}
          <span className="a-lbl">{i.label}</span>
          {!!i.count && <span className="cnt">{i.count}</span>}
          <AIDown size="sm" className="a-caret" />
        </Link>
        {on && <div className="a-subnav stack g1">{i.children.map((ch) => link(ch, true))}</div>}
      </div>
    );
  };
  const group = (g: NavGroup) => {
    if (!g.label) return <div key={g.key} className="stack g1">{g.items.map(entry)}</div>;
    // En solo íconos se ven todos los íconos; al entrar a una página, su grupo se abre solo (efecto de abajo).
    const open = mini || !closed.includes(g.key);
    const pending = g.items.reduce((n, i) => n + (i.count ?? 0), 0);
    const id = `nav-${g.key}`;
    return (
      <div key={g.key} className="a-navgroup stack g1">
        {mini ? (
          <p className="a-navlabel"><span className="a-lbl">{g.label}</span></p>
        ) : (
          <button type="button" className="a-navhead" aria-expanded={open} aria-controls={id} onClick={() => toggleGroup(g.key, open)}>
            <span>{g.label}</span>
            {!open && pending > 0 && <span className="cnt" aria-label={`${pending} pendientes`}>{pending}</span>}
            <AIDown size="sm" className="a-caret" />
          </button>
        )}
        {open && <div id={id} className="stack g1">{g.items.map(entry)}</div>}
      </div>
    );
  };

  return (
    <div className={`a-shell${mini ? " mini" : ""}`}>
      <a className="a-skip" href="#contenido">Saltar al contenido</a>
      <aside className="a-side" aria-label="Menú del panel">
        <div className="a-brand">
          {tenant.logo.type === "image" && tenant.favicon ? (
            // Un logo de imagen suele ser alargado o claro (pensado para la cabecera de la tienda): en el menú del panel
            // va el ícono cuadrado de la marca, que sí entra junto al nombre.
            // eslint-disable-next-line @next/next/no-img-element
            <img className="a-brand-icon" src={resolve?.(tenant.favicon) ?? asset(tenant.slug, tenant.favicon)} alt="" width={48} height={48} />
          ) : (
            <Logo tenant={tenant} size="sm" resolve={resolve} />
          )}
          <div className="a-brand-txt">
            <b>{tenant.name}</b>
            <p className="a-cap">{tenant.panelSubtitle ?? PANEL_SUBTITLE}</p>
          </div>
          <button
            type="button"
            className="a-side-toggle"
            onClick={() => setMini(!mini)}
            aria-expanded={!mini}
            aria-label={mini ? "Expandir menú" : "Contraer menú"}
            title={mini ? "Expandir menú" : "Contraer menú"}
          >
            <AISidebar />
          </button>
        </div>
        <nav className="a-nav stack g1" aria-label="Secciones">
          {groups.map(group)}
        </nav>
        <div className="a-side-foot stack g2">
          {!reviewer && <Link className={`a-me ${isOn(path, { href: "/admin/perfil" }) ? "on" : ""}`} href="/admin/perfil" aria-current={isOn(path, { href: "/admin/perfil" }) ? "page" : undefined} title={mini ? `${meName} · Mi perfil` : undefined}>
            <span className="a-me-av" aria-hidden="true">{initials(meName)}</span>
            <span className="a-me-txt">
              <b>{meName}</b>
              <span className="a-cap">Mi perfil</span>
            </span>
          </Link>}
          <a className="a-btn sm" href={withBase("/")} target="_blank" rel="noreferrer" title={mini ? "Ver tienda" : undefined}>
            <AIExternal size="sm" />
            <span className="a-lbl">Ver tienda</span>
          </a>
          <SignOutButton mini={mini} />
        </div>
      </aside>
      {canSee(role, path || "/admin") ? children : <NoPermission />}
      {isManager(role) && <AskPanel path={path} />}
      <nav className="a-tabbar" aria-label="Secciones">
        {tabs.map((i) => (
          <Link key={i.href} href={i.href} className={isOn(path, i) ? "on" : ""} aria-current={isOn(path, i) ? "page" : undefined}>
            {i.icon}
            {i.label}
            {!!i.count && <span className="cnt">{i.count}</span>}
          </Link>
        ))}
        <Link href={moreHref} className={moreOn ? "on" : ""} aria-current={moreOn ? "page" : undefined}>
          <AIMore />
          Más
        </Link>
      </nav>
    </div>
  );
}

export function initials(name: string): string {
  const base = name.includes("@") ? name.split("@")[0].replace(/[._-]+/g, " ") : name;
  const parts = base.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] ?? "?") + (parts[1]?.[0] ?? "")).toUpperCase();
}

function NoPermission() {
  return (
    <main className="a-main" id="contenido">
      <div className="a-card stack g3" style={{ maxWidth: 520 }}>
        <h1 className="a-h1">Esta sección no es para tu perfil</h1>
        <p className="a-sub">Tu perfil es Ventas: ves pedidos, productos, inventario, ventas, Instagram y reclamaciones. Si necesitas entrar aquí, pídele a un Dueño de la marca que cambie tu perfil en Usuarios.</p>
        <div className="row g2">
          <Link className="a-btn primary" href="/admin">Ir al inicio</Link>
          <Link className="a-btn" href="/admin/perfil">Mi perfil</Link>
        </div>
      </div>
    </main>
  );
}
