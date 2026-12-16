"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { LineDetail, Product, Variant } from "@/lib/types";
import { useStore } from "@/components/StoreContext";
import { canBuy, lineDetails, minQty } from "@/lib/catalog";
import { unitsTotal } from "@/lib/campaigns";
import { gaItem, gaValue, track, trackViewCart, rememberAdClick } from "@/lib/analytics";

/** `answers`: respuestas a las preguntas al comprar del producto ({id de la pregunta: respuesta}). */
export type CartItem = { productId: string; variantId: string; qty: number; answers?: Record<string, string> };
/** `key`: identifica la línea (mismo producto y opción con otras respuestas = otra línea). `details`: respuestas para mostrar. */
export type CartLine = CartItem & { key: string; product: Product; variant: Variant; lineTotal: number; details: LineDetail[] };

/** Clave de una línea: producto/opción y, si las hay, las respuestas (ordenadas). */
export function lineKey(it: Pick<CartItem, "productId" | "variantId" | "answers">): string {
  const a = Object.entries(it.answers ?? {}).filter(([, v]) => v.trim()).sort(([x], [y]) => x.localeCompare(y));
  return `${it.productId}/${it.variantId}${a.length ? `?${a.map(([k, v]) => `${k}=${v.trim()}`).join("&")}` : ""}`;
}

type CartState = {
  ready: boolean;
  lines: CartLine[];
  count: number;
  subtotal: number;
  drawerOpen: boolean;
  lastAdded: CartLine | null;
  add: (productId: string, variantId: string, qty?: number, answers?: Record<string, string>) => void;
  /** `key`: CartLine.key */
  setQty: (key: string, qty: number) => void;
  setVariant: (key: string, toVariant: string) => void;
  remove: (key: string) => void;
  clear: () => void;
  openDrawer: () => void;
  closeDrawer: () => void;
};

const Ctx = createContext<CartState | null>(null);

