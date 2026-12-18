"use client";

import { useId, useMemo, useRef, useState } from "react";
import { SeoTabs } from "../SeoTabs";
import { gateOf, useSeoAccess } from "../useSeoAccess";
import { AdminPage, Switch } from "../AdminPage";
import { useAdmin, useAdminCatalog } from "../AdminContext";
import { useDb } from "../DbContext";
import { useRole } from "../useRole";
import { useSeoReport } from "../useSeoReport";
import { KeywordTable, PeriodPicker, SyncStatus } from "@/components/seo/SeoReport";
import { isManager } from "@/lib/team/roles";
import { linePath, productPath } from "@/lib/seo";
import { normPhrase, PRIORITY_LABEL, type KeywordRow } from "@/lib/seo/report";
import { aiKeywordsAction } from "@/app/admin/ai-actions";
import type { KeywordIdea } from "@/lib/ai/config";
import { AiBuyDialog } from "../AiBuyDialog";
import { useAiCall } from "../ai/useAiCall";

const PRIO_PILL: Record<1 | 2 | 3, string> = { 1: "prio-alta", 2: "prio-media", 3: "prio-baja" };

type Form = { id: string | null; phrase: string; groupId: string; priority: 1 | 2 | 3; match: "exact" | "contains"; target: string };
const EMPTY: Form = { id: null, phrase: "", groupId: "", priority: 2, match: "contains", target: "" };

