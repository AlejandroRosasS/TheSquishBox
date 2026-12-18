"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { useDb } from "./DbContext";
import { useAdmin } from "./AdminContext";
import { Switch } from "./AdminPage";
import { refreshStore } from "@/app/admin/actions";
import { CUSTOM_ADMIN_ROUTE, modulesFor, pathError, toPath, type CustomPageModule, type CustomPageSetting } from "@/lib/customPages";
import type { Tenant } from "@/lib/types";
import { withBase } from "@/lib/basePath";

type TenantDoc = Tenant & Record<string, unknown>;

/**
 * Admin › Ajustes › Módulos › Páginas a medida: solo prender, nombre del link del menú y dirección.
 * Todo lo demás del módulo vive en su panel aparte (/admin/a-medida/<módulo>).
 * Se guarda en el documento publicado de la marca (site_docs kind 'tenant', `customPages`), el que lee la tienda.
 */
export function CustomPagesSettings() {
  const { bundle } = useAdmin();
  const modules = modulesFor(bundle.tenant.slug);
  if (!modules.length) return null;
  return (
    <section className="a-card" aria-labelledby="aj-amedida" style={{ marginTop: 16 }}>
      <h2 className="a-h2" id="aj-amedida">Páginas a medida</h2>
      <p className="a-cap">Páginas desarrolladas especialmente para {bundle.tenant.name}. Aquí solo las prendes y eliges cómo se llaman en el menú; lo demás se configura en su propio panel.</p>
      {modules.map((m) => <ModuleRow key={m.key} mod={m} />)}
    </section>
  );
}

function ModuleRow({ mod }: { mod: CustomPageModule }) {
  const db = useDb();
  const router = useRouter();
  const { bundle, toast } = useAdmin();
  const published = bundle.tenant.customPages?.[mod.key];
  const [doc, setDoc] = useState<TenantDoc | null | undefined>(undefined);
  const [form, setForm] = useState<CustomPageSetting>(() => published ?? { enabled: false, label: mod.defaultLabel, path: mod.defaultPath });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!db || db.state.phase !== "ready") return;
    const { data, error: e } = await db.client.from("site_docs").select("body").eq("tenant_id", db.state.tenantId).eq("kind", "tenant").eq("stage", "published").maybeSingle();
    if (e) { setError(e.message); setDoc(null); return; }
    const body = (data?.body as TenantDoc | undefined) ?? null;
    setDoc(body);
    const s = body?.customPages?.[mod.key];
    if (s) setForm(s);
  }, [db, mod.key]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial desde la base
    void load();
  }, [load]);

  const savedOn = !!(doc?.customPages?.[mod.key]?.enabled ?? published?.enabled);
  const id = `cp-${mod.key}`;
  const adminHref = `${CUSTOM_ADMIN_ROUTE}/${mod.key}`;

  const header = (
    <div className="row between g3">
      <div className="grow">
        <b id={`${id}-t`}>{mod.title}</b>
        <p className="a-cap">{mod.description}</p>
      </div>
      <span className={`st ${savedOn ? "pagado" : "cancelado"}`}>{savedOn ? "Prendida" : "Apagada"}</span>
    </div>
  );

  // Sin base (demo): solo el resumen.
  if (!db) {
    return (
      <div className="stack g3" style={{ paddingTop: 16 }}>
        {header}
        <p className="a-cap">Se prende cuando la tienda está conectada a la base.</p>
        <Link className="a-btn" href={adminHref} style={{ alignSelf: "flex-start" }}>Abrir su panel</Link>
      </div>
    );
  }
  if (db.state.phase !== "ready" || doc === undefined) return <p className="a-cap" style={{ paddingTop: 16 }}>Cargando…</p>;

  const otherPaths = Object.entries(doc?.customPages ?? {}).filter(([k, s]) => k !== mod.key && s.enabled).map(([, s]) => s.path);

  const save = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!doc || db.state.phase !== "ready") return setError("La marca no está cargada en la base.");
    const label = form.label.trim();
    const path = toPath(form.path);
    if (!label) return setError("Escribe el nombre del link del menú.");
    const pErr = pathError(path, otherPaths);
    if (pErr) return setError(pErr);
    setBusy(true);
    const next: CustomPageSetting = { enabled: form.enabled, label, path };
    const body: TenantDoc = { ...doc, customPages: { ...(doc.customPages ?? {}), [mod.key]: { ...(doc.customPages?.[mod.key] ?? {}), ...next } } };
    const { data: saved, error: e2 } = await db.client.from("site_docs").update({ body, updated_at: new Date().toISOString() }).eq("tenant_id", db.state.tenantId).eq("kind", "tenant").eq("stage", "published").select("tenant_id");
    setBusy(false);
    if (e2) return setError(e2.message);
    // Sin filas = la base no dejó cambiarlo (solo los gestores de la marca editan estos datos).
    if (!saved?.length) return setError("No tienes permiso para cambiar esto. Pídeselo a quien administra la tienda.");
    setForm(next);
    await refreshStore();
    await load();
    router.refresh();
    toast(next.enabled ? `«${label}» ya está en el menú de la tienda` : `«${label}» quedó apagada`);
  };

  return (
    <form className="stack g3" onSubmit={save} aria-labelledby={`${id}-t`} style={{ paddingTop: 16 }}>
      {header}
      <div className="row between g3">
        <span className="a-cap">Mostrar en la tienda</span>
        <Switch on={form.enabled} onChange={(v) => setForm((f) => ({ ...f, enabled: v }))} label={`Mostrar ${mod.title} en la tienda`} />
      </div>
      <div className="a-grid2 am-grid">
        <div className="a-field">
          <label htmlFor={`${id}-label`}>Nombre del link en el menú</label>
          <input id={`${id}-label`} className="a-input" maxLength={40} value={form.label} onChange={(e) => setForm((f) => ({ ...f, label: e.target.value }))} />
        </div>
        <div className="a-field">
          <label htmlFor={`${id}-path`}>Dirección</label>
          <input id={`${id}-path`} className="a-input" maxLength={60} autoComplete="off" spellCheck={false} value={form.path} onChange={(e) => setForm((f) => ({ ...f, path: e.target.value }))} onBlur={(e) => setForm((f) => ({ ...f, path: toPath(e.target.value) }))} aria-describedby={`${id}-path-h`} />
          <p className="a-cap" id={`${id}-path-h`}>Queda como {bundle.tenant.domain && !bundle.tenant.domain.startsWith("[") ? bundle.tenant.domain : "tutienda.com"}/{toPath(form.path) || "…"}</p>
        </div>
      </div>
      {error && <p className="a-cap" role="alert" style={{ color: "var(--a-red)" }}>{error}</p>}
      <div className="row g2" style={{ flexWrap: "wrap" }}>
        <button className="a-btn primary" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
        <Link className="a-btn" href={adminHref}>Abrir su panel</Link>
        {savedOn && published && <a className="a-btn" href={withBase(`/${published.path}`)} target="_blank" rel="noreferrer">Ver en la tienda</a>}
      </div>
    </form>
  );
}
