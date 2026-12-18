"use client";

import Link from "next/link";
import { useState } from "react";
import { aiFichaAction } from "@/app/admin/ai-actions";
import { titleOptionsOf, type ProductDraft } from "@/lib/ai/config";
import { AiBuyDialog } from "../AiBuyDialog";
import { copyText, useAiCall, useAiVisible } from "./useAiCall";

/**
 * Editor de producto: «✦ Escribir la ficha». El Asesor IA escribe la descripción (se pone con un clic), 3 títulos y la
 * descripción para Google y preguntas frecuentes. El borrador también queda en SEO › Asesor IA.
 */
export function AiProductFicha({ productId, synced, onDescription }: { productId: string; synced: boolean; onDescription: (text: string) => void }) {
  const { busy, err, ref, call } = useAiCall();
  const ai = useAiVisible()?.show ?? false;
  const [d, setD] = useState<(ProductDraft & { credits?: number }) | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  if (!ai) return null;
  const mark = (k: string) => setDone((s) => new Set(s).add(k));
  const faqText = d ? d.faqs.map((f) => `${f.q}\n${f.a}`).join("\n\n") : "";
  return (
    <div className="stack g2">
      <div><button type="button" className="a-btn sm ai-btn" disabled={busy} onClick={async () => { const r = await call(() => aiFichaAction(productId)); if (r?.ok && r.data) { setD(r.data); setDone(new Set()); } }}>{busy ? "Escribiendo la ficha…" : d ? "✦ Otra versión" : "✦ Escribir la ficha con IA"}</button></div>
      {err && <p className="a-err" role="status">{err}</p>}
      {d && (
        <div className="seo-ai stack g3" role="region" aria-label="Ficha escrita por tu Asesor IA">
          <div className="seo-ai-opt" style={{ alignItems: "flex-start" }}>
            <span className="stack g1"><span className="a-label">Descripción</span><span style={{ whiteSpace: "pre-line" }}>{d.description}</span></span>
            <button type="button" className="a-btn sm primary" onClick={() => { onDescription(d.description); mark("desc"); }}>{done.has("desc") ? "Puesta ✓" : "Usar"}</button>
          </div>
          {synced && <p className="a-cap" style={{ margin: 0 }}>Si la usas, la descripción deja de sincronizarse con el post de Instagram.</p>}
          {titleOptionsOf(d).map((t, i) => (
            <div key={i} className="seo-ai-opt">
              <span className="stack g1"><span className="a-label">Título para Google {i === 0 ? "(recomendado)" : ""}</span><span>{t.title}</span>{t.why && <span className="a-cap">{t.why}</span>}</span>
              <button type="button" className="a-btn sm" onClick={async () => { if (await copyText(t.title)) mark(`t${i}`); }}>{done.has(`t${i}`) ? "Copiado ✓" : "Copiar"}</button>
            </div>
          ))}
          <div className="seo-ai-opt">
            <span className="stack g1"><span className="a-label">Descripción para Google</span><span>{d.seoDescription}</span></span>
            <button type="button" className="a-btn sm" onClick={async () => { if (await copyText(d.seoDescription)) mark("seo"); }}>{done.has("seo") ? "Copiado ✓" : "Copiar"}</button>
          </div>
          {d.faqs.length > 0 && (
            <div className="seo-ai-opt" style={{ alignItems: "flex-start" }}>
              <span className="stack g1"><span className="a-label">Preguntas frecuentes</span>{d.faqs.map((f, i) => <span key={i}><b>{f.q}</b> {f.a}</span>)}</span>
              <button type="button" className="a-btn sm" onClick={async () => { if (await copyText(faqText)) mark("faq"); }}>{done.has("faq") ? "Copiado ✓" : "Copiar"}</button>
            </div>
          )}
          <p className="a-cap" style={{ margin: 0 }}>Los títulos y la descripción para Google se pegan en <Link href="/admin/seo">SEO › Ajustes</Link>. {d.credits ? `Usó ${d.credits} créditos.` : ""}</p>
        </div>
      )}
      <AiBuyDialog ref={ref} what="Tu Asesor IA escribe la ficha completa del producto: una descripción que vende, 3 títulos para Google, la descripción para Google y preguntas frecuentes, con los datos reales del producto." />
    </div>
  );
}
