"use client";

import { useEffect, useId, useMemo, useState } from "react";
import type { GoogleCategory } from "@/lib/types";
import { searchTaxonomy, taxonomyTree, type TaxonomyEntry } from "@/lib/googleTaxonomy";
import { withBase } from "@/lib/basePath";

/** La lista de Google se descarga una sola vez por visita al admin (es grande: ~5.500 categorías). */
let cache: Promise<TaxonomyEntry[]> | null = null;
function loadTaxonomy(): Promise<TaxonomyEntry[]> {
  cache ??= fetch(withBase("/api/google-taxonomy"))
    .then(async (r) => {
      const data = await r.json();
      if (!r.ok || !Array.isArray(data)) throw new Error(data?.error || "No se pudo leer la lista de Google");
      return data as TaxonomyEntry[];
    })
    .catch((e) => {
      cache = null; // que se pueda reintentar
      throw e;
    });
  return cache;
}

const leafOf = (path: string) => path.slice(path.lastIndexOf(">") + 1).trim();

/**
 * Elegir una categoría de la taxonomía oficial de Google: navegando nivel por nivel (como carpetas) o buscando
 * por palabra o número. Cada categoría muestra su código: sin código no hay categoría elegida.
 * `inherited`: lo que se usa si no se elige nada (ej. la categoría de la línea), solo para mostrarlo.
 */
export function GoogleCategoryPicker({ label, value, inherited, onChange, defaultOpen = false, aiNote }: {
  label: string;
  value?: GoogleCategory;
  inherited?: GoogleCategory;
  onChange: (v: GoogleCategory | undefined) => void;
  /** Abre el buscador de entrada. */
  defaultOpen?: boolean;
  /** Por qué la eligió el Asesor IA (se muestra debajo). */
  aiNote?: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [q, setQ] = useState("");
  const [at, setAt] = useState<string>(""); // ruta del nivel que se está viendo ("" = inicio)
  const [list, setList] = useState<TaxonomyEntry[] | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState(false);

  useEffect(() => {
    if (!open || list) return;
    let alive = true;
    loadTaxonomy().then((l) => alive && setList(l), (e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [open, list]);

  const tree = useMemo(() => (list ? taxonomyTree(list) : null), [list]);
  const results = list && q.trim() ? searchTaxonomy(list, q) : [];
  const here = tree && at ? tree.byPath.get(at) : undefined;
  const children = tree ? tree.children.get(at) ?? [] : [];
  const crumbs = at ? at.split(" > ").map((_, i, a) => a.slice(0, i + 1).join(" > ")) : [];

  const openAt = (path: string) => {
    setAt(path);
    setQ("");
  };
  const toggle = () => {
    if (!open) setAt(value?.path ? value.path.split(" > ").slice(0, -1).join(" > ") : inherited?.path ? inherited.path.split(" > ").slice(0, -1).join(" > ") : "");
    setOpen((o) => !o);
  };
  const choose = (e: TaxonomyEntry) => {
    onChange({ id: e.id, path: e.path });
    setOpen(false);
    setQ("");
    setPicked(true);
  };

  const row = (e: TaxonomyEntry) => {
    const n = tree?.children.get(e.path)?.length ?? 0;
    const current = value?.id === e.id;
    return (
      <li className="gcat-row" key={e.id}>
        {n > 0 ? (
          <button type="button" className="gcat-go" onClick={() => openAt(e.path)} aria-label={`Ver las ${n} subcategorías de ${leafOf(e.path)}`}>
            <span>{q.trim() ? e.path : leafOf(e.path)}</span>
            <span className="a-cap">{n} {n === 1 ? "subcategoría" : "subcategorías"} ›</span>
          </button>
        ) : (
          <span className="gcat-name">{q.trim() ? e.path : leafOf(e.path)}</span>
        )}
        <button type="button" className={`a-btn sm ${current ? "" : "primary"}`} disabled={current} onClick={() => choose(e)}>
          {current ? "Elegida" : "Elegir"} <span className="a-cap" style={{ color: "inherit" }}>{e.id}</span>
        </button>
      </li>
    );
  };

  return (
    <div className="a-field">
      <span className="a-label" id={`${id}-l`}>{label}</span>
      <div className="row between g3" style={{ alignItems: "flex-start" }}>
        <div className="stack g1">
          {value ? (
            <p className="a-cap" style={{ color: "var(--a-text)" }}>
              {value.path} <span className="gcat-code">código {value.id}</span>
              {picked && <span className="st listo" style={{ marginLeft: 6 }} role="status">Elegida: falta publicar</span>}
            </p>
          ) : inherited ? (
            <p className="a-cap">{inherited.path} <span className="gcat-code soft">código {inherited.id} · de su línea</span></p>
          ) : (
            <p className="a-cap">Sin categoría: Google elige una sola.</p>
          )}
          {aiNote && <p className="a-cap"><b>Asesor IA:</b> {aiNote}</p>}
        </div>
        <div className="row g2">
          {value && <button type="button" className="a-btn sm" onClick={() => { onChange(undefined); setPicked(false); }}>Quitar</button>}
          <button type="button" className="a-btn sm" aria-expanded={open} aria-controls={`${id}-p`} onClick={toggle}>{open ? "Cerrar" : value ? "Cambiar" : "Elegir"}</button>
        </div>
      </div>
      {open && (
        <div id={`${id}-p`} className="stack g2 gcat-panel">
          <label htmlFor={`${id}-q`} className="a-cap">Entra nivel por nivel o busca por palabra (ej. «juguetes», «flores», «regalo») o por código</label>
          <input id={`${id}-q`} className="a-input" value={q} autoFocus onChange={(e) => setQ(e.target.value)} placeholder="Buscar categoría de Google" />
          {error && <p className="a-err">{error}. Vuelve a intentarlo en un rato.</p>}
          {!list && !error && <p className="a-cap">Cargando la lista de Google…</p>}
          {list && q.trim() && !results.length && <p className="a-cap">No hay categorías con esas palabras.</p>}
          {list && !q.trim() && (
            <>
              <nav aria-label="Dónde estás" className="row g1 wrap-row gcat-crumbs">
                <button type="button" className="a-btn sm ghost" onClick={() => openAt("")} aria-current={at ? undefined : "location"}>Todas</button>
                {crumbs.map((c, i) => (
                  <span key={c} className="row g1">
                    <span aria-hidden="true">›</span>
                    <button type="button" className="a-btn sm ghost" onClick={() => openAt(c)} aria-current={i === crumbs.length - 1 ? "location" : undefined}>{leafOf(c)}</button>
                  </span>
                ))}
              </nav>
              {here && (
                <div className="gcat-here">
                  <span className="a-cap">Puedes quedarte en este nivel si ninguna subcategoría encaja mejor (mientras más específica, mejor).</span>
                  <button type="button" className="a-btn sm" disabled={value?.id === here.id} onClick={() => choose(here)}>
                    {value?.id === here.id ? "Elegida" : `Elegir «${leafOf(here.path)}»`} <span className="a-cap" style={{ color: "inherit" }}>{here.id}</span>
                  </button>
                </div>
              )}
            </>
          )}
          {list && (
            <ul className="gcat-list" aria-labelledby={`${id}-l`}>
              {(q.trim() ? results : children).map(row)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
