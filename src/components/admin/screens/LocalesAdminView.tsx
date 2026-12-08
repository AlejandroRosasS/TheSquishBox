"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { AdminPage, Switch } from "../AdminPage";
import { useAdmin } from "../AdminContext";
import { useDb } from "../DbContext";
import { HelpLink } from "../HelpLink";
import { ImageSizeHint } from "../ImageSize";
import { PhotoPicker, Thumb } from "../PhotoPicker";
import { AIDown, AIPlus, AITrash, AIUp } from "../AdminIcons";
import { useTenantUsage } from "../SubscriptionPanel";
import { refreshStore } from "@/app/admin/actions";
import { PLAN_LABEL } from "@/lib/plans";
import { toPath } from "@/lib/customPages";
import { businessOf, isPlaceholder } from "@/lib/legal";
import {
  DAYS, LOCALES_ROUTE, MODE_LABEL, coordsFromMapsUrl, defaultLocales, fullAddress, localPath, localProblems, localesOf, newLocal,
  type DayKey, type Local, type LocalMode, type LocalesConfig,
} from "@/lib/locales";
import type { Tenant } from "@/lib/types";

type TenantDoc = Tenant & Record<string, unknown>;

/**
 * Admin › Tiendas físicas: locales de la marca para la página pública /locales.
 * Se guarda en el documento publicado de la marca (site_docs kind 'tenant', `locales`), el que lee la tienda.
 */
