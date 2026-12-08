"use client";
/* eslint-disable @next/next/no-img-element */

import Link from "next/link";
import { useMemo, useState } from "react";
import type { Seo, Storefront } from "@/lib/types";
import { useStoredDoc } from "@/lib/admin/useStoredDoc";
import { faviconOf } from "@/lib/brand";
import { asset } from "@/lib/assets";
import type { AdminProduct } from "@/lib/admin/types";
import { useDoc } from "@/lib/admin/useDoc";
import { isContactForm } from "@/lib/customOrder";
import { FORMATS, OTHER_IMAGES, SLOTS, frameOf, idealSize, sizeWarning, type FormatId, type Slot } from "@/lib/media";
import { MediaProvider, Photo } from "@/components/Photo";
import { useAdmin, useAdminCatalog } from "../AdminContext";
import { useAdminMedia, useMeasure } from "../AdminMedia";
import { useBrandTenant } from "../useBrand";
import { ImageSizeHint, SlotSizeHelp, SlotSizes } from "../ImageSize";
import { PhotoPicker } from "../PhotoPicker";
import { AIRefresh, AIUndo } from "../AdminIcons";

/** Una foto tal como se ve en la tienda: en qué formato y para qué pantalla. */
type Shot = {
  src: string; format: FormatId; label?: string;
  /** Cambia esta foto (abre el selector). */
  set?: (src: string) => void;
  /** Solo celular con foto propia: volver a la de escritorio. */
  reset?: () => void;
};
type Pick = { title: string; format: FormatId; set: (src: string) => void };
/** Un espacio de imagen de la tienda (una sección, un acceso, un producto…). */
type Entry = { key: string; title: string; slot: Slot; href: string; edit: string; shots: Shot[] };
type Group = { page: string; entries: Entry[]; link?: { href: string; label: string; note: string } };

/** Escritorio y celular de una sección con foto (si usa la misma foto en ambos, igual se muestran los dos recortes). */
function pair(slot: Slot, v: { image: string; imageMobile?: string }, put: (v: { image: string; imageMobile?: string }) => void): Shot[] {
  const { image, imageMobile } = v;
  /** Si la foto de celular queda igual a la de escritorio, se guarda sin `imageMobile`. */
  const setD = (src: string) => put({ image: src, imageMobile: imageMobile === src ? undefined : imageMobile });
  const setM = (src: string) => put({ image, imageMobile: src === image ? undefined : src });
  if (slot.d === slot.m) return [{ src: image, format: slot.d, set: setD }];
  return [
    { src: image, format: slot.d, label: "Escritorio", set: setD },
    { src: imageMobile || image, format: slot.m, label: imageMobile ? "Celular · foto propia" : "Celular · misma foto", set: setM, reset: imageMobile ? () => put({ image }) : undefined },
  ];
}

/** Escribe image/imageMobile en un objeto de Textos sin dejar `imageMobile` vacío. */
function withImages<T extends { image: string; imageMobile?: string }>(obj: T, v: { image: string; imageMobile?: string }): T {
  const next = { ...obj, image: v.image } as T;
  if (v.imageMobile) next.imageMobile = v.imageMobile;
  else delete next.imageMobile;
  return next;
}

function ShotView({ shot, big, onPick }: { shot: Shot; big: boolean; onPick: (p: Pick) => void }) {
  const { media } = useAdminMedia();
  useMeasure(shot.src);
  const f = FORMATS[shot.format];
  const item = media[shot.src];
  const warn = sizeWarning(item?.width, shot.format, frameOf(media, shot.src, shot.format).zoom);
  // Alto parecido para todas: las horizontales salen más anchas, como en la tienda.
  const h = big ? 220 : 150;
  return (
    <figure className="sp-shot" style={{ width: `min(100%, ${Math.round((h * f.w) / f.h)}px)` }}>
      <div className="slot-img" style={{ aspectRatio: `${f.w} / ${f.h}` }}>
        <MediaProvider mode="d"><Photo src={shot.src} alt="" slot={shot.format} /></MediaProvider>
      </div>
      <figcaption className="a-cap">
        {shot.label && <b style={{ color: "var(--a-text)" }}>{shot.label} · </b>}
        {item?.width ? `tu foto: ${item.width} × ${item.height} px` : f.label.toLowerCase()}
      </figcaption>
      {warn && <p className="a-cap warn-txt" role="note">Más chica que lo ideal: puede verse borrosa.</p>}
      {shot.set && (
        <div className="row g2 wrap-row">
          <button className="a-btn sm" type="button" onClick={() => onPick({ title: shot.label ? `Cambiar foto · ${shot.label.split(" · ")[0]}` : "Cambiar foto", format: shot.format, set: shot.set! })}>
            <AIRefresh size="sm" /> {shot.label?.startsWith("Celular · misma") ? "Usar otra foto" : "Cambiar foto"}
          </button>
          {shot.reset && <button className="a-btn sm ghost" type="button" onClick={shot.reset}><AIUndo size="sm" /> Usar la de escritorio</button>}
        </div>
      )}
    </figure>
  );
}

