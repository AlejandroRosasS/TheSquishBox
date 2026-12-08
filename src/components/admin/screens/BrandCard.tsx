"use client";
/* eslint-disable @next/next/no-img-element */

import { useState } from "react";
import { Logo } from "@/components/Logo";
import { withBrand, type Brand } from "@/lib/brand";
import { useAdmin } from "../AdminContext";
import { useAdminMedia } from "../AdminMedia";
import { ColorField } from "../ColorField";
import { PhotoPicker } from "../PhotoPicker";
import { ImageSizeHint } from "../ImageSize";
import { OTHER_IMAGES } from "@/lib/media";
import { asset } from "@/lib/assets";
import { faviconOf } from "@/lib/brand";

/** Nombre, subtítulo del panel y logo de la marca (parte del documento de Apariencia). */
/** `pageBg` = color «Fondo» de la paleta que se está editando (la franja lo usa si no tiene color propio). */
export function BrandCard({ value, onChange, pageBg, pageText, headerBad, iconsBad }: { value: Brand; onChange: (b: Brand) => void; pageBg: string; pageText: string; headerBad?: boolean; iconsBad?: boolean }) {
  const { bundle } = useAdmin();
  const { resolve } = useAdminMedia();
  const [picking, setPicking] = useState<null | "logo" | "favicon">(null);
  const hasLetters = !!bundle.tenant.logo.lines?.length;
  const shown = withBrand(bundle.tenant, value);
  const setLogo = (patch: Partial<Brand["logo"]>) => onChange({ ...value, logo: { ...value.logo, ...patch } });
  const noName = !value.name.trim();
  const ink = bundle.storefront.brand.ink;
  const footerBg = bundle.tenant.brandColors[ink] ?? ink;
  const fav = value.favicon || faviconOf(shown);

  return (
    <section className="a-card" aria-labelledby="ap-brand">
      <h2 className="a-h2" id="ap-brand">Nombre y logo</h2>
      <div className="brand-cols">
        <div className="stack g4">
          <div className="a-field">
            <label htmlFor="br-name">Nombre de la marca</label>
            <input id="br-name" className="a-input" value={value.name} aria-invalid={noName || undefined} aria-describedby="br-name-h" onChange={(e) => onChange({ ...value, name: e.target.value })} />
            <p className="a-cap" id="br-name-h">{noName ? "Escribe el nombre para poder publicar." : "Se usa en la tienda, el título de las páginas, los textos legales y este panel."}</p>
          </div>
          <div className="a-field">
            <label htmlFor="br-sub">Subtítulo en el panel</label>
            <input id="br-sub" className="a-input" value={value.subtitle} aria-describedby="br-sub-h" onChange={(e) => onChange({ ...value, subtitle: e.target.value })} />
            <p className="a-cap" id="br-sub-h">Solo lo ve tu equipo, debajo del nombre en el menú.</p>
          </div>

          <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="a-label" style={{ marginBottom: 8 }}>Logo</legend>
            {hasLetters && (
              <div className="a-seg" role="radiogroup" aria-label="Tipo de logo" style={{ alignSelf: "flex-start" }}>
                {([["image", "Imagen"], ["css", "Con letras"]] as const).map(([k, l]) => (
                  <button key={k} type="button" role="radio" aria-checked={value.logo.type === k} className={value.logo.type === k ? "on" : ""} onClick={() => setLogo({ type: k })}>{l}</button>
                ))}
              </div>
            )}
            {value.logo.type === "image" ? (
              <div className="stack g2">
                <button className="a-btn" type="button" style={{ alignSelf: "flex-start" }} onClick={() => setPicking("logo")}>{value.logo.image ? "Cambiar imagen" : "Elegir imagen"}</button>
                <p className="a-cap">Se muestra con su forma: redonda, cuadrada o alargada, sin recortarla.</p>
                <ImageSizeHint spec="logo" />
              </div>
            ) : (
              <ColorField id="br-bg" label="Fondo del logo" hint="círculo detrás de las letras" value={value.logo.background ?? "#141018"} onChange={(hex) => setLogo({ background: hex })} />
            )}
          </fieldset>

          <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="a-label" style={{ marginBottom: 8 }}>Franja del logo</legend>
            <div className="a-seg" role="radiogroup" aria-label="Fondo de la franja del logo" style={{ alignSelf: "flex-start" }}>
              <button type="button" role="radio" aria-checked={!value.headerBg} className={!value.headerBg ? "on" : ""} onClick={() => { const next = { ...value }; delete next.headerBg; delete next.headerText; delete next.headerIcons; onChange(next); }}>Igual a la paleta</button>
              <button type="button" role="radio" aria-checked={!!value.headerBg} className={value.headerBg ? "on" : ""} onClick={() => onChange({ ...value, headerBg: value.headerBg || pageBg, headerText: value.headerText || pageText, headerIcons: value.headerIcons || value.headerText || pageText })}>Colores propios</button>
            </div>
            {value.headerBg ? (
              <>
                <ColorField id="br-header" label="Fondo de la franja" hint="detrás del logo y el menú" value={value.headerBg} onChange={(hex) => onChange({ ...value, headerBg: hex })} bad={headerBad} />
                <ColorField id="br-header-text" label="Letras del menú" hint="links de la franja" value={value.headerText || pageText} onChange={(hex) => onChange({ ...value, headerText: hex })} bad={headerBad} />
                <ColorField id="br-header-icons" label="Íconos" hint="menú del celular, buscar y carrito" value={value.headerIcons || value.headerText || pageText} onChange={(hex) => onChange({ ...value, headerIcons: hex })} bad={iconsBad} />
              </>
            ) : (
              <p className="a-cap">Hoy usa los colores «Fondo» y «Texto» de la paleta. Elige «Colores propios» para que combine con tu logo.</p>
            )}
            {(headerBad || iconsBad) && <p className="a-err">{headerBad ? "Las letras" : "Los íconos"} no se ven bien sobre este fondo: cambia uno de los colores.</p>}
          </fieldset>

          <fieldset className="stack g2" style={{ border: 0, padding: 0, margin: 0 }}>
            <legend className="a-label" style={{ marginBottom: 8 }}>Ícono de la pestaña (favicon)</legend>
            <div className="row g3 wrap-row" style={{ alignItems: "center" }}>
              {fav ? <img className="fav-prev" src={resolve(fav) ?? asset(bundle.tenant.slug, fav)} alt="" width={48} height={48} /> : <span className="fav-prev" aria-hidden="true" />}
              <button className="a-btn" type="button" onClick={() => setPicking("favicon")}>{value.favicon ? "Cambiar ícono" : "Elegir ícono"}</button>
              {value.favicon && <button className="a-btn ghost" type="button" onClick={() => { const next = { ...value }; delete next.favicon; onChange(next); }}>Usar el logo</button>}
            </div>
            <p className="a-cap">{value.favicon ? "Se ve en la pestaña del navegador y junto a tu tienda en Google." : "Hoy se usa tu logo. Sube un ícono cuadrado si el logo no se entiende en chiquito."}</p>
            <ImageSizeHint spec="favicon" />
          </fieldset>
        </div>

        <div className="stack g3" aria-label="Así se ve">
          <p className="a-label">Así se ve</p>
          <div className="brand-prev">
            <span className="a-cap">Menú del panel</span>
            <div className="a-brand" style={{ padding: 0 }}>
              <Logo tenant={shown} size="sm" resolve={resolve} />
              <div className="a-brand-txt">
                <b>{shown.name}</b>
                <p className="a-cap">{value.subtitle}</p>
              </div>
            </div>
          </div>
          <div className="brand-prev">
            <span className="a-cap">Pestaña del navegador</span>
            <span className="fav-tab">
              {fav ? <img src={resolve(fav) ?? asset(bundle.tenant.slug, fav)} alt="" width={16} height={16} /> : <span className="fav-none" />}
              <span>{shown.name}</span>
            </span>
          </div>
          <div className="brand-prev store-tone" style={{ background: value.headerBg || pageBg, color: value.headerBg ? value.headerText || pageText : pageText }}>
            <span className="a-cap" style={{ color: "inherit", opacity: 0.8 }}>Cabecera de la tienda</span>
            <Logo tenant={shown} resolve={resolve} />
          </div>
          <div className="brand-prev" style={{ background: footerBg, color: "#fff" }}>
            <span className="a-cap" style={{ color: "inherit", opacity: 0.8 }}>Pie de la tienda</span>
            <Logo tenant={shown} size="lg" resolve={resolve} />
          </div>
        </div>
      </div>

      <PhotoPicker
        open={!!picking}
        title={picking === "favicon" ? "Ícono de la pestaña" : "Logo de la marca"}
        hint={picking === "favicon"
          ? `Cuadrado, con el símbolo o la inicial de tu marca. Tamaño ideal: ${OTHER_IMAGES.favicon.size}, PNG.`
          : `Elige una imagen o sube una nueva. Se verá completa, con su forma. Tamaño ideal: ${OTHER_IMAGES.logo.size}.`}
        onPick={(src) => { if (picking === "favicon") onChange({ ...value, favicon: src }); else setLogo({ type: "image", image: src }); setPicking(null); }}
        onClose={() => setPicking(null)}
      />
    </section>
  );
}