export function LocalesAdminView() {
  const db = useDb();
  const router = useRouter();
  const { bundle, toast } = useAdmin();
  const [doc, setDoc] = useState<TenantDoc | null | undefined>(undefined);
  const [saved, setSaved] = useState<LocalesConfig>(() => localesOf(bundle.tenant));
  const [cfg, setCfg] = useState<LocalesConfig>(saved);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!db || db.state.phase !== "ready") return;
    const { data, error: e } = await db.client.from("site_docs").select("body").eq("tenant_id", db.state.tenantId).eq("kind", "tenant").eq("stage", "published").maybeSingle();
    if (e) { setError(e.message); setDoc(null); return; }
    const body = (data?.body as TenantDoc | undefined) ?? null;
    setDoc(body);
    const c = body ? localesOf(body) : defaultLocales();
    setSaved(c);
    setCfg(c);
  }, [db]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial desde la base
    void load();
  }, [load]);

  // Tope de tiendas físicas según el plan (Shopin › Planes). Sin datos del plan, no se limita.
  const { usage } = useTenantUsage();
  const max = usage ? usage.plans[usage.plan].locales : null;
  const atCap = max != null && cfg.items.length >= max;
  const overCap = max != null && cfg.items.length > max;
  const planName = usage ? PLAN_LABEL[usage.plan] : "";

  const dirty = useMemo(() => JSON.stringify(cfg) !== JSON.stringify(saved), [cfg, saved]);
  const ids = cfg.items.map((l) => l.id);
  const ready = cfg.items.filter((l) => l.visible && !localProblems(l).length);
  const host = bundle.tenant.domain && !bundle.tenant.domain.startsWith("[") ? bundle.tenant.domain : "tutienda.com";

  const setLocal = (id: string, patch: Partial<Local>) => setCfg((c) => ({ ...c, items: c.items.map((l) => (l.id === id ? { ...l, ...patch } : l)) }));
  const move = (i: number, d: -1 | 1) => setCfg((c) => {
    const items = [...c.items];
    const j = i + d;
    if (j < 0 || j >= items.length) return c;
    [items[i], items[j]] = [items[j], items[i]];
    return { ...c, items };
  });
  const remove = (l: Local) => {
    if (!window.confirm(`¿Quitar «${l.name || "este local"}»? Se borra al guardar.`)) return;
    setCfg((c) => ({ ...c, items: c.items.filter((x) => x.id !== l.id) }));
    if (open === l.id) setOpen(null);
  };
  const add = () => {
    const l = newLocal(ids, bundle.tenant.city && !isPlaceholder(bundle.tenant.city) ? bundle.tenant.city : "Lima");
    setCfg((c) => ({ ...c, items: [...c.items, l] }));
    setOpen(l.id);
  };
  const b = businessOf(bundle.tenant, bundle.storefront);
  const fromBusiness = () => {
    const l = { ...newLocal(ids), name: bundle.tenant.name, address: b.address, phone: isPlaceholder(b.phone) ? undefined : b.phone };
    setCfg((c) => ({ ...c, items: [...c.items, l] }));
    setOpen(l.id);
  };

  const save = async () => {
    setError(null);
    if (!db || db.state.phase !== "ready" || !doc) return setError("La marca no está cargada en la base.");
    const seen = new Set<string>();
    for (const l of cfg.items) {
      if (!l.id) return setError(`Falta la dirección de «${l.name || "un local"}».`);
      if (seen.has(l.id)) return setError(`Dos locales usan la dirección «${l.id}». Cambia una.`);
      seen.add(l.id);
    }
    if (overCap && cfg.items.length > saved.items.length) return setError(`Tu plan ${planName} permite ${max} ${max === 1 ? "tienda física" : "tiendas físicas"}. Quita una o cambia de plan en Ajustes › Suscripción.`);
    if (cfg.enabled && !ready.length) return setError("Para mostrar la página, deja al menos un local visible con nombre, dirección y horario.");
    setBusy(true);
    const next: LocalesConfig = { ...cfg, label: cfg.label.trim() || "Locales", title: cfg.title.trim() || "Nuestros locales" };
    const body: TenantDoc = { ...doc, locales: next };
    const { data: rows, error: e } = await db.client.from("site_docs").update({ body, updated_at: new Date().toISOString() }).eq("tenant_id", db.state.tenantId).eq("kind", "tenant").eq("stage", "published").select("tenant_id");
    setBusy(false);
    if (e) return setError(e.message);
    if (!rows?.length) return setError("No tienes permiso para cambiar esto. Pídeselo a quien administra la tienda.");
    await refreshStore();
    await load();
    router.refresh();
    toast(next.enabled ? "Locales guardados y publicados" : "Locales guardados (la página está apagada)");
  };

  const top = (
    <div className="row g2">
      <button className="a-btn primary sm" type="button" disabled={!dirty || busy} onClick={() => void save()}>{busy ? "Guardando…" : "Guardar"}</button>
    </div>
  );

  if (!db) {
    return (
      <AdminPage title="Tiendas físicas">
        <h1 className="a-h1">Tiendas físicas</h1>
        <p className="a-sub">Se configuran cuando la tienda está conectada a la base.</p>
      </AdminPage>
    );
  }
  if (db.state.phase !== "ready" || doc === undefined) return <AdminPage title="Tiendas físicas"><p className="a-cap">Cargando…</p></AdminPage>;

  return (
    <AdminPage title="Tiendas físicas" topRight={top}>
      <div className="row between g3" style={{ flexWrap: "wrap" }}>
        <div>
          <h1 className="a-h1">Tiendas físicas</h1>
          <p className="a-sub">Tus locales con dirección, fotos, mapa, «Cómo llegar» y horario. Cada uno puede atender con horario fijo o solo con cita.</p>
        </div>
        <span className={`st ${saved.enabled && ready.length ? "pagado" : "cancelado"}`}>{saved.enabled && ready.length ? "En la tienda" : "Apagada"}</span>
      </div>

      <section className="a-card stack g4" aria-labelledby="loc-page">
        <h2 className="a-h2" id="loc-page">Página de locales</h2>
        <div className="row between g3">
          <div><b>Mostrar en la tienda</b><p className="a-cap">Agrega «{cfg.label || "Locales"}» al menú y la página {host}{LOCALES_ROUTE}. Apagada, la dirección no existe.</p></div>
          <Switch on={cfg.enabled} onChange={(v) => setCfg((c) => ({ ...c, enabled: v }))} label="Mostrar la página de locales" />
        </div>
        <div className="a-grid2">
          <div className="a-field">
            <label htmlFor="loc-label">Nombre del link en el menú</label>
            <input id="loc-label" className="a-input" maxLength={30} value={cfg.label} placeholder="Locales" onChange={(e) => setCfg((c) => ({ ...c, label: e.target.value }))} />
          </div>
          <div className="a-field">
            <label htmlFor="loc-eyebrow">Texto chico sobre el título</label>
            <input id="loc-eyebrow" className="a-input" maxLength={40} value={cfg.eyebrow} placeholder="Visítanos" onChange={(e) => setCfg((c) => ({ ...c, eyebrow: e.target.value }))} />
          </div>
        </div>
        <div className="a-field">
          <label htmlFor="loc-title">Título (con 2 o más locales)</label>
          <input id="loc-title" className="a-input" maxLength={80} value={cfg.title} onChange={(e) => setCfg((c) => ({ ...c, title: e.target.value }))} />
        </div>
        <div className="a-field">
          <label htmlFor="loc-lead">Bajada (también es la descripción para Google)</label>
          <textarea id="loc-lead" className="a-textarea" maxLength={300} value={cfg.lead} onChange={(e) => setCfg((c) => ({ ...c, lead: e.target.value }))} />
        </div>
        {saved.enabled && ready.length > 0 && <a className="a-btn" href={LOCALES_ROUTE} target="_blank" rel="noreferrer" style={{ alignSelf: "flex-start" }}>Ver en la tienda</a>}
      </section>

      <section className="a-card stack g4" aria-labelledby="loc-list" style={{ marginTop: 16 }}>
        <div className="row between g3" style={{ flexWrap: "wrap" }}>
          <h2 className="a-h2" id="loc-list">Locales ({cfg.items.length})</h2>
          <div className="row g2" style={{ flexWrap: "wrap" }}>
            {!cfg.items.length && !isPlaceholder(b.address) && b.address.trim() && <button className="a-btn" type="button" onClick={fromBusiness}>Usar mis datos de empresa</button>}
            <button className="a-btn primary" type="button" onClick={add} disabled={atCap}><AIPlus size="sm" /> Nueva tienda</button>
          </div>
        </div>
        {max != null && (
          <p className="a-cap" style={overCap ? { color: "var(--a-red)" } : undefined}>
            {overCap
              ? `Tienes ${cfg.items.length} tiendas y tu plan ${planName} permite ${max}. Quita las que sobran o `
              : `Tu plan ${planName} permite hasta ${max} ${max === 1 ? "tienda física" : "tiendas físicas"}${atCap ? ". Para agregar más, " : ". "}`}
            {(overCap || atCap) && <Link href="/admin/ajustes#suscripcion">cambia de plan</Link>}
            {(overCap || atCap) && "."}
          </p>
        )}
        {!cfg.items.length && <p className="a-cap">Aún no tienes locales. Agrega el primero con «Nueva tienda».</p>}
        {cfg.items.map((l, i) => {
          const problems = localProblems(l);
          const isOpen = open === l.id;
          return (
            <div key={i} className="loc-a-item">
              <div className="row between g3" style={{ flexWrap: "wrap" }}>
                <div className="grow" style={{ minWidth: 0 }}>
                  <b>{l.name || "Local sin nombre"}</b>
                  <p className="a-cap">{fullAddress(l) || "Sin dirección"} · {MODE_LABEL[l.mode]}</p>
                  {problems.length > 0 && <p className="a-cap" style={{ color: "var(--a-red)" }}>Falta {problems.join(", ")}: no se muestra en la tienda.</p>}
                </div>
                <span className={`st ${l.visible && !problems.length ? "pagado" : "cancelado"}`}>{l.visible ? (problems.length ? "Incompleto" : "Visible") : "Oculto"}</span>
                <div className="row g1">
                  <button className="a-btn ghost sm" type="button" aria-label={`Subir ${l.name || "local"}`} disabled={i === 0} onClick={() => move(i, -1)}><AIUp size="sm" /></button>
                  <button className="a-btn ghost sm" type="button" aria-label={`Bajar ${l.name || "local"}`} disabled={i === cfg.items.length - 1} onClick={() => move(i, 1)}><AIDown size="sm" /></button>
                  <button className="a-btn sm" type="button" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : l.id)}>{isOpen ? "Cerrar" : "Editar"}</button>
                </div>
              </div>
              {isOpen && (
                <LocalEditor
                  local={l}
                  others={ids.filter((x) => x !== l.id)}
                  host={host}
                  count={cfg.items.length}
                  onChange={(patch) => {
                    setLocal(l.id, patch);
                    if (patch.id !== undefined) setOpen(patch.id);
                  }}
                  onRemove={() => remove(l)}
                />
              )}
            </div>
          );
        })}
      </section>

      {error && <div className="a-banner warn" role="alert" style={{ marginTop: 16 }}><span>{error}</span></div>}
      <div className="row g2" style={{ marginTop: 16, flexWrap: "wrap" }}>
        <button className="a-btn primary" type="button" disabled={!dirty || busy} onClick={() => void save()}>{busy ? "Guardando…" : "Guardar y publicar"}</button>
        {dirty && <button className="a-btn ghost" type="button" disabled={busy} onClick={() => { setCfg(saved); setError(null); }}>Descartar cambios</button>}
      </div>
    </AdminPage>
  );
}

