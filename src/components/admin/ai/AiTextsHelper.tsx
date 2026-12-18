"use client";

import { useState } from "react";
import { aiTextsAction } from "@/app/admin/ai-actions";
import type { TextSuggestion } from "@/lib/ai/config";
import { AiBuyDialog } from "../AiBuyDialog";
import { useAiCall } from "./useAiCall";

export type AiTextField = { path: string; label: string; value: string };

/** Claves que no son texto para leer (links, fotos, colores, ids, fechas). */
const SKIP_KEY = /^(href|url|image|imageMobile|src|icon|bg|fg|color|id|until|igPostId|reel|key|slug|type|kind|poster|video|productId|lineId|show\w*)$/i;
const NOT_TEXT = /^(\/|#|https?:|mailto:|tel:|img\/|\d{4}-\d{2}-\d{2}$|#[0-9a-f]{3,8}$)/i;

/** Los textos de una sección como lista de campos (ruta "hero.title", "tiles.1.title"…). */
export function textFieldsOf(root: Record<string, unknown>, keys: string[], labelOf: (parts: string[]) => string): AiTextField[] {
  const out: AiTextField[] = [];
  const walk = (v: unknown, parts: string[]) => {
    if (out.length >= 60) return;
    if (typeof v === "string") {
      const t = v.trim();
      if (t && !NOT_TEXT.test(t) && /[a-záéíóúñ]/i.test(t)) out.push({ path: parts.join("."), label: labelOf(parts), value: v });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, [...parts, String(i)]));
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) if (!SKIP_KEY.test(k)) walk(x, [...parts, k]);
  };
  for (const k of keys) walk(root[k], [k]);
  return out;
}

/**
 * Admin › Textos: «✦ Mejorar esta sección con el Asesor IA». Propone cambios campo por campo con su porqué;
 * «Usar» los pone en el borrador (se ven en la vista previa) y nada se publica solo.
 */
export function AiTextsHelper({ section, fields, onUse }: { section: { id: string; title: string; where: string }; fields: AiTextField[]; onUse: (path: string, value: string) => void }) {
  const { busy, err, ref, call } = useAiCall();
  const [res, setRes] = useState<{ sec: string; list: TextSuggestion[]; message: string } | null>(null);
  const [used, setUsed] = useState<Set<string>>(new Set());
  const mine = res?.sec === section.id ? res : null;
  const byPath = new Map(fields.map((f) => [f.path, f]));

  const run = async () => {
    const r = await call(() => aiTextsAction({ title: section.title, where: section.where }, fields));
    if (r?.ok) {
      setRes({ sec: section.id, list: r.data ?? [], message: r.message });
      setUsed(new Set());
    }
  };
  const use = (s: TextSuggestion) => {
    onUse(s.path, s.value);
    setUsed((u) => new Set(u).add(s.path));
  };
  if (!fields.length) return null;

  return (
    <div className="stack g2">
      <div>
        <button type="button" className="a-btn sm ai-btn" disabled={busy} onClick={run}>{busy ? "El asesor está leyendo esta sección…" : mine ? "Pedir otra propuesta" : "✦ Mejorar esta sección con el Asesor IA"}</button>
      </div>
      {err && <p className="a-err" role="status">{err}</p>}
      {mine && (
        <div className="seo-ai stack g3" role="region" aria-label="Propuestas del Asesor IA">
          <p className="a-cap">{mine.message}</p>
          {mine.list.map((s) => {
            const f = byPath.get(s.path);
            return (
              <div key={s.path} className="seo-ai-opt">
                <span className="stack g1" style={{ minWidth: 0 }}>
                  <span className="a-label">{f?.label ?? s.path}</span>
                  {f && <span className="a-cap ai-before">Antes: {f.value}</span>}
                  <span>{s.value}</span>
                  <span className="a-cap">{s.why}</span>
                </span>
                <button type="button" className="a-btn sm" disabled={used.has(s.path)} onClick={() => use(s)}>{used.has(s.path) ? "Puesto ✓" : "Usar"}</button>
              </div>
            );
          })}
          {mine.list.length > 1 && mine.list.some((s) => !used.has(s.path)) && (
            <button type="button" className="a-btn sm primary" style={{ alignSelf: "flex-start" }} onClick={() => mine.list.filter((s) => !used.has(s.path)).forEach(use)}>Usar todas</button>
          )}
          {used.size > 0 && <p className="a-cap">Quedó en el borrador y ya lo ves en la vista previa. Toca «Publicar» cuando te guste.</p>}
        </div>
      )}
      <AiBuyDialog ref={ref} what="Tu Asesor IA lee esta sección con lo que sabe de tu marca, tus búsquedas en Google y tu público, y te propone textos más claros y vendedores, campo por campo, listos para usar." />
    </div>
  );
}
