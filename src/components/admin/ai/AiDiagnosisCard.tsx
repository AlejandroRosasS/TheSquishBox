"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { aiStateAction } from "@/app/admin/ai-actions";
import { LEVEL_LABEL, PRIO_ST, type AiFinding } from "@/lib/ai/config";
import { STAGES } from "@/lib/ai/maturity";
import type { AiState } from "@/lib/ai/server";

const ORDER: Record<AiFinding["level"], number> = { alta: 0, media: 1, baja: 2 };
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString("es-PE", { day: "numeric", month: "long", year: "numeric", timeZone: "America/Lima" });

/**
 * Qué mejorar › «Lo que vio tu Asesor IA»: el diagnóstico de la tienda arriba de las oportunidades de Google,
 * para leerlas juntas. Sin diagnóstico ni pack, invita a comprarlo. Si el asesor está apagado en Shopin, no se muestra.
 */
export function AiDiagnosisCard() {
  const [s, setS] = useState<AiState | null>(null);
  useEffect(() => {
    let alive = true;
    aiStateAction().then((r) => { if (alive && r.ok) setS(r.state); }).catch(() => {});
    return () => { alive = false; };
  }, []);
  if (!s || !s.ready || (!s.config.enabled && !s.status.active)) return null;

  const ev = s.profile.evaluation;
  const stage = s.maturity ? STAGES[s.maturity.stage] : null;
  if (!ev) {
    const price = s.config.diagnosis.price.toFixed(2);
    return (
      <section className="a-card ai-teaser stack g3" aria-labelledby="ai-dx-h">
        <div className="row g2 wrap-row"><span className="st ai-pill">✦ Asesor IA</span><h2 className="a-h2" id="ai-dx-h">Junta estas oportunidades con un diagnóstico de tu tienda</h2></div>
        <p className="a-cap">El Asesor IA lee toda tu tienda y tus datos de Google, te dice qué es normal para tu etapa{stage ? ` («${stage.name}»)` : ""} y qué conviene atacar primero, y en cada oportunidad de abajo te da los pasos y los textos listos con un clic.</p>
        <div className="row g2 wrap-row">
          {s.config.diagnosis.enabled && <Link className="a-btn primary" href="/admin/seo/asesor">Diagnóstico de tu tienda · S/ {price}</Link>}
          <Link className="a-btn" href="/admin/seo/asesor?modo=annual#ai-packs">Ver packs del Asesor IA</Link>
        </div>
      </section>
    );
  }

  const findings = [...ev.findings].sort((a, b) => ORDER[a.level] - ORDER[b.level]);
  const act = findings.filter((f) => !f.expected);
  const normal = findings.filter((f) => f.expected);
  return (
    <section className="a-card stack g3" aria-labelledby="ai-dx-h">
      <div className="row between g2 wrap-row">
        <div className="row g2 wrap-row"><span className="st ai-pill">✦ Asesor IA</span><h2 className="a-h2" id="ai-dx-h">Lo que vio tu Asesor IA</h2></div>
        <Link className="a-btn sm" href="/admin/seo/asesor">Ver el diagnóstico completo</Link>
      </div>
      <p className="a-cap">
        Puntaje {ev.score}/100{s.profile.evaluatedAt ? ` · evaluado el ${fmtDate(s.profile.evaluatedAt)}` : ""}
        {stage && s.maturity ? ` · etapa «${stage.name}» (${s.maturity.ageWeeks} semanas en Google)` : ""}. {ev.summary}
      </p>
      {act.length > 0 && (
        <ul className="ai-dx-list">
          {act.slice(0, 6).map((f, i) => (
            <li key={i} className={PRIO_ST[f.level]}>
              <span className={`st ${PRIO_ST[f.level]}`}>{LEVEL_LABEL[f.level]}</span> <b>{f.title}</b>
              <span className="a-cap">{f.detail}</span>
            </li>
          ))}
        </ul>
      )}
      {normal.length > 0 && (
        <details>
          <summary className="a-cap" style={{ cursor: "pointer" }}>Normal para tu etapa ({normal.length}): no te preocupes todavía</summary>
          <ul className="ai-dx-list">
            {normal.map((f, i) => (
              <li key={i} className="transito"><span className="st transito">Normal por ahora</span> <b>{f.title}</b><span className="a-cap">{f.detail}{f.revisit ? ` Vuelve a mirarlo ${f.revisit}.` : ""}</span></li>
            ))}
          </ul>
        </details>
      )}
      {!s.status.active && <p className="a-cap">Con un pack del Asesor IA, cada oportunidad de abajo trae «✦ Resolver con IA» con los pasos y textos listos. <Link href="/admin/seo/asesor?modo=annual#ai-packs">Ver packs</Link></p>}
    </section>
  );
}
