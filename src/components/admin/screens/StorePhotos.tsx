"use client";

import Link from "next/link";
import { useMemo } from "react";
import type { Storefront } from "@/lib/types";
import { useStoredDoc } from "@/lib/admin/useStoredDoc";
import { isContactForm } from "@/lib/customOrder";
import { FORMATS, OTHER_IMAGES, SLOTS, frameOf, sizeWarning, type FormatId, type Slot } from "@/lib/media";
import { MediaProvider, Photo } from "@/components/Photo";
import { useAdmin, useAdminCatalog } from "../AdminContext";
import { useAdminMedia, useMeasure } from "../AdminMedia";
import { useBrandTenant } from "../useBrand";
import { ImageSizeHint, SlotSizeHelp, SlotSizes } from "../ImageSize";

/** Una foto tal como se ve en la tienda: en qué formato y para qué pantalla. */
type Shot = { src: string; format: FormatId; label?: string };
/** Un espacio de imagen de la tienda (una sección, un acceso, un producto…). */
type Entry = { key: string; title: string; slot: Slot; href: string; edit: string; shots: Shot[] };
type Group = { page: string; entries: Entry[] };

/** Escritorio y celular de una sección con foto (si usa la misma foto en ambos, igual se muestran los dos recortes). */
function pair(slot: Slot, image: string, imageMobile?: string): Shot[] {
  if (slot.d === slot.m) return [{ src: image, format: slot.d }];
  return [
    { src: image, format: slot.d, label: "Escritorio" },
    { src: imageMobile || image, format: slot.m, label: imageMobile ? "Celular · foto propia" : "Celular" },
  ];
}

function ShotView({ shot, big }: { shot: Shot; big: boolean }) {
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
    </figure>
  );
}

function EntryRow({ e }: { e: Entry }) {
  const big = e.shots.length <= 2;
  return (
    <div className="sp-row">
      <div className="stack g2">
        <h3 className="sp-title">{e.title}</h3>
        <SlotSizes slot={e.slot} />
        <div className="row g3 wrap-row" style={{ alignItems: "center" }}>
          <Link className="a-btn sm" href={e.href}>{e.edit}</Link>
          <SlotSizeHelp slot={e.slot} />
        </div>
      </div>
      <div className="sp-shots">
        {e.shots.map((s, i) => <ShotView key={`${s.src}-${s.format}-${i}`} shot={s} big={big} />)}
      </div>
    </div>
  );
}

/**
 * Pestaña «En la tienda»: solo las fotos que hoy se ven, ordenadas por página y sección,
 * con su tamaño ideal (escritorio y celular) y cómo se ven a la derecha.
 */