/** `demo`: carrito fijo de ejemplo (vistas previas del admin): no lee ni guarda el carrito del navegador. */
export function CartProvider({ children, demo }: { children: ReactNode; demo?: CartItem[] }) {
  const { tenant, catalog } = useStore();
  const key = `cart:${tenant.slug}`;
  const [items, setItems] = useState<CartItem[]>(demo ?? []);
  const [ready, setReady] = useState(!!demo);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [lastKey, setLastKey] = useState<string | null>(null);

  useEffect(() => {
    if (demo) return;
    try {
      const raw = localStorage.getItem(key);
      // eslint-disable-next-line react-hooks/set-state-in-effect -- leer el carrito guardado al montar
      if (raw) setItems(JSON.parse(raw));
    } catch {}
    setReady(true);
  }, [key, demo]);

  // Google Ads: si se entró desde un anuncio, guarda el código del clic para mandarlo con el pedido.
  useEffect(() => {
    if (!demo) rememberAdClick(window.location.search);
  }, [demo]);

  useEffect(() => {
    if (ready && !demo) localStorage.setItem(key, JSON.stringify(items));
  }, [items, key, ready, demo]);

  useEffect(() => {
    document.body.classList.toggle("no-scroll", drawerOpen);
  }, [drawerOpen]);

  const lines = useMemo<CartLine[]>(
    () =>
      items.flatMap((it) => {
        const product = catalog.products.find((p) => p.id === it.productId);
        const variant = product?.variants.find((v) => v.id === it.variantId);
        // Los productos que solo se cotizan no van al carrito (p. ej. un carrito guardado antes del cambio).
        if (!product || !variant || !canBuy(product)) return [];
        // Un carrito guardado antes de que la marca pusiera un pedido mínimo se sube al mínimo.
        const qty = Math.max(minQty(product), it.qty);
        // Con tope de oferta, solo las unidades que quedan van a precio de oferta (igual que la base).
        return [{ ...it, qty, key: lineKey(it), product, variant, lineTotal: unitsTotal(variant, qty), details: lineDetails(product, it.answers) }];
      }),
    [items, catalog],
  );

  /** Unidades que aún se pueden poner en una línea: el stock menos lo que ya tienen las OTRAS líneas de la misma opción. */
  const maxQty = useCallback(
    (productId: string, variantId: string, exceptKey?: string) => {
      const stock = catalog.products.find((p) => p.id === productId)?.variants.find((v) => v.id === variantId)?.stock ?? 0;
      const others = items.filter((x) => x.productId === productId && x.variantId === variantId && lineKey(x) !== exceptKey).reduce((n, x) => n + x.qty, 0);
      return Math.max(0, stock - others);
    },
    [catalog, items],
  );
  const minOf = useCallback(
    (productId: string) => {
      const p = catalog.products.find((x) => x.id === productId);
      return p ? minQty(p) : 1;
    },
    [catalog],
  );

  const add = useCallback(
    (productId: string, variantId: string, qty = 1, answers?: Record<string, string>) => {
      const clean = Object.fromEntries(Object.entries(answers ?? {}).map(([k, v]) => [k, v.trim()]).filter(([, v]) => v));
      const k = lineKey({ productId, variantId, answers: clean });
      const max = maxQty(productId, variantId, k);
      const min = minOf(productId);
      if (max < min) return;
      if (!demo) {
        const product = catalog.products.find((p) => p.id === productId);
        const variant = product?.variants.find((v) => v.id === variantId);
        if (product && variant) {
          const units = Math.min(max, Math.max(min, qty));
          track("add_to_cart", { currency: tenant.currency, value: gaValue(unitsTotal(variant, units)), items: [gaItem(product, variant, units, catalog.lines)] });
        }
      }
      setItems((prev) => {
        const found = prev.find((x) => lineKey(x) === k);
        if (found)
          return prev.map((x) => (x === found ? { ...x, qty: Math.min(max, Math.max(min, x.qty + qty)) } : x));
        return [...prev, { productId, variantId, qty: Math.min(max, Math.max(min, qty)), ...(Object.keys(clean).length ? { answers: clean } : {}) }];
      });
      setLastKey(k);
      setDrawerOpen(true);
    },
    [maxQty, minOf, demo, catalog, tenant.currency],
  );

  /** Google Analytics: unidades que entran o salen del carrito desde los botones + / − / Quitar. */
  const trackDelta = useCallback(
    (productId: string, variantId: string, delta: number) => {
      if (demo || delta === 0) return;
      const product = catalog.products.find((p) => p.id === productId);
      const variant = product?.variants.find((v) => v.id === variantId);
      if (!product || !variant) return;
      const units = Math.abs(delta);
      track(delta > 0 ? "add_to_cart" : "remove_from_cart", {
        currency: tenant.currency,
        value: gaValue(unitsTotal(variant, units)),
        items: [gaItem(product, variant, units, catalog.lines)],
      });
    },
    [demo, catalog, tenant.currency],
  );

  const setQty = useCallback(
    (key: string, qty: number) => {
      const cur = lines.find((x) => x.key === key);
      if (!cur) return;
      const max = maxQty(cur.productId, cur.variantId, key);
      const min = minOf(cur.productId);
      const next = Math.max(min, Math.min(max, qty));
      trackDelta(cur.productId, cur.variantId, next - cur.qty);
      setItems((prev) => prev.map((x) => (lineKey(x) === key ? { ...x, qty: next } : x)));
    },
    [maxQty, minOf, lines, trackDelta],
  );

  const setVariant = useCallback((key: string, toVariant: string) => {
    setItems((prev) => {
      const source = prev.find((x) => lineKey(x) === key);
      if (!source) return prev;
      const target = prev.find((x) => x !== source && lineKey(x) === lineKey({ ...source, variantId: toVariant }));
      if (target) {
        return prev
          .filter((x) => x !== source)
          .map((x) => (x === target ? { ...x, qty: x.qty + source.qty } : x));
      }
      return prev.map((x) => (x === source ? { ...x, variantId: toVariant } : x));
    });
  }, []);

  const remove = useCallback(
    (key: string) => {
      const cur = lines.find((x) => x.key === key);
      if (cur) trackDelta(cur.productId, cur.variantId, -cur.qty);
      setItems((prev) => prev.filter((x) => lineKey(x) !== key));
    },
    [lines, trackDelta],
  );

  const value: CartState = {
    ready,
    lines,
    count: lines.reduce((s, l) => s + l.qty, 0),
    subtotal: lines.reduce((s, l) => s + l.lineTotal, 0),
    drawerOpen,
    lastAdded: lines.find((l) => l.key === lastKey) ?? null,
    add,
    setQty,
    setVariant,
    remove,
    clear: () => setItems([]),
    openDrawer: () => {
      setLastKey(null);
      setDrawerOpen(true);
      // Google Analytics: la persona abrió su carrito (no cuenta cuando se abre solo al agregar algo).
      if (!demo && lines.length) trackViewCart(tenant.currency, lines, catalog.lines);
    },
    closeDrawer: () => setDrawerOpen(false),
  };

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCart(): CartState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useCart fuera de CartProvider");
  return v;
}
