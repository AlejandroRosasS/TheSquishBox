"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { asset } from "@/lib/assets";
import type { AdminProduct } from "@/lib/admin/types";
import { ensureLine, freeId, productFromPost } from "@/lib/admin/newProduct";
import { cleanSlug, slugProblem, takenSlugs } from "@/lib/admin/renameProduct";
import { useAdmin, useAdminCatalog } from "../AdminContext";
import { AdminPage, BackLink, Switch } from "../AdminPage";
import { useIg } from "./useIg";
import { aiPostAction } from "@/app/admin/ai-actions";
import { AiBuyDialog } from "../AiBuyDialog";
import { useAiCall, useAiVisible } from "../ai/useAiCall";

/** slug: dirección elegida a mano (sin tocar = se sugiere desde el nombre). */
type Item = { name: string; slug?: string; line: string; mode: "stock" | "none"; vars: { label: string; price: string; cost: string; qty: number }[]; description?: string; aiNote?: string };


export function ConvertView() {
  const { bundle, toast } = useAdmin();
  const { tenant } = bundle;
  const router = useRouter();
  const { posts, st, setSt, markConverted } = useIg();
  const { catalog, setCatalog } = useAdminCatalog();
  const selected = st.sel.map((id) => posts.find((p) => p.id === id)).filter((p) => p && p.kind !== "done") as typeof posts;
  const [items, setItems] = useState<Record<string, Item>>({});
  const get = (id: string): Item => {
    const p = posts.find((x) => x.id === id)!;
    // Línea sugerida solo si existe en el catálogo; precio solo si el caption lo dice (nunca se inventa).
    const line = p.line && catalog.lines.some((l) => l.id === p.line) ? p.line : catalog.lines[0]?.id ?? "";
    const vars = (p.variants?.length ? p.variants : ["Única"]).map((label, i) => ({ label, price: p.prices?.[i] != null ? String(p.prices[i]) : "", cost: "", qty: 0 }));
    return items[id] ?? { name: p.name, line, mode: "stock", vars };
  };
  const set = (id: string, patch: Partial<Item>) => setItems((s) => ({ ...s, [id]: { ...get(id), ...patch } }));
  const setVar = (id: string, i: number, patch: Partial<Item["vars"][number]>) => set(id, { vars: get(id).vars.map((v, j) => (j === i ? { ...v, ...patch } : v)) });
  const pct = (p: string, c: string) => { const a = parseFloat(p), b = parseFloat(c); return a > 0 && b >= 0 ? `${Math.round(((a - b) / a) * 100)}%` : null; };
  const { busy: aiBusy, err: aiErr, ref: aiRef, call: aiCall } = useAiCall();
  const aiShow = useAiVisible()?.show ?? false;
  const [reading, setReading] = useState("");
  /** «✦ Leer el post con IA»: nombre, línea, opciones y descripción. Los precios solo si el post los dice. */
  const readPost = async (p: (typeof posts)[number]) => {
    setReading(p.id);
    const r = await aiCall(() => aiPostAction(p.caption ?? "", p.img ?? ""));
    setReading("");
    if (!r?.ok || !r.data) return;
    const d = r.data;
    const old = get(p.id);
    set(p.id, {
      name: d.name || old.name,
      line: d.line || old.line,
      // Si el asesor no ve precio, se mantiene el que ya estaba escrito.
      vars: d.variants.map((v, i) => ({ label: v.label, price: v.price != null ? String(v.price) : old.vars[i]?.price ?? "", cost: old.vars[i]?.cost ?? "", qty: old.vars[i]?.qty ?? 0 })),
      description: d.description,
      aiNote: `${d.why ? `${d.why} ` : ""}Usó ${d.credits} créditos.`,
    });
  };
  const missingPrice = selected.some((p) => get(p.id).vars.some((v) => !(parseFloat(v.price) > 0)));

  const commit = (status: AdminProduct["status"]) => {
    if (status !== "draft" && missingPrice) return toast("Falta el precio de alguna variante");
    const ids = takenSlugs(catalog.products);
    // Direcciones escritas a mano: se validan antes de crear nada.
    for (const p of selected) {
      const own = get(p.id).slug;
      if (own === undefined) continue;
      const problem = slugProblem(cleanSlug(own), ids);
      if (problem) return toast(`${get(p.id).name || "Producto"}: ${problem}`);
      ids.add(cleanSlug(own));
    }
    const newProducts: AdminProduct[] = [];
    const costs = { ...catalog.costs };
    const { catalog: withLine, line: fallbackLine } = ensureLine(catalog);
    selected.forEach((p) => {
      const it = get(p.id);
      const id = it.slug !== undefined ? cleanSlug(it.slug) : freeId(it.name, ids, p.id);
      ids.add(id);
      const product = productFromPost(p, {
        id,
        line: it.line || fallbackLine,
        name: it.name,
        status,
        mode: it.mode,
        vars: it.vars.map((v) => ({ label: v.label, price: parseFloat(v.price) || 0, qty: v.qty })),
      });
      if (it.description) {
        // Descripción escrita con IA: ya no se pisa con el texto del post.
        product.description = it.description;
        product.igSynced = false;
      }
      costs[id] = Object.fromEntries(product.variants.map((v, i) => [v.id, parseFloat(it.vars[i].cost) || 0]));
      newProducts.push(product);
    });
    setCatalog({ ...withLine, products: [...catalog.products, ...newProducts], costs });
    void markConverted(selected.map((p) => p.id));
    toast(status === "draft" ? "Guardados como borradores" : `${newProducts.length} ${newProducts.length === 1 ? "producto publicado" : "productos publicados"}`);
    router.push("/admin/productos");
  };
  return (
    <AdminPage title="Convertir en producto" back={{ href: "/admin/instagram", label: "Instagram" }} topRight={<span className="a-cap">{selected.length} posts</span>}>
      <div className="a-head">
        <div className="stack g1"><BackLink href="/admin/instagram" label="Instagram" /><h1 className="a-h1">Convertir en producto</h1><p className="a-sub">Fotos y texto ya vienen de Instagram. Solo define precio, costo, línea e inventario de cada variante.</p></div>
      </div>
      {!selected.length && (
        <section className="a-card"><p>No hay posts seleccionados.</p><Link className="a-btn" href="/admin/instagram" style={{ alignSelf: "flex-start" }}>Elegir posts</Link></section>
      )}
      {selected.map((p) => {
        const it = get(p.id);
        return (
          <section key={p.id} className="a-card" aria-label={it.name}>
            <div className="dr">
              <div className="stack g2"><div className="pic"><img src={asset(tenant.slug, p.img)} alt="" /></div><span className="a-cap">{p.reel ? "Reel" : "Post"}</span></div>
              <div className="stack g4">
                <div className="a-field"><label htmlFor={`n-${p.id}`}>Nombre</label><input id={`n-${p.id}`} className="a-input" value={it.name} onChange={(e) => set(p.id, { name: e.target.value })} /><span className="a-cap">Sugerido desde el caption. Puedes cambiarlo.</span></div>
                <div className="a-field">
                  <label htmlFor={`s-${p.id}`}>Dirección en la tienda</label>
                  <div className="row g2">
                    <span className="a-cap" aria-hidden="true">/p/</span>
                    <input id={`s-${p.id}`} className="a-input" spellCheck={false} autoCapitalize="none" autoComplete="off" value={it.slug ?? freeId(it.name, takenSlugs(catalog.products), p.id)} onChange={(e) => set(p.id, { slug: e.target.value.toLowerCase().replace(/\s+/g, "-") })} onBlur={() => it.slug !== undefined && set(p.id, { slug: cleanSlug(it.slug) })} />
                  </div>
                  <span className="a-cap">Te la sugerimos desde el nombre: cámbiala por palabras que la gente buscaría.</span>
                </div>
                {p.caption && <div className="cap">{p.caption}</div>}
                {aiShow && (
                  <div className="stack g2">
                    <div><button type="button" className="a-btn sm ai-btn" disabled={aiBusy} onClick={() => readPost(p)}>{reading === p.id ? "Leyendo el post…" : it.description ? "✦ Leer otra vez" : "✦ Leer el post con IA"}</button></div>
                    {reading === "" && aiErr && <p className="a-err" role="status">{aiErr}</p>}
                    {it.description && (
                      <div className="a-field">
                        <label htmlFor={`d-${p.id}`}>Descripción escrita con IA</label>
                        <textarea id={`d-${p.id}`} className="a-input" rows={5} value={it.description} onChange={(e) => set(p.id, { description: e.target.value })} />
                        <span className="a-cap">Reemplaza el texto del post en la ficha. {it.aiNote}</span>
                        <div><button type="button" className="a-btn sm ghost" onClick={() => set(p.id, { description: undefined, aiNote: undefined })}>Usar el texto del post</button></div>
                      </div>
                    )}
                  </div>
                )}
                <div className="g4c">
                  {it.vars.map((v, i) => (
                    <div key={`p${i}`} className="a-field"><label htmlFor={`p-${p.id}-${i}`}>Precio {v.label}</label><div className="a-prefix"><span>S/</span><input id={`p-${p.id}-${i}`} inputMode="decimal" value={v.price} placeholder="0" onChange={(e) => setVar(p.id, i, { price: e.target.value })} /></div></div>
                  ))}
                  {it.vars.map((v, i) => (
                    <div key={`c${i}`} className="a-field"><label htmlFor={`c-${p.id}-${i}`}>Costo {v.label}</label><div className="a-prefix"><span>S/</span><input id={`c-${p.id}-${i}`} inputMode="decimal" value={v.cost} placeholder="0" onChange={(e) => setVar(p.id, i, { cost: e.target.value })} /></div>{pct(v.price, v.cost) && <span className="marg">Margen {pct(v.price, v.cost)}</span>}</div>
                  ))}
                </div>
                <div className="a-grid2">
                  <div className="a-field"><label htmlFor={`l-${p.id}`}>Línea</label>{catalog.lines.length ? <select id={`l-${p.id}`} className="a-select" value={it.line} onChange={(e) => set(p.id, { line: e.target.value })}>{catalog.lines.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</select> : <span className="a-cap" id={`l-${p.id}`}>Se crea la línea «Productos». Puedes renombrarla en Productos.</span>}</div>
                  <div className="a-field"><span style={{ fontSize: 13, fontWeight: 600 }}>Inventario</span>
                    <div className="a-seg" role="radiogroup" aria-label="Inventario" style={{ width: "100%" }}>
                      <button className={it.mode === "none" ? "on" : ""} type="button" role="radio" aria-checked={it.mode === "none"} onClick={() => set(p.id, { mode: "none" })}>Sin stock</button>
                      <button className={it.mode === "stock" ? "on" : ""} type="button" role="radio" aria-checked={it.mode === "stock"} onClick={() => set(p.id, { mode: "stock" })}>Con stock</button>
                    </div>
                  </div>
                </div>
                {it.mode === "stock" ? (
                  <div className="row g5 wrap-row">
                    {it.vars.map((v, i) => (
                      <div className="row g3" key={i}><span style={{ fontWeight: 600 }}>{v.label}</span>
                        <div className="qty2"><button type="button" aria-label={`Restar ${v.label}`} onClick={() => setVar(p.id, i, { qty: Math.max(0, v.qty - 1) })}>−</button><span>{v.qty}</span><button type="button" aria-label={`Sumar ${v.label}`} onClick={() => setVar(p.id, i, { qty: v.qty + 1 })}>+</button></div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="row g3"><Switch on label="Disponible" /><span>Disponible <span className="a-cap">(se arma bajo pedido)</span></span></div>
                )}
                <div className="row between wrap-row g2"><span /><button className="a-btn sm ghost danger" type="button" onClick={() => setSt((s) => ({ ...s, sel: s.sel.filter((x) => x !== p.id) }))}>Quitar de la lista</button></div>
              </div>
            </div>
          </section>
        );
      })}
      {selected.length > 0 && (
        <div className="a-sticky">
          <span className="a-cap">Se publican en la tienda en el orden de su línea.</span>
          <div className="row g2">
            <button className="a-btn" type="button" onClick={() => commit("draft")}>Guardar borradores</button>
            <button className="a-btn primary" type="button" onClick={() => commit("published")}>Publicar {selected.length} {selected.length === 1 ? "producto" : "productos"}</button>
          </div>
        </div>
      )}
      <AiBuyDialog ref={aiRef} what="Tu Asesor IA lee el post (texto y foto) y llena el nombre, la línea, las opciones y una descripción que vende. Los precios solo si el post los dice." />
    </AdminPage>
  );
}
