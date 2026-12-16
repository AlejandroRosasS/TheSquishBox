import Link from "next/link";
import type { ReactNode } from "react";
import { scoreLabel, scoreTone, type Audit } from "@/lib/seo/audit";

/* Inteligencia SEO · piezas que comparten el admin de la marca (Qué mejorar) y Shopin (análisis completo). */

/** Una recomendación: del puntaje SEO (datos de la tienda) o de Google (Search Console). */
export type Reco = {
  key: string;
  tag: string;
  level: "error" | "warn" | "info";
  title: string;
  fact: string;
  why: string;
  action: string;
  edit?: { href: string; label: string };
  addKeyword?: string;
  items?: { name: string; href: string }[];
};

export const LEVEL_ST: Record<Reco["level"], string> = { error: "error", warn: "pend", info: "nuevo" };

export function ScoreCard({ audit, href }: { audit: Audit; href?: string }) {
  const tone = scoreTone(audit.score);
  return (
    <div className="stack g2">
      <div className={`seo-score ${tone}`}>
        <span className="seo-score-n">{audit.score}<small>/100</small></span>
        <span className="stack g1" style={{ flex: "1 1 220px" }}>
          <b>{scoreLabel(audit.score)}</b>
          <span className="seo-score-bar" role="img" aria-label={`Puntaje ${audit.score} de 100`}><i style={{ width: `${audit.score}%` }} /></span>
          <span className="a-cap">{audit.checks.length ? `${audit.checks.length} ${audit.checks.length === 1 ? "cosa" : "cosas"} por mejorar · ` : ""}{audit.passed.length} bien</span>
        </span>
      </div>
      {href && <Link className="a-btn sm" href={href}>Ver qué mejorar</Link>}
    </div>
  );
}

export function RecoItem({ r, actions, full }: { r: Reco; actions?: ReactNode; full: boolean }) {
  return (
    <article className="seo-reco" aria-label={r.title}>
      <div className="row g2 wrap-row"><span className={`st ${LEVEL_ST[r.level]}`}>{r.tag}</span><b>{r.title}</b></div>
      {full && (
        <>
          <dl>
            <dt>Qué pasa</dt><dd>{r.fact}</dd>
            <dt>Por qué</dt><dd>{r.why}</dd>
            <dt>Qué hacer</dt><dd>{r.action}</dd>
          </dl>
          {r.items && r.items.length > 0 && (
            <p className="a-cap">{r.items.map((it, i) => <span key={it.name + i}>{i > 0 && " · "}<Link href={it.href}>{it.name}</Link></span>)}</p>
          )}
        </>
      )}
      {actions && <div className="row g2 wrap-row">{actions}</div>}
    </article>
  );
}
