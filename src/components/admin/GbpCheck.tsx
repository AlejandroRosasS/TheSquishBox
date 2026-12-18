"use client";

import { useEffect, useState } from "react";
import { checkLocalPlaceAction, findLocalPlaceAction, gbpReadyAction } from "@/app/admin/gbp-actions";
import { CHECK_LABEL, CHECK_ST, checkLocal } from "@/lib/gbpCheck";
import type { Local } from "@/lib/locales";
import type { PlaceDetails, PlaceHit } from "@/lib/shopin/places";

/**
 * Admin › Tiendas físicas: «Revisar mi ficha de Google». Encuentra la ficha del local en Google Maps, la lee y
 * dice qué no coincide con la web (dirección, teléfono, sitio web, horario) y qué falta (fotos, reseñas).
 * Solo lee: los cambios se hacen aquí o en Google Business.
 */
export function GbpCheck({ local: l, storeHost, brandName, onChange }: { local: Local; storeHost: string; brandName: string; onChange: (p: Partial<Local>) => void }) {
  const p = `gbp-${l.id}`;
  const [ready, setReady] = useState<boolean | null>(null);
  const [query, setQuery] = useState(() => [l.name && l.name !== brandName ? `${brandName} ${l.name}` : brandName, l.district || l.city].filter(Boolean).join(" "));
  const [hits, setHits] = useState<PlaceHit[] | null>(null);
  const [place, setPlace] = useState<PlaceDetails | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(!l.placeId);

  useEffect(() => {
    let live = true;
    gbpReadyAction().then((r) => live && setReady(r), () => live && setReady(false));
    return () => { live = false; };
  }, []);

  const check = async (id: string) => {
    setBusy(true);
    setErr(null);
    const r = await checkLocalPlaceAction(id).catch(() => ({ ok: false as const, message: "No pudimos conectar. Prueba de nuevo." }));
    setBusy(false);
    if (r.ok) setPlace(r.place);
    else setErr(r.message);
  };
  const find = async () => {
    setBusy(true);
    setErr(null);
    setHits(null);
    const r = await findLocalPlaceAction(query).catch(() => ({ ok: false as const, message: "No pudimos conectar. Prueba de nuevo." }));
    setBusy(false);
    if (!r.ok) { setErr(r.message); return; }
    setHits(r.hits);
    if (!r.hits.length) setErr("Google no encontró esa búsqueda. Prueba con el nombre como sale en Maps y el distrito.");
  };
  const choose = (h: PlaceHit) => {
    onChange({ placeId: h.id });
    setChoosing(false);
    setHits(null);
    void check(h.id);
  };

  const results = place ? checkLocal(l, place, storeHost) : [];
  const todo = results.filter((c) => c.state !== "ok");
  const ok = results.filter((c) => c.state === "ok");

  return (
    <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
      <legend className="a-field-legend">Revisar mi ficha de Google</legend>
      <p className="a-cap">Comparamos lo que Google Maps muestra de este local con lo que tienes aquí. Si la dirección, el teléfono o el horario no coinciden, Google confía menos en tu ficha y el cliente llega a una puerta cerrada.</p>
      {ready === null && <p className="a-cap" role="status">Cargando…</p>}
      {ready === false && <p className="a-cap" role="status">La revisión con Google Maps aún no está activa en tu tienda. Escríbele a Shopin.</p>}

      {ready && choosing && (
        <div className="stack g2">
          <div className="a-field">
            <label htmlFor={`${p}-q`}>Busca tu local como sale en Google Maps</label>
            <div className="row g2" style={{ flexWrap: "wrap" }}>
              <input id={`${p}-q`} className="a-input" style={{ flex: "1 1 220px" }} maxLength={200} value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void find(); } }} />
              <button type="button" className="a-btn" disabled={busy || query.trim().length < 3} onClick={() => void find()}>{busy ? "Buscando…" : "Buscar en Google Maps"}</button>
              {l.placeId && <button type="button" className="a-btn ghost" disabled={busy} onClick={() => { setChoosing(false); setHits(null); setErr(null); }}>Cancelar</button>}
            </div>
          </div>
          {hits && hits.length > 0 && (
            <ul className="stack g2" style={{ listStyle: "none", padding: 0, margin: 0 }} aria-label="Fichas encontradas en Google Maps">
              {hits.map((h) => (
                <li key={h.id} className="row between g2" style={{ flexWrap: "wrap" }}>
                  <span><b>{h.name}</b><br /><span className="a-cap">{h.address}</span></span>
                  <span className="row g1">
                    {h.mapsUrl && <a className="a-btn sm ghost" href={h.mapsUrl} target="_blank" rel="noreferrer">Ver en Maps</a>}
                    <button type="button" className="a-btn sm primary" onClick={() => choose(h)}>Es esta</button>
                  </span>
                </li>
              ))}
            </ul>
          )}
          <p className="a-cap">¿No aparece? Tu local aún no tiene ficha o no está verificada: créala en <a href="https://business.google.com/" target="_blank" rel="noreferrer">Google Business</a> con la misma dirección y horario que pones aquí.</p>
        </div>
      )}

      {ready && !choosing && l.placeId && (
        <div className="row g2" style={{ flexWrap: "wrap" }}>
          <button type="button" className="a-btn" disabled={busy} onClick={() => void check(l.placeId!)}>{busy ? "Leyendo tu ficha…" : place ? "Revisar otra vez" : "Revisar ahora"}</button>
          <button type="button" className="a-btn ghost" disabled={busy} onClick={() => { setChoosing(true); setPlace(null); }}>Cambiar de ficha</button>
        </div>
      )}

      {err && <p className="a-err" role="status">{err}</p>}

      {place && !choosing && (
        <div className="stack g3" role="region" aria-label="Resultado de la revisión de Google">
          <b>{todo.length ? `${place.name}: ${todo.length} ${todo.length === 1 ? "punto por revisar" : "puntos por revisar"}` : `${place.name}: todo coincide con la web`}</b>
          {todo.length > 0 && (
            <ul className="stack g2" style={{ listStyle: "none", padding: 0, margin: 0 }}>
              {todo.map((c) => (
                <li key={c.key} className="stack g1">
                  <span className="row g2" style={{ flexWrap: "wrap" }}><span className={`st ${CHECK_ST[c.state]}`}>{CHECK_LABEL[c.state]}</span> <b>{c.label}</b></span>
                  {(c.web || c.google) && (
                    <span className="a-cap">
                      {c.web && <>En la web: {c.web}</>}
                      {c.web && c.google && <br />}
                      {c.google && <>En Google: {c.google}</>}
                    </span>
                  )}
                  {c.fix && <span className="a-cap">{c.fix}</span>}
                </li>
              ))}
            </ul>
          )}
          {ok.length > 0 && <p className="a-cap">Coinciden: {ok.map((c) => c.label.toLowerCase()).join(", ")}.</p>}
          <div className="row g2" style={{ flexWrap: "wrap" }}>
            {place.mapsUrl && <a className="a-btn sm ghost" href={place.mapsUrl} target="_blank" rel="noreferrer">Ver la ficha en Maps</a>}
            <a className="a-btn sm ghost" href="https://business.google.com/" target="_blank" rel="noreferrer">Abrir Google Business</a>
            {place.mapsUrl && l.mapsUrl !== place.mapsUrl && (
              <button type="button" className="a-btn sm" onClick={() => onChange({ mapsUrl: place.mapsUrl!, ...(place.lat !== null && place.lng !== null ? { lat: place.lat, lng: place.lng } : {}) })}>
                Usar esta ficha para «Cómo llegar»
              </button>
            )}
          </div>
          <p className="a-cap">Si cambias algo aquí, toca «Guardar y publicar». Lo que cambies en Google puede tardar unos días en verse en esta revisión.</p>
        </div>
      )}
    </fieldset>
  );
}
