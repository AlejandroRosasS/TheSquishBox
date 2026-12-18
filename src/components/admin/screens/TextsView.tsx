"use client";

import { useEffect, useMemo, useState } from "react";
import type { Storefront } from "@/lib/types";
import { useStoredDoc } from "@/lib/admin/useStoredDoc";
import { STATUS_LABEL, useDoc } from "@/lib/admin/useDoc";
import { TEXT_SECTIONS, itemLabelFor, labelFor } from "@/lib/admin/textSchema";
import { TOKEN_KEYS, type Tokens } from "@/lib/publishedTheme";
import { useAdmin } from "../AdminContext";
import { AdminPage, DemoNote } from "../AdminPage";
import { FieldEditor, type FieldCtx, type Json } from "../TextFields";
import { StorePreview } from "../StorePreview";
import { EmailPreview } from "../EmailPreview";
import { previewPage } from "../PreviewPage";
import type { PreviewFocus } from "../previewFocus";
import { AIUndo } from "../AdminIcons";
import { COMPLAINTS_ROUTE, CONTACT_ROUTE, LEGAL_ROUTES } from "@/lib/legal";
import { customOrderHref, isContactForm } from "@/lib/customOrder";
import { brandOf, type AppearanceDoc } from "@/lib/brand";
import { AiTextsHelper, textFieldsOf } from "../ai/AiTextsHelper";
import { HeaderColorsFields, headerContrast, pickHeader, withHeader, type HeaderColors } from "../HeaderColorsFields";

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

const getIn = (obj: unknown, path: string[]): unknown =>
  path.reduce<unknown>((v, k) => (v && typeof v === "object" ? (v as Record<string, unknown>)[k] : undefined), obj);

/** Copia de `obj` con `value` en la ruta (arreglos por índice). */
function setIn<T>(obj: T, path: string[], value: unknown): T {
  if (!path.length) return value as T;
  const [k, ...rest] = path;
  if (Array.isArray(obj)) {
    const a = [...obj];
    a[Number(k)] = setIn(a[Number(k)], rest, value);
    return a as T;
  }
  const o = (obj && typeof obj === "object" ? obj : {}) as Record<string, unknown>;
  return { ...o, [k]: setIn(o[k], rest, value) } as T;
}

/** Secciones con datos de la empresa o legales: el asesor no las reescribe. */
const NO_AI = new Set(["legalPages", "complaints", "policies", "contactForm"]);

/** Para un elemento de lista (un círculo, un acceso…), el texto que mejor lo ubica en la tienda. */
function representative(v: unknown): { key: string; value: string } | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = v as Record<string, unknown>;
  for (const k of ["title", "label", "name", "text", "eyebrow", "image"]) if (typeof o[k] === "string" && o[k]) return { key: k, value: o[k] as string };
  return null;
}

/** «Círculo 3 › Texto» a partir de "highlights.2.label". */
function pathLabel(parts: string[]): string {
  if (parts.length === 1) return labelFor(parts[0]);
  const out: string[] = [];
  parts.forEach((p, i) => {
    if (i === 0) return;
    if (/^\d+$/.test(p)) out.push(`${itemLabelFor(parts[i - 1])} ${Number(p) + 1}`);
    else if (!/^\d+$/.test(parts[i + 1] ?? "")) out.push(labelFor(p));
  });
  return out.join(" › ");
}

/** Recolecta las fotos que ya usa la marca (tienda + catálogo + Instagram) para elegir. */
function collectImages(...sources: unknown[]): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (typeof v === "string" && /^img\/.+\.(jpe?g|png|webp)$/i.test(v)) out.add(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  sources.forEach(walk);
  return [...out].filter((x) => !/logo\./.test(x));
}