/** Admin › SEO › Palabras clave: las búsquedas por las que la marca quiere aparecer, en grupos, y cómo les va. */
export function SeoKeywordsView() {
  const [days, setDays] = useState(28);
  const { report, state, reload } = useSeoReport(days);
  const access = useSeoAccess();
  const gate = gateOf(access);
  const activeCount = (report?.keywords ?? []).filter((k) => k.active).length;
  const kwLimit = access?.can.keywords ?? null;
  const db = useDb();
  const ready = db?.state.phase === "ready" ? db.state : null;
  const canEdit = isManager(useRole());
  const { bundle } = useAdmin();
  const { catalog } = useAdminCatalog();
  const [form, setForm] = useState<Form>(EMPTY);
  const [groupName, setGroupName] = useState("");
  const [groupBrand, setGroupBrand] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { busy: aiBusy, err: aiErr, ref: aiRef, call: aiCall } = useAiCall();
  const [ideas, setIdeas] = useState<KeywordIdea[] | null>(null);
  const [added, setAdded] = useState<Set<string>>(new Set());
  /** Grupos creados al agregar ideas (antes de que recargue el informe). */
  const newGroups = useRef(new Map<string, string>());
  const ids = { phrase: useId(), group: useId(), prio: useId(), match: useId(), target: useId(), gname: useId() };

  const groups = report?.groups ?? [];
  const taken = useMemo(() => new Set((report?.keywords ?? []).map((k) => normPhrase(k.phrase))), [report]);

  // Páginas de la tienda para «URL objetivo».
  const pages = useMemo(() => {
    const live = catalog.products.filter((p) => p.status !== "draft");
    const lines = catalog.lines.filter((l) => live.some((p) => p.line === l.id));
    return [
      { path: "/", label: "Portada" },
      { path: "/tienda", label: "Tienda (todos los productos)" },
      ...lines.map((l) => ({ path: linePath(l), label: `Línea: ${l.name}` })),
      ...live.map((p) => ({ path: productPath(p), label: `Producto: ${p.name}` })),
    ];
  }, [catalog]);

  // Sugerencias: nombre de la marca, líneas, productos y búsquedas reales que aún no son objetivo. Se agregan solo si el equipo las elige.
  const suggestions = useMemo(() => {
    const out: { phrase: string; why: string; target?: string }[] = [];
    const add = (phrase: string, why: string, target?: string) => {
      const n = normPhrase(phrase);
      if (n.length < 3 || taken.has(n) || out.some((o) => normPhrase(o.phrase) === n)) return;
      out.push({ phrase: n, why, target });
    };
    add(bundle.tenant.name, "Tu marca");
    for (const l of catalog.lines.filter((l) => catalog.products.some((p) => p.status !== "draft" && p.line === l.id))) add(l.name, "Línea de productos", linePath(l));
    for (const p of catalog.products.filter((p) => p.status !== "draft").slice(0, 12)) add(p.name, "Producto", productPath(p));
    for (const q of (report?.queries ?? []).filter((q) => !q.targeted).slice(0, 15)) add(q.query, `Búsqueda real · ${q.impressions} veces`);
    return out.slice(0, 30);
  }, [bundle.tenant.name, catalog, report, taken]);

  async function run(label: string, fn: () => PromiseLike<{ error: { message: string; code?: string } | null }>) {
    setBusy(true);
    setMsg(null);
    const { error } = await fn();
    setBusy(false);
    if (error) {
      setMsg({ ok: false, text: error.code === "23505" ? "Esa palabra clave ya está en tu lista." : error.code === "P0001" ? error.message : `No se pudo ${label}: ${error.message}` });
      return false;
    }
    reload();
    return true;
  }

  async function saveKeyword(f: Form, source: "manual" | "suggested" = "manual") {
    if (!ready || !db) return;
    const phrase = f.phrase.trim();
    if (!phrase) return setMsg({ ok: false, text: "Escribe la palabra o frase." });
    const row = { tenant_id: ready.tenantId, phrase, group_id: f.groupId || null, priority: f.priority, match: f.match, target_url: f.target || null };
    const ok = f.id
      ? await run("guardar", () => db.client.from("seo_keywords").update(row).eq("id", f.id!))
      : await run("agregar", () => db.client.from("seo_keywords").insert({ ...row, source }));
    if (ok) {
      setMsg({ ok: true, text: f.id ? "Palabra clave guardada." : `«${phrase}» agregada.` });
      if (source === "manual") setForm({ ...EMPTY, groupId: f.groupId });
    }
  }

  async function addGroup() {
    if (!ready || !db) return;
    const name = groupName.trim();
    if (!name) return;
    const ok = await run("crear el grupo", () => db.client.from("seo_keyword_groups").insert({ tenant_id: ready.tenantId, name, is_brand: groupBrand, sort: groups.length }));
    if (ok) {
      setGroupName("");
      setGroupBrand(false);
      setMsg({ ok: true, text: `Grupo «${name}» creado.` });
    }
  }

  async function askAi() {
    const r = await aiCall(() => aiKeywordsAction());
    if (r?.ok && r.data) {
      setIdeas(r.data);
      setAdded(new Set());
      setMsg({ ok: true, text: r.message });
    }
  }

  /** Agrega una idea del asesor con su grupo (lo crea si no existe), prioridad y página. */
  async function addIdea(k: KeywordIdea): Promise<boolean> {
    if (!ready || !db) return false;
    let groupId: string | null = null;
    const gname = k.group.trim();
    if (gname) {
      const key = gname.toLowerCase();
      const found = groups.find((g) => g.name.trim().toLowerCase() === key);
      if (found) groupId = found.id;
      else if (newGroups.current.has(key)) groupId = newGroups.current.get(key)!;
      else {
        const { data, error } = await db.client.from("seo_keyword_groups").insert({ tenant_id: ready.tenantId, name: gname, is_brand: k.brand, sort: groups.length + newGroups.current.size }).select("id").single();
        if (!error && data) {
          groupId = String(data.id);
          newGroups.current.set(key, groupId);
        }
      }
    }
    const { error } = await db.client.from("seo_keywords").insert({ tenant_id: ready.tenantId, phrase: k.phrase, group_id: groupId, priority: k.priority, match: "contains", target_url: k.target, source: "suggested" });
    if (error && error.code !== "23505") {
      setMsg({ ok: false, text: error.code === "P0001" ? error.message : `No se pudo agregar «${k.phrase}»: ${error.message}` });
      return false;
    }
    setAdded((s) => new Set(s).add(k.phrase));
    return true;
  }

  async function addIdeas(list: KeywordIdea[]) {
    setBusy(true);
    let n = 0;
    // De a una: así los grupos nuevos se crean una sola vez y el tope del plan corta donde corresponde.
    for (const k of list) {
      if (!(await addIdea(k))) break;
      n++;
    }
    setBusy(false);
    if (n) {
      setMsg({ ok: true, text: n === 1 ? `«${list[0].phrase}» agregada.` : `${n} palabras clave agregadas.` });
      reload();
    }
  }

  const edit = (k: KeywordRow) => {
    setForm({ id: k.id, phrase: k.phrase, groupId: k.group_id ?? "", priority: k.priority, match: k.match, target: k.target_url ?? "" });
    document.getElementById(ids.phrase)?.focus();
  };

  return (
    <AdminPage title="Palabras clave" back={{ href: "/admin/seo", label: "SEO" }}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Palabras clave</h1>
          <p className="a-sub">Las búsquedas por las que quieres que Google muestre tu tienda. Agrúpalas para ver qué estrategia funciona. No son la etiqueta «keywords» del HTML: Google no la usa.</p>
        </div>
      </div>
      <SeoTabs current="/admin/seo/palabras" />

      {state === "nodb" && <p className="a-banner warn">Disponible cuando la tienda está conectada a la base de datos.</p>}
      {state === "loading" && <p className="a-cap" role="status">Cargando…</p>}
      {state === "missing" && <p className="a-banner warn">Esta sección todavía no está activa para tu tienda.</p>}
      {msg && <p className={msg.ok ? "a-cap" : "a-banner err"} role="status">{msg.text}</p>}

      {report && (
        <div className="stack g5">
          {canEdit && (
            <div className="a-cols">
              <section className="a-card stack g3" aria-labelledby="kw-add">
                <h2 className="a-h2" id="kw-add">{form.id ? "Editar palabra clave" : "Agregar palabra clave"}</h2>
                <div className="a-field">
                  <label htmlFor={ids.phrase}>Palabra o frase</label>
                  <input id={ids.phrase} className="a-input" value={form.phrase} maxLength={120} placeholder="Ej.: regalos de cumpleaños" onChange={(e) => setForm({ ...form, phrase: e.target.value })} />
                </div>
                <div className="a-grid2">
                  <div className="a-field">
                    <label htmlFor={ids.group}>Grupo</label>
                    <select id={ids.group} className="a-select" value={form.groupId} onChange={(e) => setForm({ ...form, groupId: e.target.value })}>
                      <option value="">Sin grupo</option>
                      {groups.map((g) => <option key={g.id} value={g.id}>{g.name}{g.is_brand ? " (marca)" : ""}</option>)}
                    </select>
                  </div>
                  <div className="a-field">
                    <label htmlFor={ids.prio}>Prioridad</label>
                    <select id={ids.prio} className="a-select" value={form.priority} onChange={(e) => setForm({ ...form, priority: Number(e.target.value) as 1 | 2 | 3 })}>
                      {([1, 2, 3] as const).map((p) => <option key={p} value={p}>{PRIORITY_LABEL[p]}</option>)}
                    </select>
                  </div>
                  <div className="a-field">
                    <label htmlFor={ids.match}>Cómo contar</label>
                    <select id={ids.match} className="a-select" value={form.match} onChange={(e) => setForm({ ...form, match: e.target.value as Form["match"] })}>
                      <option value="contains">Contiene (también «comprar squishies lima»)</option>
                      <option value="exact">Exacta (solo esa búsqueda)</option>
                    </select>
                  </div>
                  <div className="a-field">
                    <label htmlFor={ids.target}>Página que debería salir</label>
                    <select id={ids.target} className="a-select" value={form.target} onChange={(e) => setForm({ ...form, target: e.target.value })}>
                      <option value="">Cualquiera</option>
                      {pages.map((p) => <option key={p.path} value={p.path}>{p.label}</option>)}
                    </select>
                  </div>
                </div>
                <div className="row g2 wrap-row">
                  <button type="button" className="a-btn primary" disabled={busy} onClick={() => saveKeyword(form)}>{form.id ? "Guardar" : "Agregar"}</button>
                  {form.id && <button type="button" className="a-btn ghost" onClick={() => setForm(EMPTY)}>Cancelar</button>}
                </div>
              </section>

              <section className="a-card stack g3" aria-labelledby="kw-groups">
                <h2 className="a-h2" id="kw-groups">Grupos</h2>
                {groups.length ? (
                  <ul className="stack g2" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                    {groups.map((g) => (
                      <li key={g.id} className="row between g2">
                        <span>{g.name}{g.is_brand && <span className="st nuevo" style={{ marginLeft: 8 }}>Marca</span>}</span>
                        <button type="button" className="a-btn sm ghost" disabled={busy} onClick={() => run("quitar el grupo", () => db!.client.from("seo_keyword_groups").delete().eq("id", g.id))}>Quitar</button>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="a-cap">Ej.: «Marca», «Productos», «Regalos». Quitar un grupo no borra sus palabras.</p>
                )}
                <div className="a-field">
                  <label htmlFor={ids.gname}>Nuevo grupo</label>
                  <input id={ids.gname} className="a-input" value={groupName} maxLength={60} onChange={(e) => setGroupName(e.target.value)} />
                </div>
                <div className="row between g2">
                  <span className="a-cap">Búsquedas de mi marca (para separar a quien ya te conoce)</span>
                  <Switch on={groupBrand} onChange={setGroupBrand} label="Grupo de búsquedas de mi marca" />
                </div>
                <button type="button" className="a-btn" disabled={busy || !groupName.trim()} onClick={addGroup}>Crear grupo</button>
              </section>
            </div>
          )}

          {canEdit && (
            <section className="a-card stack g3 ai-card" aria-labelledby="kw-ai">
              <div className="row between g2 wrap-row">
                <div className="row g2 wrap-row"><span className="st ai-pill">✦ Asesor IA</span><h2 className="a-h2" id="kw-ai">Que el Asesor IA te recomiende</h2></div>
                <button type="button" className="a-btn sm ai-btn" disabled={aiBusy || busy} onClick={askAi}>{aiBusy ? "Mirando tus búsquedas…" : ideas ? "Pedir otras" : "✦ Recomiéndame palabras clave"}</button>
              </div>
              {!ideas && <p className="a-cap">Mira tus búsquedas reales en Google, tus productos, tus zonas y la etapa de tu tienda, y te propone las búsquedas que más te conviene ganar, con su grupo, prioridad y la página que debería salir. Las agregas con un clic.</p>}
              {aiErr && <p className="a-err" role="status">{aiErr}</p>}
              {ideas && ideas.length > 0 && (
                <>
                  <ul className="ai-kw-list">
                    {ideas.map((k) => (
                      <li key={k.phrase}>
                        <span className="stack g1" style={{ minWidth: 0 }}>
                          <span className="row g2 wrap-row"><b>{k.phrase}</b><span className={`st ${PRIO_PILL[k.priority]}`}>{PRIORITY_LABEL[k.priority]}</span>{k.group && <span className="st">{k.group}</span>}</span>
                          <span className="a-cap">{k.why}{k.target ? ` · Página: ${pages.find((p) => p.path === k.target)?.label ?? k.target}` : ""}</span>
                        </span>
                        <button type="button" className="a-btn sm" disabled={busy || added.has(k.phrase)} onClick={() => addIdeas([k])}>{added.has(k.phrase) ? "Agregada ✓" : "+ Agregar"}</button>
                      </li>
                    ))}
                  </ul>
                  {ideas.some((k) => !added.has(k.phrase)) && (
                    <button type="button" className="a-btn primary" style={{ alignSelf: "flex-start" }} disabled={busy} onClick={() => addIdeas(ideas.filter((k) => !added.has(k.phrase)))}>Agregar todas ({ideas.filter((k) => !added.has(k.phrase)).length})</button>
                  )}
                </>
              )}
              <AiBuyDialog ref={aiRef} what="Tu Asesor IA mira tus búsquedas reales en Google, tus productos y la etapa de tu tienda, y te recomienda las palabras clave que más te conviene ganar, listas para agregar con un clic." />
            </section>
          )}

          {canEdit && suggestions.length > 0 && (
            <section className="a-card stack g2" aria-labelledby="kw-sug">
              <h2 className="a-h2" id="kw-sug">Sugerencias</h2>
              <p className="a-cap">Salen de tu marca, tus productos y búsquedas reales en Google. Toca una para agregarla{form.groupId ? ` al grupo «${groups.find((g) => g.id === form.groupId)?.name ?? ""}»` : ""}; elige antes el grupo arriba.</p>
              <div className="row g2 wrap-row">
                {suggestions.map((s) => (
                  <button key={s.phrase} type="button" className="a-btn sm" disabled={busy} title={s.why} onClick={() => saveKeyword({ ...EMPTY, phrase: s.phrase, groupId: form.groupId, target: s.target ?? "" }, "suggested")}>
                    + {s.phrase} <span className="a-cap">· {s.why}</span>
                  </button>
                ))}
              </div>
            </section>
          )}

          <section className="a-card flush stack g3" aria-labelledby="kw-table">
            <div className="a-card-h" style={{ flexWrap: "wrap", gap: 8 }}>
              <h2 className="a-h2" id="kw-table">Cómo les va</h2>
              <PeriodPicker period={days} onPeriod={setDays} allowed={gate?.can.periods} />
            </div>
            <div style={{ padding: "0 20px" }}><SyncStatus r={report} /></div>
            <p className="a-cap" style={{ padding: "0 20px" }}>{activeCount} palabras clave activas{kwLimit != null ? ` de ${kwLimit} que permite tu plan` : ""}.</p>
            <KeywordTable
              r={report}
              gate={gate}
              actions={canEdit ? (k) => (
                <>
                  <button type="button" className="a-btn sm ghost" onClick={() => edit(k)}>Editar</button>
                  <button type="button" className="a-btn sm ghost" disabled={busy} onClick={() => run("cambiar", () => db!.client.from("seo_keywords").update({ active: !k.active }).eq("id", k.id))}>{k.active ? "Pausar" : "Activar"}</button>
                  <button type="button" className="a-btn sm ghost" disabled={busy} onClick={() => run("quitar", () => db!.client.from("seo_keywords").delete().eq("id", k.id))}>Quitar</button>
                </>
              ) : undefined}
            />
          </section>
        </div>
      )}
    </AdminPage>
  );
}