function LocalEditor({ local: l, others, host, count, onChange, onRemove }: { local: Local; others: string[]; host: string; count: number; onChange: (p: Partial<Local>) => void; onRemove: () => void }) {
  const [picker, setPicker] = useState(false);
  const [idDraft, setIdDraft] = useState(l.id);
  const p = `loc-${l.id}`;
  const coords = l.lat !== undefined && l.lng !== undefined;

  const commitId = () => {
    const v = toPath(idDraft);
    if (!v || others.includes(v)) { setIdDraft(l.id); return; }
    setIdDraft(v);
    if (v !== l.id) onChange({ id: v });
  };
  const onMaps = (url: string) => {
    const c = coordsFromMapsUrl(url);
    onChange({ mapsUrl: url || undefined, ...(c ? { lat: c.lat, lng: c.lng } : {}) });
  };
  const setDay = (d: DayKey, ranges: Local["hours"][DayKey]) => onChange({ hours: { ...l.hours, [d]: ranges } });
  const copyMonday = () => {
    const mon = l.hours.mon;
    onChange({ hours: { ...l.hours, tue: [...mon], wed: [...mon], thu: [...mon], fri: [...mon], sat: [...mon] } });
  };

  return (
    <div className="stack g4" style={{ paddingTop: 16 }}>
      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Datos</legend>
        <div className="a-grid2">
          <div className="a-field">
            <label htmlFor={`${p}-name`}>Nombre del local</label>
            <input id={`${p}-name`} className="a-input" maxLength={60} placeholder="Ej.: Surco" value={l.name} onChange={(e) => onChange({ name: e.target.value })} />
          </div>
          <div className="a-field">
            <label htmlFor={`${p}-id`}>Dirección de su página</label>
            <input id={`${p}-id`} className="a-input" maxLength={40} spellCheck={false} value={idDraft} onChange={(e) => setIdDraft(e.target.value)} onBlur={commitId} aria-describedby={`${p}-id-h`} />
            <p className="a-cap" id={`${p}-id-h`}>{count > 1 ? `Queda como ${host}${LOCALES_ROUTE}/${toPath(idDraft) || "…"}` : `Con un solo local, su ficha es ${host}${LOCALES_ROUTE}`}</p>
          </div>
        </div>
        <div className="a-field">
          <label htmlFor={`${p}-addr`}>Dirección</label>
          <input id={`${p}-addr`} className="a-input" maxLength={120} placeholder="Av. Ejemplo 123" value={l.address} onChange={(e) => onChange({ address: e.target.value })} />
        </div>
        <div className="a-grid3">
          <div className="a-field">
            <label htmlFor={`${p}-dist`}>Distrito</label>
            <input id={`${p}-dist`} className="a-input" maxLength={60} value={l.district} onChange={(e) => onChange({ district: e.target.value })} />
          </div>
          <div className="a-field">
            <label htmlFor={`${p}-city`}>Ciudad</label>
            <input id={`${p}-city`} className="a-input" maxLength={60} value={l.city} onChange={(e) => onChange({ city: e.target.value })} />
          </div>
          <div className="a-field">
            <label htmlFor={`${p}-ref`}>Referencia (opcional)</label>
            <input id={`${p}-ref`} className="a-input" maxLength={120} placeholder="Frente al parque…" value={l.reference ?? ""} onChange={(e) => onChange({ reference: e.target.value || undefined })} />
          </div>
        </div>
        <div className="a-grid2">
          <div className="a-field">
            <label htmlFor={`${p}-phone`}>Teléfono del local (opcional)</label>
            <input id={`${p}-phone`} className="a-input" type="tel" inputMode="tel" maxLength={20} value={l.phone ?? ""} onChange={(e) => onChange({ phone: e.target.value || undefined })} />
          </div>
          <div className="a-field">
            <label htmlFor={`${p}-wa`}>WhatsApp del local (opcional)</label>
            <input id={`${p}-wa`} className="a-input" type="tel" inputMode="tel" maxLength={20} value={l.whatsapp ?? ""} onChange={(e) => onChange({ whatsapp: e.target.value || undefined })} aria-describedby={`${p}-wa-h`} />
            <p className="a-cap" id={`${p}-wa-h`}>Vacío = se usa el WhatsApp de la marca.</p>
          </div>
        </div>
      </fieldset>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Ubicación en el mapa</legend>
        <div className="a-field">
          <div className="row between g2"><label htmlFor={`${p}-maps`}>Link de Google Maps (opcional)</label>
            <HelpLink title="Link de Google Maps" href="https://www.google.com/maps" hrefLabel="Abrir Google Maps">
              <p>Sirve para que el pin del mapa y el botón «Cómo llegar» caigan exacto en tu puerta.</p>
              <p>En la computadora: busca tu local en Google Maps, haz clic derecho sobre el punto exacto y copia el link de la barra del navegador (el largo, que tiene números con «@»). Pégalo aquí: leemos la ubicación solos.</p>
              <p>Si no pones el link, usamos la dirección escrita, que casi siempre funciona.</p>
              <p>Si tu local tiene ficha en Google (Google Business Profile), pon esta página de la tienda como sitio web y como link de citas en esa ficha.</p>
            </HelpLink>
          </div>
          <input id={`${p}-maps`} className="a-input" inputMode="url" spellCheck={false} placeholder="https://www.google.com/maps/place/…" value={l.mapsUrl ?? ""} onChange={(e) => onMaps(e.target.value.trim())} aria-describedby={`${p}-maps-h`} />
          <p className="a-cap" id={`${p}-maps-h`}>{coords ? `Ubicación leída: ${l.lat?.toFixed(5)}, ${l.lng?.toFixed(5)}` : l.mapsUrl ? "No encontramos la ubicación en ese link (los links cortos maps.app.goo.gl no la traen): usamos la dirección escrita." : "Sin link usamos la dirección escrita."}</p>
        </div>
        {coords && <button className="a-btn ghost sm" type="button" style={{ alignSelf: "flex-start" }} onClick={() => onChange({ lat: undefined, lng: undefined })}>Quitar ubicación exacta</button>}
      </fieldset>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Fotos</legend>
        <div className="loc-a-photos">
          {l.photos.map((src, i) => (
            <div key={src} className="loc-a-photo">
              <Thumb src={src} alt={i === 0 ? "Foto principal" : `Foto ${i + 1}`} />
              <div className="row g1">
                {i > 0 && <button className="a-btn ghost sm" type="button" onClick={() => onChange({ photos: [src, ...l.photos.filter((x) => x !== src)] })}>Principal</button>}
                <button className="a-btn ghost sm" type="button" aria-label={`Quitar foto ${i + 1}`} onClick={() => onChange({ photos: l.photos.filter((x) => x !== src) })}><AITrash size="sm" /></button>
              </div>
              {i === 0 && <span className="a-cap">Principal</span>}
            </div>
          ))}
          {l.photos.length < 5 && <button className="a-btn" type="button" onClick={() => setPicker(true)}><AIPlus size="sm" /> Agregar foto</button>}
        </div>
        <ImageSizeHint spec="local" />
        <PhotoPicker open={picker} title="Foto del local" hint="Horizontal 16:10, ideal 1280 × 800 px." exclude={l.photos} onClose={() => setPicker(false)} onPick={(src) => { onChange({ photos: [...l.photos, src].slice(0, 5) }); setPicker(false); }} />
      </fieldset>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Atención</legend>
        <div className="a-seg" role="radiogroup" aria-label="Cómo atiende el local" style={{ justifySelf: "start", maxWidth: "100%", overflowX: "auto" }}>
          {(Object.keys(MODE_LABEL) as LocalMode[]).map((m) => (
            <button key={m} type="button" role="radio" aria-checked={l.mode === m} className={l.mode === m ? "on" : ""} onClick={() => onChange({ mode: m })}>{MODE_LABEL[m]}</button>
          ))}
        </div>
        <div className="row g2" style={{ flexWrap: "wrap" }}>
          <p className="a-cap" style={{ margin: 0 }}>
            {l.mode === "hours" && "El cliente puede venir en el horario de abajo."}
            {l.mode === "appointment" && "No hay horario abierto: el horario de abajo es el de las citas. El botón «Reservar cita» abre WhatsApp por ahora; pronto será un calendario."}
            {l.mode === "both" && "Horario abierto y, además, botón «Reservar cita» (por WhatsApp por ahora)."}
          </p>
          <HelpLink title="Solo con cita">
            <p>Úsalo si no atiendes en un horario fijo, por ejemplo un showroom o un taller donde recibes a cada cliente.</p>
            <p>La página muestra «Atención solo con cita», el horario en que das citas y un botón para reservar. A Google le decimos que es solo con cita, así no aparece como «abierto».</p>
          </HelpLink>
        </div>
        <div className="loc-a-hours">
          {DAYS.map((d) => {
            const ranges = l.hours[d.key];
            const on = ranges.length > 0;
            return (
              <div key={d.key} className="loc-a-day">
                <label className="row g2" style={{ minHeight: 44, minWidth: 130 }}>
                  <input type="checkbox" checked={on} onChange={(e) => setDay(d.key, e.target.checked ? [{ from: "10:00", to: "19:00" }] : [])} />
                  <b>{d.label}</b>
                </label>
                {on ? (
                  <div className="row g2" style={{ flexWrap: "wrap" }}>
                    {ranges.map((r, i) => (
                      <span key={i} className="row g1">
                        <input className="a-input" type="time" step={900} aria-label={`${d.label}, turno ${i + 1}, desde`} value={r.from} onChange={(e) => setDay(d.key, ranges.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))} style={{ width: 120 }} />
                        <span aria-hidden="true">–</span>
                        <input className="a-input" type="time" step={900} aria-label={`${d.label}, turno ${i + 1}, hasta`} value={r.to} onChange={(e) => setDay(d.key, ranges.map((x, j) => (j === i ? { ...x, to: e.target.value } : x)))} style={{ width: 120 }} />
                        {i === 1 && <button className="a-btn ghost sm" type="button" aria-label={`Quitar segundo turno del ${d.label.toLowerCase()}`} onClick={() => setDay(d.key, [ranges[0]])}><AITrash size="sm" /></button>}
                      </span>
                    ))}
                    {ranges.length === 1 && <button className="a-btn ghost sm" type="button" onClick={() => setDay(d.key, [...ranges, { from: "16:00", to: "20:00" }])}>+ Segundo turno</button>}
                  </div>
                ) : (
                  <span className="a-cap">Cerrado</span>
                )}
              </div>
            );
          })}
        </div>
        {l.hours.mon.length > 0 && <button className="a-btn ghost sm" type="button" style={{ alignSelf: "flex-start" }} onClick={copyMonday}>Copiar el lunes de martes a sábado</button>}
        {DAYS.some((d) => l.hours[d.key].some((r) => r.from >= r.to)) && <p className="a-cap" role="alert" style={{ color: "var(--a-red)" }}>Hay un turno que termina antes de empezar: no se mostrará.</p>}
      </fieldset>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Feriados y cierres especiales</legend>
        {l.closures.map((c, i) => (
          <div key={i} className="row g2" style={{ flexWrap: "wrap" }}>
            <input className="a-input" type="date" aria-label={`Cierre ${i + 1}, fecha`} value={c.date} onChange={(e) => onChange({ closures: l.closures.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)) })} style={{ width: 170 }} />
            <input className="a-input" maxLength={40} placeholder="Motivo (opcional): Navidad" aria-label={`Cierre ${i + 1}, motivo`} value={c.note} onChange={(e) => onChange({ closures: l.closures.map((x, j) => (j === i ? { ...x, note: e.target.value } : x)) })} style={{ flex: "1 1 200px", width: "auto" }} />
            <button className="a-btn ghost sm" type="button" aria-label={`Quitar cierre ${i + 1}`} onClick={() => onChange({ closures: l.closures.filter((_, j) => j !== i) })}><AITrash size="sm" /></button>
          </div>
        ))}
        <button className="a-btn ghost sm" type="button" style={{ alignSelf: "flex-start" }} onClick={() => onChange({ closures: [...l.closures, { date: "", note: "" }] })}>+ Agregar día cerrado</button>
      </fieldset>

      <fieldset className="stack g3" style={{ border: 0, padding: 0, margin: 0 }}>
        <legend className="a-field-legend">Más datos</legend>
        <div className="a-field">
          <label htmlFor={`${p}-note`}>Nota visible (opcional)</label>
          <input id={`${p}-note`} className="a-input" maxLength={160} placeholder="Ej.: toca el timbre del 2.º piso" value={l.note ?? ""} onChange={(e) => onChange({ note: e.target.value || undefined })} />
        </div>
        <div className="row between g3"><span>Recojo de pedidos web en este local<br /><span className="a-cap">El cliente lo elige al pagar, en «Recojo».</span></span><Switch on={!!l.pickup} onChange={(v) => onChange({ pickup: v })} label="Recojo de pedidos web" /></div>
        <div className="row between g3"><span>Estacionamiento</span><Switch on={!!l.parking} onChange={(v) => onChange({ parking: v })} label="Estacionamiento" /></div>
        <div className="row between g3"><span>Accesible en silla de ruedas</span><Switch on={!!l.accessible} onChange={(v) => onChange({ accessible: v })} label="Accesible en silla de ruedas" /></div>
        <div className="row between g3"><div><span>Visible en la tienda</span><p className="a-cap">Apágalo para preparar un local antes de abrirlo.</p></div><Switch on={l.visible} onChange={(v) => onChange({ visible: v })} label="Local visible en la tienda" /></div>
      </fieldset>

      <div className="row between g2" style={{ flexWrap: "wrap" }}>
        {l.visible && !localProblems(l).length ? <a className="a-btn ghost sm" href={localPath(l, count)} target="_blank" rel="noreferrer">Ver como quedó (tras guardar)</a> : <span />}
        <button className="a-btn ghost sm" type="button" style={{ color: "var(--a-red)" }} onClick={onRemove}><AITrash size="sm" /> Quitar local</button>
      </div>
    </div>
  );
}