/** `section` abre esa sección de entrada (ej. «news» desde Novedades del menú). */
export function TextsView({ section }: { section?: string } = {}) {
  const { bundle, demo, toast } = useAdmin();
  const { tenant, catalog } = bundle;
  const doc = useDoc<Storefront>("texts", bundle.storefront);
  const [appearance, saveAppearance] = useStoredDoc<AppearanceDoc>("appearance");
  const form = isContactForm(tenant) ? "contact" : "party";
  const sections = TEXT_SECTIONS.filter((s) => (!s.needsCustomOrder || tenant.customOrder.enabled) && (!s.form || s.form === form));
  const [secId, setSecIdRaw] = useState(sections.find((s) => s.id === section)?.id ?? sections[1]?.id ?? sections[0].id);
  /** Campo con foco en el editor (ej. "tiles.1.title"): la vista previa lo resalta. */
  const [fieldPath, setFieldPath] = useState<string | null>(null);
  const setSecId = (id: string) => { setSecIdRaw(id); setFieldPath(null); };
  // Links desde otras pantallas: /admin/textos?seccion=<id> abre esa sección.
  useEffect(() => {
    const sync = () => {
      const want = new URLSearchParams(window.location.search).get("seccion");
      if (want && TEXT_SECTIONS.some((s) => s.id === want)) setSecIdRaw(want);
    };
    sync();
  }, []);
  const [mode, setMode] = useState<"m" | "d">("m");
  const sec = sections.find((s) => s.id === secId) ?? sections[0];
  const sf = doc.value;

  // Colores de la franja del logo: viven en el documento de Apariencia (misma fuente), aquí solo se editan.
  const apBase: AppearanceDoc = useMemo(() => {
    const p = tenant.palettes[tenant.defaultPalette];
    return { key: tenant.defaultPalette, tokens: Object.fromEntries(TOKEN_KEYS.map((k) => [k, p[k]])) as Tokens, brand: brandOf(tenant) };
  }, [tenant]);
  const apPublished: AppearanceDoc = appearance.published ? { ...appearance.published, brand: appearance.published.brand ?? apBase.brand } : apBase;
  const hdrPublished = pickHeader(apPublished.brand);
  const hdrSaved = appearance.draft ? pickHeader(appearance.draft.brand ?? apPublished.brand) : hdrPublished;
  const [hdrLocal, setHdrLocal] = useState<HeaderColors | null>(null);
  const hdr = hdrLocal ?? hdrSaved;
  const hdrDirty = hdrLocal !== null && !same(pickHeader(hdrLocal), hdrSaved);
  const hdrPending = !same(hdrSaved, hdrPublished);
  const palette = tenant.palettes[tenant.defaultPalette];
  const pageBg = (appearance.draft ?? appearance.published)?.tokens?.bg ?? palette.bg;
  const pageText = (appearance.draft ?? appearance.published)?.tokens?.text ?? palette.text;
  const hdrCheck = headerContrast(hdr, pageText);
  const hdrBlocked = hdrCheck.textBad || hdrCheck.iconsBad;
  const patchHeader = (d: AppearanceDoc): AppearanceDoc => ({ ...d, brand: withHeader(d.brand ?? apBase.brand!, hdr) });
  /** Guarda los colores de la franja como borrador de Apariencia o los publica (sin tocar el resto de Apariencia). */
  const saveHeader = async (publish: boolean) => {
    if (!hdrDirty && !(publish && hdrPending)) return true;
    try {
      if (publish) {
        const pub = patchHeader(apPublished);
        const draft = appearance.draft ? patchHeader(appearance.draft) : null;
        await saveAppearance({ ...appearance, published: pub, draft: draft && !same(draft, pub) ? draft : null });
      } else {
        await saveAppearance({ ...appearance, draft: patchHeader(appearance.draft ?? apPublished) });
      }
      setHdrLocal(null);
      return true;
    } catch (e) {
      toast(`No se pudo guardar: ${e instanceof Error ? e.message : "error de conexión"}`);
      return false;
    }
  };
  const status = doc.status === "dirty" || hdrDirty ? "dirty" : doc.status === "saved" || hdrPending ? "saved" : "live";
  const [stLabel, stCls] = STATUS_LABEL[status];

  const ctx: FieldCtx = useMemo(
    () => ({
      slug: tenant.slug,
      images: collectImages(bundle.storefront, catalog, demo.igPosts),
      products: catalog.products.map((p) => ({ id: p.id, name: p.name })),
      routesId: "tx-routes",
    }),
    [tenant.slug, bundle.storefront, catalog, demo.igPosts],
  );
  const routes = useMemo(
    () => [
      "/",
      "/tienda",
      ...catalog.lines.map((l) => `/tienda/${l.id}`),
      ...catalog.products.map((p) => `/p/${p.id}`),
      ...(tenant.customOrder.enabled ? [customOrderHref(tenant)] : []),
      "/carrito",
      ...Object.values(LEGAL_ROUTES),
      CONTACT_ROUTE,
      COMPLAINTS_ROUTE,
      "#modelos",
      "#tips",
    ],
    [catalog, tenant],
  );

  const changedFromPublished = (keys: (keyof Storefront)[]) => keys.some((k) => !same(sf[k], doc.published[k]));
  const changedFromOriginal = (keys: (keyof Storefront)[]) => keys.some((k) => !same(sf[k], bundle.storefront[k]));
  const setKey = (k: keyof Storefront, v: Json) => doc.edit((prev) => ({ ...prev, [k]: v }));
  const restoreSection = () => doc.edit((prev) => ({ ...prev, ...Object.fromEntries(sec.keys.map((k) => [k, bundle.storefront[k]])) }));

  const ap = appearance.draft ?? appearance.published;
  const tokens = ap?.tokens && TOKEN_KEYS.every((k) => ap.tokens[k]) ? ap.tokens : undefined;
  const hdrKey = JSON.stringify(hdr);
  const previewBundle = useMemo(
    () => ({ ...bundle, storefront: sf, tenant: { ...bundle.tenant, headerBg: undefined, headerText: undefined, headerIcons: undefined, ...(JSON.parse(hdrKey) as HeaderColors) } }),
    [bundle, sf, hdrKey],
  );
  const page = previewPage(sec.id, fieldPath, previewBundle);
  const focus: PreviewFocus = (() => {
    const parts = fieldPath?.split(".") ?? [];
    const raw = parts.length ? getIn(sf, parts) : undefined;
    const rep = typeof raw === "string" ? { key: parts[parts.length - 1], value: raw } : representative(raw);
    return {
      id: `${sec.id}|${fieldPath ?? ""}`,
      scope: page.scope,
      key: rep?.key,
      value: rep?.value,
      label: parts.length ? `Editando: ${pathLabel(parts)}` : sec.title,
    };
  })();

  return (
    <AdminPage title="Textos" back={{ href: "/admin/ajustes", label: "Ajustes" }} topRight={<span className={`st ${stCls}`}>{stLabel}</span>}>
      <div className="a-head">
        <div className="stack g1">
          <div className="row g3">
            <h1 className="a-h1">Textos de la tienda</h1>
            <span className={`st ${stCls} only-d`}>{stLabel}</span>
          </div>
          <p className="a-sub">Cambia cualquier texto, botón, enlace o foto de la tienda. Los nombres, precios y descripciones de productos se editan en Productos.</p>
        </div>
        <button className="a-btn" type="button" disabled={!changedFromOriginal(sec.keys)} onClick={restoreSection}>
          <AIUndo size="sm" /> Restaurar «{sec.title}»
        </button>
      </div>

      <datalist id="tx-routes">
        {routes.map((r) => <option key={r} value={r} />)}
      </datalist>

      <div className="tx-layout">
        <nav className="tx-nav" aria-label="Secciones de la tienda">
          {sections.map((s) => (
            <button key={s.id} type="button" className={s.id === sec.id ? "on" : ""} aria-current={s.id === sec.id ? "true" : undefined} onClick={() => setSecId(s.id)}>
              <span>{s.title}</span>
              {(changedFromPublished(s.keys) || (s.id === "top" && (hdrDirty || hdrPending))) && <span className="dot" aria-label="con cambios sin publicar" role="img" />}
            </button>
          ))}
        </nav>

        <section
          className="a-card"
          aria-labelledby="tx-sec"
          onFocusCapture={(e) => {
            const el = (e.target as HTMLElement).closest<HTMLElement>("[data-path]");
            if (el?.dataset.path) setFieldPath(el.dataset.path);
          }}
        >
          <div className="stack g1">
            <h2 className="a-h2" id="tx-sec">{sec.title}</h2>
            <p className="a-cap">Se ve en: {sec.where}</p>
            {sec.note && <p className="tx-hint">{sec.note}</p>}
          </div>
          {!NO_AI.has(sec.id) && (
            <AiTextsHelper
              section={{ id: sec.id, title: sec.title, where: sec.where }}
              fields={textFieldsOf(sf as unknown as Record<string, unknown>, sec.keys as string[], pathLabel)}
              onUse={(path, value) => doc.edit((prev) => setIn(prev, path.split("."), value))}
            />
          )}
          {sec.id === "top" && (
            <div className="stack g2" data-path="header-colors">
              <HeaderColorsFields value={hdr} onChange={setHdrLocal} pageBg={pageBg} pageText={pageText} textBad={hdrCheck.textBad} iconsBad={hdrCheck.iconsBad} idPrefix="tx" />
              <p className="a-cap">Es lo mismo que Apariencia › Nombre y logo: si lo cambias aquí, también cambia allá.</p>
            </div>
          )}
          {sec.keys.map((k) => (
            <FieldEditor key={k} k={k} value={sf[k] as unknown as Json} ctx={ctx} depth={sec.keys.length > 1 ? 1 : 0} onChange={(v) => setKey(k, v)} />
          ))}
        </section>

        <section className="a-card tx-prev" aria-labelledby="tx-prev">
          <div className="a-card-h">
            <h2 className="a-h2" id="tx-prev">Vista previa</h2>
            <div className="a-seg" role="group" aria-label="Tamaño de la vista previa">
              <button className={mode === "m" ? "on" : ""} type="button" aria-pressed={mode === "m"} onClick={() => setMode("m")}>Móvil</button>
              <button className={mode === "d" ? "on" : ""} type="button" aria-pressed={mode === "d"} onClick={() => setMode("d")}>Desktop</button>
            </div>
          </div>
          {sec.id === "emails" ? (
            <>
              <p className="a-cap">Así llega a la bandeja de tus clientes. Elige un ejemplo:</p>
              <EmailPreview tenant={previewBundle.tenant} sf={sf} tokens={tokens} mode={mode} />
            </>
          ) : (<>
          <p className="a-cap" aria-live="polite">
            Mostrando: <b>{page.where}</b>. {fieldPath ? "El recuadro azul marca lo que estás editando." : "Toca un campo y te mostramos dónde aparece."}
          </p>
          <div className="prev-frame" style={{ padding: 12 }}>
            <StorePreview bundle={previewBundle} tokens={tokens} mode={mode} maxHeight={620} chrome={page.chrome} cart={page.cart} focus={focus} label={`Vista previa: ${page.where}`}>
              {page.node ?? undefined}
            </StorePreview>
          </div>
          </>)}
        </section>
      </div>

      <DemoNote untilDb>
        Demo (Fase 2): lo que publiques aquí se guarda en este navegador y ya se ve en las vistas previas del panel. En la tienda en vivo los textos se activan cuando conectemos la base de datos (Fase 3).
      </DemoNote>

      <div className="a-sticky">
        <span className="a-cap">{hdrBlocked ? "Arregla los colores de la franja para poder publicar." : status === "live" ? "La tienda muestra estos textos." : "Los clientes verán los cambios solo al publicar."}</span>
        <div className="row g2">
          <button className="a-btn" type="button" disabled={!doc.dirty && !hdrDirty} onClick={async () => { if ((!doc.dirty || (await doc.saveDraft())) && (await saveHeader(false))) toast("Borrador guardado"); }}>Guardar borrador</button>
          <button className="a-btn primary" type="button" disabled={status === "live" || hdrBlocked} onClick={async () => { if ((doc.status === "live" || (await doc.publish())) && (await saveHeader(true))) toast("Textos publicados"); }}>Publicar</button>
        </div>
      </div>
    </AdminPage>
  );
}
