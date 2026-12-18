"use client";

import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import type { Storefront } from "@/lib/types";
import { useStoredDoc } from "@/lib/admin/useStoredDoc";
import { FORMATS, SLOTS, hasTwoFormats, type FormatId, type MediaItem } from "@/lib/media";
import { useAdmin, useAdminCatalog } from "../AdminContext";
import { useAdminMedia } from "../AdminMedia";
import { AdminPage } from "../AdminPage";
import { FrameEditor, type FrameTarget } from "../FrameEditor";
import { OriginTag, Thumb, UploadButton } from "../PhotoPicker";
import { StorePhotos } from "./StorePhotos";
import { AICrop, AITrash } from "../AdminIcons";
import { AiPhotoReview, HEAVY_KB, fmtKb, usePhotoWeights } from "../ai/AiPhotoReview";

type Use = { label: string; href: string; format: FormatId; formatM?: FormatId; mobile?: boolean };
type Filter = "all" | "ig" | "upload" | "unused";
type TabId = "tienda" | "galeria";
const TABS: { id: TabId; label: string }[] = [{ id: "tienda", label: "En la tienda" }, { id: "galeria", label: "Galería" }];

const SECTION_LABEL: Record<string, string> = { hero: "Portada", partyBand: "Banda de pedido especial", inside: "¿Qué hay dentro?" };

