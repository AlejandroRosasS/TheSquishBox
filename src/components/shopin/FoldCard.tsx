"use client";

import { useId, useSyncExternalStore, type ReactNode } from "react";

/**
 * Tarjeta plegable de Shopin (Ficha de una marca). Se abre y cierra con su título; lo que dejas cerrado
 * se recuerda en este navegador (localStorage «shopin:cerradas») y vale para las fichas de todas las marcas.
 */
const KEY = "shopin:cerradas";

function readClosed(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

const listeners = new Set<() => void>();
function subscribe(cb: () => void) {
  listeners.add(cb);
  const onStorage = (e: StorageEvent) => { if (e.key === KEY) cb(); };
  window.addEventListener("storage", onStorage);
  return () => { listeners.delete(cb); window.removeEventListener("storage", onStorage); };
}
function snapshot(): string {
  try { return localStorage.getItem(KEY) ?? "[]"; } catch { return "[]"; }
}

function saveClosed(id: string, closed: boolean) {
  try {
    const set = new Set(readClosed());
    if (closed) set.add(id);
    else set.delete(id);
    localStorage.setItem(KEY, JSON.stringify([...set]));
  } catch {
    /* modo privado */
  }
  listeners.forEach((cb) => cb());
}

/**
 * `summary`: resumen corto que se ve junto al título SOLO cuando la tarjeta está cerrada
 * (ej. «Pro gratis · 42% de visitas»), para que la versión compacta sirva sin abrirla.
 */
export function FoldCard({ id, title, meta, summary, className = "a-card", children }: { id: string; title: ReactNode; meta?: ReactNode; summary?: ReactNode; className?: string; children: ReactNode }) {
  // En el servidor todo sale abierto; en el navegador se aplica lo guardado.
  const raw = useSyncExternalStore(subscribe, snapshot, () => "[]");
  const open = !raw.includes(JSON.stringify(id));
  const uid = useId();
  const toggle = () => saveClosed(id, open);
  return (
    <section className={`${className} shp-fold${open ? "" : " closed"}`} aria-labelledby={`${uid}-h`}>
      <div className="shp-fold-h">
        <h2 className="a-label" id={`${uid}-h`}>
          <button type="button" className="shp-fold-btn" aria-expanded={open} aria-controls={`${uid}-b`} onClick={toggle}>
            <span className="shp-fold-ico" aria-hidden="true">{open ? "▾" : "▸"}</span>
            {title}
          </button>
        </h2>
        {!open && summary != null && summary !== false && summary !== "" && <span className="shp-fold-sum">{summary}</span>}
        {meta}
      </div>
      <div id={`${uid}-b`} className="stack g3" hidden={!open}>
        {children}
      </div>
    </section>
  );
}
