"use client";

import { useState } from "react";
import { aiLocalAction } from "@/app/admin/ai-actions";
import { LEVEL_LABEL, PRIO_ST, type LocalAdvice } from "@/lib/ai/config";
import { MODE_LABEL, type Local } from "@/lib/locales";
import { AiBuyDialog } from "../AiBuyDialog";
import { copyText, useAiCall } from "./useAiCall";

/** Lo que el asesor necesita saber del local (sin URLs de fotos: solo cuántas hay). */
const brief = (l: Local) => ({
  nombre: l.name,
  direccion: l.address,
  referencia: l.reference ?? null,
  distrito: l.district,
  ciudad: l.city,
  telefono: l.phone ?? null,
  whatsapp: l.whatsapp ?? null,
  tieneLinkDeGoogleMaps: Boolean(l.mapsUrl),
  tienePinEnElMapa: l.lat !== undefined && l.lng !== undefined,
  fotosEnLaWeb: l.photos.length,
  atencion: MODE_LABEL[l.mode],
  horario: l.hours,
  cierresEspeciales: l.closures.length,
  nota: l.note ?? null,
  recojoDePedidosWeb: Boolean(l.pickup),
  estacionamiento: Boolean(l.parking),
  accesible: Boolean(l.accessible),
});

/**
 * Admin › Tiendas físicas: «✦ Consejos para Google Business». El asesor revisa los datos del local y arma la lista
 * de lo que su ficha de Google (Maps) debe tener, la descripción lista para pegar, categorías e ideas de publicaciones.
 */
export function AiLocalAdvice({ local }: { local: Local }) {
  const { busy, err, ref, call } = useAiCall();
  const [res, setRes] = useState<LocalAdvice | null>(null);
  const [copied, setCopied] = useState<string>("");
  const run = async () => {
    const r = await call(() => aiLocalAction(brief(local)));
    if (r?.ok && r.data) setRes(r.data);
  };
  const copy = async (k: string, t: string) => { if (await copyText(t)) setCopied(k); };
  const todo = res?.checklist.filter((c) => !c.done) ?? [];
  const done = res?.checklist.filter((c) => c.done) ?? [];

  return (
    <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="a-field-legend">Google Business (tu ficha en Google Maps)</legend>
      <p className="a-cap">Cuando alguien busca «{local.district ? `tienda en ${local.district}` : "tienda cerca de mí"}», Google muestra primero las fichas de Google Maps. Tu Asesor IA revisa este local y te dice qué completar o mejorar en tu ficha.</p>
      <div>
        <button type="button" className="a-btn sm ai-btn" disabled={busy} onClick={run}>{busy ? "El asesor está revisando tu local…" : res ? "Pedir otra revisión" : "✦ Consejos para Google Business"}</button>
      </div>
      {err && <p className="a-err" role="status">{err}</p>}
      {res && (
        <div className="seo-ai stack g3" role="region" aria-label="Consejos para Google Business">
          <b>{res.headline}</b>
          {todo.length > 0 && (
            <ul className="ai-dx-list">
              {todo.map((c, i) => <li key={i} className={PRIO_ST[c.level]}><span className={`st ${PRIO_ST[c.level]}`}>{LEVEL_LABEL[c.level]}</span> <b>{c.title}</b><span className="a-cap">{c.detail}</span></li>)}
            </ul>
          )}
          {done.length > 0 && <p className="a-cap">Ya lo tienes: {done.map((c) => c.title).join(" · ")}.</p>}
          {res.categories.length > 0 && (
            <div className="seo-ai-opt">
              <span className="stack g1"><span className="a-label">Categorías</span><span>Principal: <b>{res.categories[0]}</b>{res.categories.length > 1 ? ` · Secundarias: ${res.categories.slice(1).join(", ")}` : ""}</span></span>
              <button type="button" className="a-btn sm" onClick={() => copy("cat", res.categories.join(", "))}>{copied === "cat" ? "Copiado ✓" : "Copiar"}</button>
            </div>
          )}
          {res.description && (
            <div className="seo-ai-opt">
              <span className="stack g1"><span className="a-label">Descripción para tu ficha ({res.description.length}/750)</span><span>{res.description}</span></span>
              <button type="button" className="a-btn sm" onClick={() => copy("desc", res.description)}>{copied === "desc" ? "Copiado ✓" : "Copiar"}</button>
            </div>
          )}
          {res.posts.map((p, i) => (
            <div key={i} className="seo-ai-opt">
              <span className="stack g1"><span className="a-label">Idea de publicación {i + 1}</span><span>{p}</span></span>
              <button type="button" className="a-btn sm" onClick={() => copy(`p${i}`, p)}>{copied === `p${i}` ? "Copiado ✓" : "Copiar"}</button>
            </div>
          ))}
          <a className="a-btn sm" style={{ alignSelf: "flex-start" }} href="https://business.google.com/" target="_blank" rel="noreferrer">Abrir Google Business</a>
        </div>
      )}
      <AiBuyDialog ref={ref} what="Tu Asesor IA revisa cada local y te dice qué le falta a tu ficha de Google Maps para salir en «tienda cerca de mí»: categorías, descripción lista para pegar, fotos, reseñas e ideas de publicaciones." />
    </fieldset>
  );
}
