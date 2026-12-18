"use client";

import { useRef, useState } from "react";
import { AiBuyDialog } from "./AiBuyDialog";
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
      <AiBuyDialog ref={ref} what="Con el Asesor IA, las categorías de Google se eligen solas y bien: lee tus productos, elige la más precisa y te explica por qué." />
    </div>
  );
}