function EntryRow({ e, onPick }: { e: Entry; onPick: (p: Pick) => void }) {
  const big = e.shots.length <= 2;
  return (
    <div className="sp-row">
      <div className="stack g2">
        <h3 className="sp-title">{e.title}</h3>
        <SlotSizes slot={e.slot} />
        <div className="row g3 wrap-row" style={{ alignItems: "center" }}>
          <Link className="a-btn sm ghost" href={e.href}>{e.edit}</Link>
          <SlotSizeHelp slot={e.slot} />
        </div>
      </div>
      <div className="sp-shots">
        {e.shots.map((s, i) => <ShotView key={`${s.src}-${s.format}-${i}`} shot={s} big={big} onPick={onPick} />)}
      </div>
    </div>
  );
}

/**
 * Pestaña «En la tienda»: solo las fotos que hoy se ven, ordenadas por página y sección,
 * con su tamaño ideal (escritorio y celular) y cómo se ven a la derecha.
 */
export function StorePhotos() {
  const { bundle, toast } = useAdmin();
  const { catalog, setCatalog } = useAdminCatalog();
  const { tenant, resolve } = useBrandTenant();
  // Mismo documento que Textos: lo que cambies aquí queda como borrador hasta publicar.
  const doc = useDoc<Storefront>("texts", bundle.storefront);
  const sf = doc.value;
  const [pick, setPick] = useState<Pick | null>(null);
  const [seoDoc] = useStoredDoc<Seo>("seo");

  const groups = useMemo<Group[]>(() => {
    const T = (sec: string) => `/admin/textos?seccion=${sec}`;
    const ed = "Más opciones en Textos";
    const put = <K extends keyof Storefront>(k: K, f: (cur: Storefront[K]) => Storefront[K]) => doc.edit((prev) => ({ ...prev, [k]: f(prev[k]) }));
    const home: Entry[] = [];
    if (sf.hero.image) home.push({ key: "hero", title: "Portada", slot: SLOTS.hero, href: T("hero"), edit: ed, shots: pair(SLOTS.hero, sf.hero, (v) => put("hero", (c) => withImages(c, v))) });
    const news = sf.news?.items ?? [];
    if (news.some((n) => n.image)) home.push({
      key: "news", title: `Novedades${sf.news.showOnHome ? "" : " (ocultas en la tienda)"}`, slot: SLOTS.news, href: T("news"), edit: ed,
      shots: news.flatMap((n, i) => (n.image ? [{ src: n.image, format: SLOTS.news.d, label: n.caption || undefined, set: (src: string) => put("news", (c) => ({ ...c, items: c.items.map((x, j) => (j === i ? { ...x, image: src } : x)) })) }] : [])),
    });
    if (sf.highlights.some((h) => h.image)) home.push({
      key: "highlights", title: "Círculos destacados", slot: SLOTS.highlight, href: T("highlights"), edit: ed,
      shots: sf.highlights.flatMap((h, i) => (h.image ? [{ src: h.image, format: SLOTS.highlight.d, label: h.label || undefined, set: (src: string) => put("highlights", (c) => c.map((x, j) => (j === i ? { ...x, image: src } : x))) }] : [])),
    });
    sf.tiles.forEach((t, i) => {
      if (t.image) home.push({ key: `tile-${i}`, title: `Acceso «${t.title}»`, slot: SLOTS.tiles, href: T("highlights"), edit: ed, shots: pair(SLOTS.tiles, t, (v) => put("tiles", (c) => c.map((x, j) => (j === i ? withImages(x, v) : x)))) });
    });
    if (tenant.customOrder.enabled && sf.partyBand.image) home.push({ key: "partyBand", title: SLOTS.partyBand.label, slot: SLOTS.partyBand, href: T("partyBand"), edit: ed, shots: pair(SLOTS.partyBand, sf.partyBand, (v) => put("partyBand", (c) => withImages(c, v))) });
    if (sf.inside.image) home.push({ key: "inside", title: SLOTS.inside.label, slot: SLOTS.inside, href: T("inside"), edit: ed, shots: pair(SLOTS.inside, sf.inside, (v) => put("inside", (c) => withImages(c, v))) });
    if (sf.models.photos?.some((m) => m.image)) {
      home.push({
        key: "models", title: "Modelos", slot: SLOTS.models, href: T("models"), edit: ed,
        shots: sf.models.photos.flatMap((m, i) => (m.image ? [{ src: m.image, format: SLOTS.models.d, set: (src: string) => put("models", (c) => ({ ...c, photos: (c.photos ?? []).map((x, j) => (j === i ? { ...x, image: src } : x)) })) }] : [])),
      });
    } else {
      // Sin fotos propias, el recuadro usa los modelos del catálogo: se cambian desde Textos › Modelos.
      const models = (bundle.catalog.collectibleModels?.items.slice(0, sf.models.max).map((m) => m.image) ?? []).filter(Boolean);
      if (models.length) home.push({ key: "models", title: "Modelos", slot: SLOTS.models, href: T("models"), edit: "Cambiar en Textos", shots: models.map((src) => ({ src, format: SLOTS.models.d })) });
    }

    /** Fotos de producto: se guardan al toque en el producto, igual que en su ficha. */
    const setProductPhoto = (p: AdminProduct, i: number) => (src: string) => {
      const images = p.images.map((x, j) => (j === i ? src : x));
      const igImages = p.igImages ?? (p.igSynced ? p.images : []);
      setCatalog({ ...catalog, products: catalog.products.map((x) => (x.id === p.id ? { ...x, images, igImages, photosSynced: false } : x)) });
      toast(`Foto de «${p.name}» guardada`);
    };
    const drafts = catalog.products.filter((p) => p.status === "draft").length;
    const products: Entry[] = catalog.products
      .filter((p) => p.status !== "draft" && p.images.length)
      .map((p) => ({ key: `p-${p.id}`, title: p.name, slot: SLOTS.product, href: `/admin/productos/${encodeURIComponent(p.id)}`, edit: "Agregar u ordenar fotos", shots: p.images.map((src, i) => ({ src, format: SLOTS.product.d, set: setProductPhoto(p, i) })) }));

    const other: Entry[] = [];
    if (tenant.customOrder.enabled && !isContactForm(tenant) && sf.party?.image) other.push({ key: "party", title: `${SLOTS.party.label} (${tenant.customOrder.label})`, slot: SLOTS.party, href: T("party"), edit: ed, shots: [{ src: sf.party.image, format: SLOTS.party.d, set: (src) => put("party", (c) => ({ ...c, image: src })) }] });
    if (sf.notFound?.image) other.push({ key: "notFound", title: SLOTS.notFound.label, slot: SLOTS.notFound, href: T("notFound"), edit: ed, shots: [{ src: sf.notFound.image, format: SLOTS.notFound.d, set: (src) => put("notFound", (c) => ({ ...c, image: src })) }] });

    return [
      { page: "Inicio", entries: home },
      {
        page: "Productos (catálogo, página de producto y carrito)", entries: products,
        link: {
          href: "/admin/productos", label: "Ir a Productos",
          note: drafts
            ? `Aquí salen los productos publicados. Tienes ${drafts} ${drafts === 1 ? "borrador" : "borradores"} con más fotos por revisar en Productos.`
            : "Para agregar, ordenar o quitar fotos de un producto, entra a Productos.",
        },
      },
      { page: "Otras páginas", entries: other },
    ].filter((g) => g.entries.length || g.link);
  }, [sf, doc, catalog, setCatalog, toast, bundle.catalog, tenant]);

  const logo = tenant.logo.type === "image" && tenant.logo.image ? tenant.logo.image : null;
  const fav = faviconOf(tenant);
  const share = (seoDoc.published ?? bundle.seo).shareImage;

  return (
    <div className="stack g5">
      {doc.status !== "live" && (
        <div className="a-banner warn sp-publish" role="status">
          <span><b>{doc.status === "dirty" ? "Cambiaste fotos y aún no se ven en la tienda." : "Tienes un borrador de Textos sin publicar."}</b> Aquí ves cómo quedará. Las fotos de producto se guardan al toque.</span>
          <span className="row g2 wrap-row">
            <button className="a-btn sm ghost" type="button" disabled={doc.busy} onClick={async () => { if (await doc.discard()) toast("Cambios descartados"); }}>Descartar</button>
            {doc.status === "dirty" && <button className="a-btn sm" type="button" disabled={doc.busy} onClick={async () => { if (await doc.saveDraft()) toast("Borrador guardado"); }}>Guardar borrador</button>}
            <button className="a-btn sm primary" type="button" disabled={doc.busy} onClick={async () => { if (await doc.publish()) toast("Fotos publicadas en la tienda"); }}>Publicar</button>
          </span>
        </div>
      )}

      <section className="a-card stack g3" aria-labelledby="sp-all">
        <h2 className="a-h2" id="sp-all">Todas las páginas</h2>
        {logo && (
          <div className="sp-row">
            <div className="stack g2">
              <h3 className="sp-title">Logo</h3>
              <ImageSizeHint spec="logo" />
              <div><Link className="a-btn sm" href="/admin/apariencia">Cambiar en Apariencia</Link></div>
            </div>
            <div className="sp-shots">
              <figure className="sp-shot">
                <div className="sp-logo"><img src={resolve(logo) ?? logo} alt={`Logo de ${tenant.name}`} /></div>
                <figcaption className="a-cap">Se muestra completo, sin recorte. {OTHER_IMAGES.logo.shape}.</figcaption>
              </figure>
            </div>
          </div>
        )}
        <div className="sp-row">
          <div className="stack g2">
            <h3 className="sp-title">Ícono de la pestaña (favicon)</h3>
            <ImageSizeHint spec="favicon" />
            <div><Link className="a-btn sm" href="/admin/apariencia">Cambiar en Apariencia</Link></div>
          </div>
          <div className="sp-shots">
            <figure className="sp-shot">
              {fav ? (
                <div className="row g3" style={{ alignItems: "flex-end" }}>
                  <img className="fav-prev" style={{ width: 96, height: 96 }} src={resolve(fav) ?? asset(tenant.slug, fav)} alt="" />
                  <span className="fav-tab"><img src={resolve(fav) ?? asset(tenant.slug, fav)} alt="" width={16} height={16} /><span>{tenant.name}</span></span>
                </div>
              ) : <span className="a-cap">Sin ícono: el navegador muestra uno genérico.</span>}
              <figcaption className="a-cap">{tenant.favicon ? "Ícono propio." : "Hoy se usa tu logo como ícono."} Así se ve en grande y en la pestaña.</figcaption>
            </figure>
          </div>
        </div>
        {share && (
          <div className="sp-row">
            <div className="stack g2">
              <h3 className="sp-title">Imagen al compartir</h3>
              <ImageSizeHint spec="share" />
              <div><Link className="a-btn sm" href="/admin/seo">Cambiar en SEO</Link></div>
            </div>
            <div className="sp-shots">
              <figure className="sp-shot" style={{ width: "min(100%, 400px)" }}>
                <div className="slot-img" style={{ aspectRatio: "1200 / 630" }}><img src={resolve(share) ?? asset(tenant.slug, share)} alt="" /></div>
                <figcaption className="a-cap">Así sale el link de tu tienda en WhatsApp y redes.</figcaption>
              </figure>
            </div>
          </div>
        )}
      </section>

      {groups.map((g, gi) => (
        <section className="a-card stack g3" key={g.page} aria-labelledby={`sp-g${gi}`}>
          <div className="row between g2 wrap-row" style={{ alignItems: "center" }}>
            <h2 className="a-h2" id={`sp-g${gi}`}>{g.page}</h2>
            {g.link && <Link className="a-btn sm" href={g.link.href}>{g.link.label}</Link>}
          </div>
          {g.link && <p className="a-cap" style={{ margin: 0 }}>{g.link.note}</p>}
          {g.entries.map((e) => <EntryRow key={e.key} e={e} onPick={setPick} />)}
        </section>
      ))}
      <PhotoPicker
        open={!!pick}
        title={pick?.title ?? "Cambiar foto"}
        hint={pick ? `${FORMATS[pick.format].label}. Tamaño ideal: ${idealSize(pick.format)} (ancho × alto). Después puedes encuadrarla en Galería.` : undefined}
        onPick={(src) => { pick?.set(src); setPick(null); }}
        onClose={() => setPick(null)}
      />
    </div>
  );
}
