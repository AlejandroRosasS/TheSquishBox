"use client";

import { useEffect, useId, useState } from "react";
import type { GoogleCategory } from "@/lib/types";
import { searchTaxonomy, type TaxonomyEntry } from "@/lib/googleTaxonomy";

/** La lista de Google se descarga una sola vez por visita al admin (es grande: ~5.500 categorías). */
let cache: Promise<TaxonomyEntry[]> | null = null;
function loadTaxonomy(): Promise<TaxonomyEntry[]> {
  cache ??= fetch("/api/google-taxonomy")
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

/**
 * Elegir una categoría de la taxonomía oficial de Google (buscador por palabras o por número).
 * `inherited`: lo que se usa si no se elige nada (ej. la categoría de la línea), solo para mostrarlo.
 */
export function GoogleCategoryPicker({ label, value, inherited, onChange, defaultOpen = false }: {
  label: string;
  value?: GoogleCategory;
  inherited?: string;
  onChange: (v: GoogleCategory | undefined) => void;
  /** Abre el buscador de entrada (al agregar una excepción nueva). */
  defaultOpen?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState(defaultOpen);
  const [q, setQ] = useState("");
  const [list, setList] = useState<TaxonomyEntry[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || list) return;
    let alive = true;
    loadTaxonomy().then((l) => alive && setList(l), (e: Error) => alive && setError(e.message));
    return () => { alive = false; };
  }, [open, list]);

  const results = list ? searchTaxonomy(list, q) : [];

  return (
    <div className="a-field">
      <span className="a-label" id={`${id}-l`}>{label}</span>
      <div className="row between g3" style={{ alignItems: "flex-start" }}>
        <p className="a-cap" style={{ color: value ? "var(--a-text)" : undefined }}>
          {value ? <>{value.path} <span className="a-cap">({value.id})</span></> : inherited ? <>Igual que su línea: {inherited}</> : "Sin categoría: Google elige una sola."}
        </p>
        <div className="row g2">
          {value && <button type="button" className="a-btn sm" onClick={() => onChange(undefined)}>Quitar</button>}
          <button type="button" className="a-btn sm" aria-expanded={open} aria-controls={`${id}-p`} onClick={() => setOpen((o) => !o)}>{open ? "Cerrar" : value ? "Cambiar" : "Elegir"}</button>
        </div>
      </div>
      {open && (
        <div id={`${id}-p`} className="stack g2">
          <label htmlFor={`${id}-q`} className="a-cap">Busca por palabra (ej. «juguetes», «flores», «regalo») o por número</label>
          <input id={`${id}-q`} className="a-input" value={q} autoFocus onChange={(e) => setQ(e.target.value)} placeholder="Buscar categoría de Google" />
          {error && <p className="a-err">{error}. Vuelve a intentarlo en un rato.</p>}
          {!list && !error && <p className="a-cap">Cargando la lista de Google…</p>}
          {list && q.trim() && !results.length && <p className="a-cap">No hay categorías con esas palabras.</p>}
          {results.length > 0 && (
            <ul className="stack g1" aria-labelledby={`${id}-l`} style={{ listStyle: "none", padding: 0, margin: 0, maxHeight: 280, overflowY: "auto" }}>
              {results.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    className="a-btn sm"
                    style={{ width: "100%", justifyContent: "flex-start", textAlign: "left", whiteSpace: "normal", height: "auto", minHeight: 44 }}
                    onClick={() => { onChange({ id: r.id, path: r.path }); setOpen(false); setQ(""); }}
                  >
                    {r.path}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
