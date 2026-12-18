"use client";

import Link from "next/link";
import { useId, useRef, useState } from "react";
import { aiCategoryAction } from "@/app/admin/ai-actions";
import type { CategorySuggestion } from "@/lib/ai/server";

/**
 * Admin › SEO › Google Shopping: «Que el Asesor IA las elija». Con pack activo, el asesor propone las categorías y
 * quedan como borrador (hay que publicar). Sin pack, abre una ventana para contratarlo (anual o mes a mes).
 */
export function AiCategoryButton({ onApply }: { onApply: (s: CategorySuggestion) => void }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();

  const run = async () => {
    setBusy(true);
    setMsg(null);
    try {
      const r = await aiCategoryAction();
      if (r.needsPack) ref.current?.showModal();
      else {
        if (r.ok && r.data) onApply(r.data);
        setMsg({ ok: r.ok, text: r.message });
      }
    } catch {
      setMsg({ ok: false, text: "No pudimos consultar al asesor. Inténtalo de nuevo." });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="stack g2">
      <div className="gcat-ai">
        <span className="stack g1">
          <b>¿No sabes cuál elegir?</b>
          <span className="a-cap">El Asesor IA lee tus líneas y productos y elige la categoría más precisa de Google, con el porqué. Tú revisas y publicas.</span>
        </span>
        <button type="button" className="a-btn primary" disabled={busy} onClick={run}>{busy ? "Eligiendo categorías…" : "Que el Asesor IA las elija"}</button>
      </div>
      {msg && <p className={msg.ok ? "a-banner info" : "a-banner err"} role="status">{msg.text}</p>}
      <dialog ref={ref} className="a-dialog" style={{ width: "min(520px, calc(100vw - 24px))" }} aria-labelledby={`${id}-h`}
        onClick={(e) => { if (e.target === e.currentTarget) ref.current?.close(); }}>
        <div className="stack g4">
          <h2 className="a-h2" id={`${id}-h`}>Esto lo hace tu Asesor IA</h2>
          <div className="stack g2">
            <p>Con el Asesor IA, las categorías de Google se eligen solas y bien: lee tus productos, elige la más precisa y te explica por qué.</p>
            <p className="a-cap">También escribe los textos de Google de tus productos, interpreta tus resultados y te arma un plan de 30 días. Funciona con créditos mensuales: anual con pago mensual (más barato) o mes a mes.</p>
          </div>
          <div className="row g2" style={{ justifyContent: "flex-end", flexWrap: "wrap" }}>
            <button className="a-btn ghost" type="button" onClick={() => ref.current?.close()}>Ahora no</button>
            <Link className="a-btn" href="/admin/seo/asesor?modo=monthly#ai-packs">Ver packs mes a mes</Link>
            <Link className="a-btn primary" href="/admin/seo/asesor?modo=annual#ai-packs">Ver packs anuales</Link>
          </div>
        </div>
      </dialog>
    </div>
  );
}