/** Biblioteca de fotos de la marca: las de Instagram y las subidas, dónde se usa cada una y su encuadre. */
export function PhotosView() {
  const { bundle, toast } = useAdmin();
  const { catalog } = useAdminCatalog();
  const { list, remove } = useAdminMedia();
  const [tab, setTab] = useState<TabId>("tienda");
  const tabRefs = useRef<Record<TabId, HTMLButtonElement | null>>({ tienda: null, galeria: null });
  const onTabKey = (e: React.KeyboardEvent) => {
    const i = TABS.findIndex((t) => t.id === tab);
    const next = e.key === "ArrowRight" ? i + 1 : e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? TABS.length - 1 : null;
    if (next === null) return;
    e.preventDefault();
    const id = TABS[(next + TABS.length) % TABS.length].id;
    setTab(id);
    tabRefs.current[id]?.focus();
  };
  const [filter, setFilter] = useState<Filter>("all");
  const [open, setOpen] = useState<string | null>(null);
  const [review, setReview] = useState<string | null>(null);
  const [texts] = useStoredDoc<Storefront>("texts");
  // Cuenta tanto lo publicado como el borrador de Textos, para no borrar una foto que está por publicarse.
  const docs = useMemo(() => [texts.draft, texts.published ?? bundle.storefront].filter(Boolean) as Storefront[], [texts, bundle.storefront]);

  const uses = useMemo(() => {
    const out: Record<string, Use[]> = {};
    const add = (src: string | undefined, u: Use) => {
      if (src) (out[src] ??= []).push(u);
    };
    for (const p of catalog.products) p.images.forEach((src) => add(src, { label: p.name, href: `/admin/productos/${encodeURIComponent(p.id)}`, format: SLOTS.product.d }));
    for (const sf of docs) {
    for (const key of ["hero", "partyBand", "inside"] as const) {
      const s = sf[key];
      const slot = SLOTS[key];
      add(s.image, { label: SECTION_LABEL[key], href: "/admin/textos", format: slot.d, ...(hasTwoFormats(slot) && !s.imageMobile ? { formatM: slot.m } : {}) });
      if (s.imageMobile) add(s.imageMobile, { label: `${SECTION_LABEL[key]} (celular)`, href: "/admin/textos", format: slot.m, mobile: true });
    }
    sf.tiles.forEach((t) => {
      add(t.image, { label: `Acceso «${t.title}»`, href: "/admin/textos", format: SLOTS.tiles.d, ...(!t.imageMobile ? { formatM: SLOTS.tiles.m } : {}) });
      if (t.imageMobile) add(t.imageMobile, { label: `Acceso «${t.title}» (celular)`, href: "/admin/textos", format: SLOTS.tiles.m, mobile: true });
    });
    }
    // Sin repetir el mismo uso (borrador y publicado suelen coincidir).
    for (const k of Object.keys(out)) out[k] = out[k].filter((u, i, a) => a.findIndex((x) => x.label === u.label && x.format === u.format) === i);
    return out;
  }, [catalog.products, docs]);

  const items = list.filter((m) => (filter === "all" ? true : filter === "unused" ? !uses[m.src] : m.origin === filter));
  const weights = usePhotoWeights(tab === "galeria" ? items.map((m) => m.src) : []);
  const heavy = items.filter((m) => (weights[m.src] ?? 0) / 1024 > HEAVY_KB).length;
  const reviewing = review ? list.find((m) => m.src === review) : undefined;
  const counts = { all: list.length, ig: list.filter((m) => m.origin === "ig").length, upload: list.filter((m) => m.origin === "upload").length, unused: list.filter((m) => !uses[m.src]).length };

  /** Formatos donde se ve la foto (sin repetir). Si no se usa todavía, el de producto. */
  const targets = (m: MediaItem): FrameTarget[] => {
    const seen = new Map<FormatId, string>();
    for (const u of uses[m.src] ?? []) {
      if (!seen.has(u.format)) seen.set(u.format, u.mobile ? "Celular" : u.formatM ? "Escritorio" : FORMATS[u.format].label);
      if (u.formatM && !seen.has(u.formatM)) seen.set(u.formatM, "Celular");
    }
    if (!seen.size) seen.set(SLOTS.product.d, "Producto");
    return [...seen].map(([format, label]) => ({ src: m.src, format, label: `${label} · ${FORMATS[format].label}` }));
  };

  const del = (m: MediaItem) => {
    if (uses[m.src]) return toast("Esta foto está en uso. Quítala primero de donde aparece.");
    remove(m.src);
    if (open === m.src) setOpen(null);
    toast("Foto borrada");
  };

  return (
    <AdminPage title="Fotos" topRight={<UploadButton className="a-btn sm primary" label="Subir" />}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Fotos</h1>
          <p className="a-sub">{tab === "tienda"
            ? "Las fotos que hoy se ven en tu tienda, por página y sección, con el tamaño ideal para escritorio y celular."
            : "Las fotos de Instagram y las que subes. Elige dónde va cada una en Productos o en Textos, y aquí ajusta su encuadre en cada formato."}</p>
        </div>
        <span className="only-d"><UploadButton className="a-btn primary" label="Subir fotos" /></span>
      </div>

      <div className="a-seg a-tabs" role="tablist" aria-label="Secciones de fotos" onKeyDown={onTabKey}>
        {TABS.map((t) => (
          <button key={t.id} ref={(el) => { tabRefs.current[t.id] = el; }} id={`ft-tab-${t.id}`} type="button" role="tab" className={tab === t.id ? "on" : ""} aria-selected={tab === t.id} aria-controls={`ft-panel-${t.id}`} tabIndex={tab === t.id ? 0 : -1} onClick={() => setTab(t.id)}>{t.label}</button>
        ))}
      </div>

      <div role="tabpanel" id="ft-panel-tienda" aria-labelledby="ft-tab-tienda" hidden={tab !== "tienda"}>
        {tab === "tienda" && <StorePhotos />}
      </div>

      <div role="tabpanel" id="ft-panel-galeria" aria-labelledby="ft-tab-galeria" hidden={tab !== "galeria"} className={tab === "galeria" ? "stack g5" : undefined}>
      <div className="a-seg" role="radiogroup" aria-label="Mostrar" style={{ alignSelf: "flex-start", maxWidth: "100%", overflowX: "auto" }}>
        {([["all", "Todas"], ["ig", "De Instagram"], ["upload", "Tuyas"], ["unused", "Sin usar"]] as [Filter, string][]).map(([k, l]) => (
          <button key={k} type="button" role="radio" aria-checked={filter === k} className={filter === k ? "on" : ""} onClick={() => setFilter(k)}>{l} · {counts[k]}</button>
        ))}
      </div>

      {open && list.some((m) => m.src === open) && (
        <section className="a-card" aria-label="Encuadre">
          <div className="row between"><h2 className="a-h2">Encuadre</h2></div>
          <FrameEditor key={open} targets={targets(list.find((m) => m.src === open)!)} onClose={() => setOpen(null)} />
        </section>
      )}

      {heavy > 0 && (
        <p className="a-banner info" role="status">{heavy === 1 ? "1 foto pesa" : `${heavy} fotos pesan`} más de {HEAVY_KB} KB: en el celular tardan en cargar y Google lo toma en cuenta. Las que subes desde aquí se achican solas; las más pesadas suelen venir de Instagram o de subidas antiguas.</p>
      )}

      {reviewing && (
        <section className="a-card stack g3" aria-label="Revisar foto">
          <div className="row g3 wrap-row" style={{ alignItems: "flex-start" }}>
            <div className="lib-ph" style={{ width: 140, flex: "0 0 140px" }}><Thumb src={reviewing.src} alt={reviewing.alt ?? ""} /></div>
            <div className="grow stack g2" style={{ minWidth: 220 }}>
              <h2 className="a-h2">Revisar foto</h2>
              <AiPhotoReview
                key={reviewing.src}
                src={reviewing.src}
                use={(uses[reviewing.src] ?? []).map((u) => u.label).join(", ")}
                width={reviewing.width}
                height={reviewing.height}
                onClose={() => setReview(null)}
              />
            </div>
          </div>
        </section>
      )}

      {items.length ? (
        <div className="lib-grid">
          {items.map((m) => {
            const u = uses[m.src] ?? [];
            return (
              <div className="lib-it" key={m.src}>
                <div className="lib-ph">
                  <Thumb src={m.src} alt={m.alt ?? ""} />
                  <OriginTag item={m} />
                </div>
                <span className="a-cap" style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                  {m.width ? `${m.width} × ${m.height} px` : m.name ?? m.src.split("/").pop()}
                  {weights[m.src] ? <> · <span className={weights[m.src] / 1024 > HEAVY_KB ? "lib-heavy" : undefined}>{fmtKb(weights[m.src])}</span></> : null}
                </span>
                <span className="a-cap">
                  {u.length ? <>En <Link href={u[0].href} style={{ color: "inherit" }}>{u[0].label}</Link>{u.length > 1 ? ` y ${u.length - 1} más` : ""}</> : "Sin usar"}
                </span>
                <div className="row g2">
                  <button className="a-btn sm grow" type="button" aria-pressed={open === m.src} onClick={() => setOpen(open === m.src ? null : m.src)}><AICrop size="sm" /> Encuadrar</button>
                  <button className="a-btn sm ai-btn" type="button" style={{ width: 44, padding: 0 }} aria-label="Revisar foto con el Asesor IA" title="Revisar con el Asesor IA" aria-pressed={review === m.src} onClick={() => { setReview(review === m.src ? null : m.src); window.scrollTo({ top: 0, behavior: "smooth" }); }}>✦</button>
                  {m.origin === "upload" && (
                    <button className="a-btn sm ghost danger" type="button" style={{ width: 44, padding: 0 }} aria-label="Borrar foto" onClick={() => del(m)}><AITrash size="sm" /></button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="a-sub">{filter === "upload" ? "Aún no subes fotos." : "No hay fotos para mostrar."}</p>
      )}
      </div>
    </AdminPage>
  );
}
