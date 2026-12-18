"use client";

import { useState } from "react";
import { aiGeoAction, aiMentionsAction } from "@/app/admin/ai-actions";
import type { GeoCheck, MentionsPlan } from "@/lib/ai/config";
import { AiBuyDialog } from "../AiBuyDialog";
import { copyText, useAiCall, useAiVisible } from "./useAiCall";

/** Links de la búsqueda (webs de afuera): pestaña nueva y sin pasar autoridad. */
function Sources({ list }: { list: { title: string; url: string }[] }) {
  const ok = list.filter((s) => /^https?:\/\//.test(s.url));
  if (!ok.length) return null;
  return (
    <details>
      <summary className="a-cap">Fuentes que revisó ({ok.length})</summary>
      <ul className="stack g1" style={{ margin: "6px 0 0", paddingLeft: 18 }}>
        {ok.map((s) => <li key={s.url}><a href={s.url} target="_blank" rel="noreferrer nofollow">{s.title || s.url}</a></li>)}
      </ul>
    </details>
  );
}

const APPEARS: Record<GeoCheck["questions"][number]["appears"], [string, string]> = { si: ["ok-pill", "Apareces"], parcial: ["warn-pill", "A medias"], no: ["bad-pill", "No apareces"] };

/** SEO › Qué mejorar: «¿Qué dice ChatGPT de mi tienda?». Busca en la web como lo haría una IA. */
export function AiGeoCheck() {
  const { busy, err, ref, call } = useAiCall();
  const vis = useAiVisible();
  const [g, setG] = useState<(GeoCheck & { credits: number }) | null>(null);
  if (!vis?.show) return null;
  return (
    <section className="a-card stack g3" aria-labelledby="geo-h">
      <div className="stack g1">
        <h2 className="a-h2" id="geo-h">¿Qué dice ChatGPT de tu tienda?</h2>
        <p className="a-cap">Tu Asesor IA hace 5 preguntas como las haría un cliente («¿dónde compro…?», «regalo para… en Lima») buscando en la web, y te dice quién aparece, si apareces tú y qué te falta. Tarda un par de minutos.</p>
      </div>
      <div><button type="button" className="a-btn ai-btn" disabled={busy} onClick={async () => { const r = await call(() => aiGeoAction()); if (r?.ok && r.data) setG(r.data); }}>{busy ? "Buscando en la web…" : g ? "✦ Revisar otra vez" : "✦ Revisar qué dicen las IAs"}</button></div>
      {err && <p className="a-err" role="status">{err}</p>}
      {g && (
        <div className="seo-ai stack g3" role="region" aria-label="Lo que dicen las IAs de tu tienda">
          <strong>{g.summary}</strong>
          <ul className="stack g2" style={{ margin: 0, paddingLeft: 0, listStyle: "none" }}>
            {g.questions.map((q, i) => (
              <li key={i} className="seo-ai-opt" style={{ alignItems: "flex-start" }}>
                <span className="stack g1"><b>«{q.question}»</b>{q.who.length > 0 && <span className="a-cap">Aparecen: {q.who.join(", ")}</span>}{q.note && <span>{q.note}</span>}</span>
                <span className={APPEARS[q.appears]?.[0] ?? "warn-pill"}>{APPEARS[q.appears]?.[1] ?? q.appears}</span>
              </li>
            ))}
          </ul>
          {g.todo.length > 0 && (
            <div className="stack g1"><span className="a-label">Qué hacer para aparecer</span>
              <ol className="stack g1" style={{ margin: 0, paddingLeft: 20 }}>{g.todo.map((t, i) => <li key={i}><b>{t.title}.</b> {t.detail}</li>)}</ol>
            </div>
          )}
          <Sources list={g.sources} />
          <p className="a-cap" style={{ margin: 0 }}>Las respuestas de las IAs cambian con el tiempo y según quién pregunta: esto es una foto de hoy. Usó {g.credits} créditos.</p>
        </div>
      )}
      <AiBuyDialog ref={ref} what="Tu Asesor IA pregunta como un cliente a las IAs (ChatGPT, Gemini, Perplexity) buscando en la web, te dice quién aparece cuando buscan lo que vendes y qué te falta para que te recomienden a ti." />
    </section>
  );
}

const EFFORT: Record<MentionsPlan["places"][number]["effort"], string> = { baja: "Fácil", media: "Medio", alta: "Toma tiempo" };

/** SEO › Enlaces: «Dónde conseguir menciones». */
export function AiMentions() {
  const { busy, err, ref, call } = useAiCall();
  const vis = useAiVisible();
  const [m, setM] = useState<(MentionsPlan & { credits: number }) | null>(null);
  const [copied, setCopied] = useState(false);
  if (!vis?.show) return null;
  return (
    <section className="a-card stack g3" aria-labelledby="men-h">
      <div className="stack g1">
        <h2 className="a-h2" id="men-h">Dónde conseguir menciones</h2>
        <p className="a-cap">Tu Asesor IA busca en la web directorios, guías, blogs, medios y ferias de tu ciudad donde tu tienda puede aparecer, y te dice cómo pedirlo. Nada de comprar enlaces.</p>
      </div>
      <div><button type="button" className="a-btn ai-btn" disabled={busy} onClick={async () => { const r = await call(() => aiMentionsAction()); if (r?.ok && r.data) { setM(r.data); setCopied(false); } }}>{busy ? "Buscando lugares…" : m ? "✦ Buscar otra vez" : "✦ Buscar dónde aparecer"}</button></div>
      {err && <p className="a-err" role="status">{err}</p>}
      {m && (
        <div className="seo-ai stack g3" role="region" aria-label="Dónde conseguir menciones">
          <strong>{m.summary}</strong>
          <ul className="stack g2" style={{ margin: 0, paddingLeft: 0, listStyle: "none" }}>
            {m.places.map((p, i) => (
              <li key={i} className="seo-ai-opt" style={{ alignItems: "flex-start" }}>
                <span className="stack g1">
                  <b>{/^https?:\/\//.test(p.url) ? <a href={p.url} target="_blank" rel="noreferrer nofollow">{p.name}</a> : p.name}</b>
                  <span className="a-cap">{p.kind}</span>
                  <span>{p.how}</span>
                </span>
                <span className="a-cap" style={{ whiteSpace: "nowrap" }}>{EFFORT[p.effort] ?? p.effort}</span>
              </li>
            ))}
          </ul>
          {m.pitch && (
            <div className="seo-ai-opt" style={{ alignItems: "flex-start" }}>
              <span className="stack g1"><span className="a-label">Mensaje para pedir aparecer</span><span style={{ whiteSpace: "pre-line" }}>{m.pitch}</span></span>
              <button type="button" className="a-btn sm" onClick={async () => setCopied(await copyText(m.pitch))}>{copied ? "Copiado ✓" : "Copiar"}</button>
            </div>
          )}
          <Sources list={m.sources} />
          <p className="a-cap" style={{ margin: 0 }}>Cuando consigas una, márcala arriba en «Fuera de tu web». Usó {m.credits} créditos.</p>
        </div>
      )}
      <AiBuyDialog ref={ref} what="Tu Asesor IA busca en la web lugares reales de tu ciudad (directorios, guías, blogs, medios, ferias) donde tu tienda puede aparecer, y te da el mensaje para pedirlo." />
    </section>
  );
}
