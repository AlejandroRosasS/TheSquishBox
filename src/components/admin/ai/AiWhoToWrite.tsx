"use client";

import { useState } from "react";
import { aiWhoToWriteAction } from "@/app/admin/ai-actions";
import type { WritePick } from "@/lib/ai/config";
import { AiBuyDialog } from "../AiBuyDialog";
import { AIWhatsApp } from "../AdminIcons";
import { waTo } from "../screens/OrderView";
import { useAiCall, useAiVisible } from "./useAiCall";

/**
 * Clientes › «✦ ¿A quién le escribo esta semana?»: el Asesor IA elige de 5 a 10 clientes con permiso de promociones
 * y escribe un mensaje para cada uno. Al abrir WhatsApp se marca «le escribiste».
 */
export function AiWhoToWrite({ onContacted }: { onContacted: (phone: string) => void }) {
  const { busy, err, ref, call } = useAiCall();
  const ai = useAiVisible()?.show ?? false;
  const [res, setRes] = useState<{ headline: string; picks: WritePick[] } | null>(null);
  const [msgs, setMsgs] = useState<Record<string, string>>({});
  const [done, setDone] = useState<Set<string>>(new Set());
  if (!ai) return null;
  const run = async () => {
    const r = await call(aiWhoToWriteAction);
    if (r?.ok && r.data) {
      setRes(r.data);
      setMsgs(Object.fromEntries(r.data.picks.map((p) => [p.phone, p.message])));
      setDone(new Set());
    }
  };
  return (
    <section className="a-card ai-card stack g3" aria-labelledby="crm-ai">
      <div className="stack g1">
        <h2 className="a-h2" id="crm-ai">✦ ¿A quién le escribo esta semana?</h2>
        <p className="a-cap" style={{ margin: 0 }}>Tu Asesor IA elige a quién conviene escribirle (recompra probable, buenos clientes que no vuelven, primera compra hace un mes) y te deja el mensaje listo. Solo clientes que aceptaron promociones.</p>
      </div>
      <div><button type="button" className="a-btn sm ai-btn" disabled={busy} onClick={() => void run()}>{busy ? "Eligiendo…" : res ? "Elegir de nuevo" : "✦ Elegir a quién escribirle"}</button></div>
      {err && <p className="a-err" role="status">{err}</p>}
      {res && (
        <div className="stack g3" role="region" aria-label="Clientes sugeridos">
          <b>{res.headline}</b>
          {res.picks.map((p) => {
            const text = msgs[p.phone] ?? p.message;
            const wa = waTo(p.phone, text);
            return (
              <div key={p.phone} className="seo-ai stack g2">
                <div className="row between g2 wrap-row"><b>{p.name || p.phone}</b>{done.has(p.phone) && <span className="st listo">Le escribiste</span>}</div>
                <p className="a-cap" style={{ margin: 0 }}>{p.why}</p>
                <label className="sr-only" htmlFor={`wtw-${p.phone}`}>Mensaje para {p.name}</label>
                <textarea id={`wtw-${p.phone}`} className="a-textarea" rows={3} value={text} onChange={(e) => setMsgs((m) => ({ ...m, [p.phone]: e.target.value }))} />
                {wa && (
                  <div>
                    <a className="a-btn wa sm" href={wa} target="_blank" rel="noreferrer" onClick={() => { onContacted(p.phone); setDone((d) => new Set(d).add(p.phone)); }}><AIWhatsApp />Abrir en WhatsApp</a>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      <AiBuyDialog ref={ref} what="Cada semana tu Asesor IA te dice a qué clientes escribirles para que vuelvan a comprar, y te deja el mensaje listo con su nombre, lo que compró y tu cupón." />
    </section>
  );
}