export function StorePhotos() {
  const { bundle } = useAdmin();
  const { catalog } = useAdminCatalog();
  const { tenant, resolve } = useBrandTenant();
  const [texts] = useStoredDoc<Storefront>("texts");
  // Lo publicado es lo que se ve en la tienda; el borrador se avisa aparte.
  const sf = texts.published ?? bundle.storefront;
  const hasDraft = !!texts.draft && JSON.stringify(texts.draft) !== JSON.stringify(sf);

  const groups = useMemo<Group[]>(() => {
    const T = "/admin/textos";
    const home: Entry[] = [];
    if (sf.hero.image) home.push({ key: "hero", title: "Portada", slot: SLOTS.hero, href: T, edit: "Cambiar en Textos", shots: pair(SLOTS.hero, sf.hero.image, sf.hero.imageMobile) });
    const news = sf.news?.items.filter((n) => n.image) ?? [];
    if (news.length) home.push({ key: "news", title: `Novedades${sf.news.showOnHome ? "" : " (ocultas en la tienda)"}`, slot: SLOTS.news, href: T, edit: "Cambiar en Textos", shots: news.map((n) => ({ src: n.image, format: SLOTS.news.d, label: n.caption || undefined })) });
    sf.tiles.forEach((t, i) => {
      if (t.image) home.push({ key: `tile-${i}`, title: `Acceso «${t.title}»`, slot: SLOTS.tiles, href: T, edit: "Cambiar en Textos", shots: pair(SLOTS.tiles, t.image, t.imageMobile) });
    });
    if (tenant.customOrder.enabled && sf.partyBand.image) home.push({ key: "partyBand", title: SLOTS.partyBand.label, slot: SLOTS.partyBand, href: T, edit: "Cambiar en Textos", shots: pair(SLOTS.partyBand, sf.partyBand.image, sf.partyBand.imageMobile) });
    if (sf.inside.image) home.push({ key: "inside", title: SLOTS.inside.label, slot: SLOTS.inside, href: T, edit: "Cambiar en Textos", shots: pair(SLOTS.inside, sf.inside.image, sf.inside.imageMobile) });
    const models = sf.models.photos ? sf.models.photos.map((m) => m.image) : (bundle.catalog.collectibleModels?.items.slice(0, sf.models.max).map((m) => m.image) ?? []);
    if (models.filter(Boolean).length) home.push({ key: "models", title: "Modelos", slot: SLOTS.models, href: T, edit: "Cambiar en Textos", shots: models.filter(Boolean).map((src) => ({ src, format: SLOTS.models.d })) });

    const products: Entry[] = catalog.products
      .filter((p) => p.status !== "draft" && p.images.length)
      .map((p) => ({ key: `p-${p.id}`, title: p.name, slot: SLOTS.product, href: `/admin/productos/${encodeURIComponent(p.id)}`, edit: "Cambiar en el producto", shots: p.images.map((src) => ({ src, format: SLOTS.product.d })) }));

    const other: Entry[] = [];
    if (tenant.customOrder.enabled && !isContactForm(tenant) && sf.party?.image) other.push({ key: "party", title: `${SLOTS.party.label} (${tenant.customOrder.label})`, slot: SLOTS.party, href: T, edit: "Cambiar en Textos", shots: [{ src: sf.party.image, format: SLOTS.party.d }] });
    if (sf.notFound?.image) other.push({ key: "notFound", title: SLOTS.notFound.label, slot: SLOTS.notFound, href: T, edit: "Cambiar en Textos", shots: [{ src: sf.notFound.image, format: SLOTS.notFound.d }] });

    return [
      { page: "Inicio", entries: home },
      { page: "Productos (catálogo, página de producto y carrito)", entries: products },
      { page: "Otras páginas", entries: other },
    ].filter((g) => g.entries.length);
  }, [sf, catalog, bundle.catalog, tenant]);

  const logo = tenant.logo.type === "image" && tenant.logo.image ? tenant.logo.image : null;

  return (
    <div className="stack g5">
      {hasDraft && <div className="a-banner" role="note"><span>Tienes cambios sin publicar en Textos: aquí se ve lo publicado.</span></div>}

      {logo && (
        <section className="a-card stack g3" aria-labelledby="sp-all">
          <h2 className="a-h2" id="sp-all">Todas las páginas</h2>
          <div className="sp-row">
            <div className="stack g2">
              <h3 className="sp-title">Logo</h3>
              <ImageSizeHint spec="logo" />
              <div><Link className="a-btn sm" href="/admin/apariencia">Cambiar en Apariencia</Link></div>
            </div>
            <div className="sp-shots">
              <figure className="sp-shot">
                <div className="sp-logo">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={resolve(logo) ?? logo} alt={`Logo de ${tenant.name}`} />
                </div>
                <figcaption className="a-cap">Se muestra completo, sin recorte. {OTHER_IMAGES.logo.shape}.</figcaption>
              </figure>
            </div>
          </div>
        </section>
      )}

      {groups.map((g, gi) => (
        <section className="a-card stack g3" key={g.page} aria-labelledby={`sp-g${gi}`}>
          <h2 className="a-h2" id={`sp-g${gi}`}>{g.page}</h2>
          {g.entries.map((e) => <EntryRow key={e.key} e={e} />)}
        </section>
      ))}
    </div>
  );
}
