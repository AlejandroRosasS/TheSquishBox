"use client";

import { useEffect, useState } from "react";
import { AdminPage } from "../AdminPage";
import { useAdmin } from "../AdminContext";
import { useDb } from "../DbContext";
import { useRole } from "../useRole";
import { isManager } from "@/lib/team/roles";
import { SeoTabs } from "../SeoTabs";
import { UpsellButton, useSeoAccess } from "../useSeoAccess";
import { PlanNote } from "./SeoImproveView";
import { Locked } from "@/components/seo/SeoReport";
import { ChangesList, ChangesSample } from "@/components/seo/SeoDeluxe";
import { changesFrom, type ChangesReport } from "@/lib/seo/deluxe";

/** Admin › SEO › Cambios (Deluxe): qué se cambió, cuándo, si Google ya lo vio y qué pasó después. */
export function SeoChangesView() {
  const { bundle } = useAdmin();
  const db = useDb();
  const ready = db?.state.phase === "ready" ? db.state : null;
  const client = ready ? db!.client : null;
  const tenantId = ready?.tenantId ?? null;
  const canEdit = isManager(useRole());
  const access = useSeoAccess();
  const allowed = access ? access.can.history : null;
  const [r, setR] = useState<ChangesReport | null>(null);
  const [count, setCount] = useState<number | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");
  const [tick, setTick] = useState(0);
  const [note, setNote] = useState("");
  const [notePath, setNotePath] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const slug = bundle.tenant.slug;
  const origin = bundle.tenant.domain && !bundle.tenant.domain.startsWith("[") ? `https://${bundle.tenant.domain}` : null;

  useEffect(() => {
    if (!client || allowed == null) return;
    let live = true;
    if (allowed) {
      client.rpc("seo_changes_report", { tenant_slug: slug, n_days: 486 }).then(({ data, error }) => {
        if (!live) return;
        if (error) console.warn("[seo] seo_changes_report:", error.message);
        setR(error ? null : changesFrom(data));
        setState(error ? "missing" : "ok");
      });
    } else if (tenantId) {
      // Sin Deluxe: solo se cuenta lo guardado, para mostrar que ya está ahí.
      client.from("seo_changes").select("id", { count: "exact", head: true }).eq("tenant_id", tenantId).then(({ count: n, error }) => {
        if (!live) return;
        setCount(error ? null : n ?? 0);
        setState(error ? "missing" : "ok");
      });
    }
    return () => {
      live = false;
    };
  }, [client, slug, tenantId, allowed, tick]);

  const addNote = async () => {
    if (!client || !tenantId || !note.trim()) return;
    const path = notePath.trim() ? "/" + notePath.trim().replace(/^https?:\/\/[^/]+/, "").replace(/^\/+/, "").replace(/\/+$/, "") : null;
    setBusy(true);
    setMsg(null);
    const { error } = await client.from("seo_changes").insert({ tenant_id: tenantId, kind: "note", field: "nota", label: note.trim().slice(0, 120), after: note.trim().slice(0, 600), path: path === "/" ? "/" : path });
    setBusy(false);
    if (error) return setMsg({ ok: false, text: error.message });
    setNote("");
    setNotePath("");
    setMsg({ ok: true, text: "Nota guardada." });
    setTick((t) => t + 1);
  };

  const removeNote = async (id: number) => {
    if (!client) return;
    const { error } = await client.from("seo_changes").delete().eq("id", id);
    if (error) return setMsg({ ok: false, text: error.message });
    setTick((t) => t + 1);
  };

  return (
    <AdminPage title="Cambios y Google" back={{ href: "/admin/seo", label: "SEO" }}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Tus cambios y qué hizo Google</h1>
          <p className="a-sub">Cada cambio en nombres, descripciones, direcciones y textos SEO queda anotado solo. Aquí ves si Google ya lo vio y cómo le fue a la página antes y después.</p>
        </div>
      </div>
      <SeoTabs current="/admin/seo/cambios" />
      <PlanNote access={access} />
      {state === "missing" && <p className="a-banner warn">Esta sección todavía no está activa para tu tienda.</p>}
      {!db && <p className="a-banner warn">Disponible cuando la tienda está conectada a la base de datos.</p>}
      {access && !allowed ? (
        <section className="a-card flush">
          <Locked label={count ? `Ya guardamos ${count} ${count === 1 ? "cambio" : "cambios"} de tu tienda: míralos con Deluxe` : "Historial de cambios y antes y después: disponible en Deluxe"} upsell={<UpsellButton label="Pasar a Deluxe" />} min={260}>
            <ChangesSample />
          </Locked>
        </section>
      ) : (
        <>
          {canEdit && allowed && (
            <form className="a-card stack g2" onSubmit={(e) => { e.preventDefault(); void addNote(); }}>
              <h2 className="a-h2">Anotar un cambio</h2>
              <p className="a-cap">Para lo que no se anota solo: fotos nuevas, una campaña, un post que llevó gente a la web.</p>
              <div className="row g2 wrap-row">
                <div className="a-field" style={{ flex: "2 1 260px" }}>
                  <label htmlFor="note-t">Qué hiciste</label>
                  <input id="note-t" className="a-input" maxLength={600} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Subí 4 fotos nuevas de la Mini Box" />
                </div>
                <div className="a-field" style={{ flex: "1 1 200px" }}>
                  <label htmlFor="note-p">Página (opcional)</label>
                  <input id="note-p" className="a-input" value={notePath} onChange={(e) => setNotePath(e.target.value)} placeholder="/p/mini-box" />
                </div>
              </div>
              <div className="row g2"><button type="submit" className="a-btn sm primary" disabled={busy || !note.trim()}>{busy ? "Guardando…" : "Guardar nota"}</button></div>
              {msg && <p className={msg.ok ? "a-cap" : "a-banner err"} role="status">{msg.text}</p>}
            </form>
          )}
          <section className="a-card flush" aria-labelledby="ch-h">
            <div className="a-card-h"><h2 className="a-h2" id="ch-h">Historial{r?.changes.length ? ` (${r.changes.length})` : ""}</h2></div>
            {!r ? (
              <p className="a-cap" style={{ padding: "12px 20px" }} role="status">{state === "loading" ? "Cargando…" : "Sin datos."}</p>
            ) : (
              <ChangesList r={r} origin={origin} actions={(c) => (canEdit && c.kind === "note" ? <div><button type="button" className="a-btn sm ghost" onClick={() => void removeNote(c.id)}>Borrar nota</button></div> : null)} />
            )}
          </section>
          <p className="a-cap">Google tarda 2 a 3 días en mostrar datos y a veces semanas en volver a visitar una página. El antes y después compara la misma cantidad de días; si cambiaste varias cosas a la vez, el efecto es de todas juntas.</p>
        </>
      )}
    </AdminPage>
  );
}
