"use client";

import { useEffect, useState } from "react";
import { bingStatusAction, type BingStatus as State } from "@/app/admin/bing-actions";

const when = (iso: string) => new Date(iso).toLocaleString("es-PE", { timeZone: "America/Lima", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/**
 * Admin › SEO › Avanzado: estado de Bing (lo configura Shopin). Bing alimenta las búsquedas de ChatGPT y Copilot,
 * así que estar en Bing ayuda a que las IAs encuentren y recomienden la tienda.
 */
export function BingStatus() {
  const [s, setS] = useState<State | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    bingStatusAction().then((r) => live && setS(r)).catch(() => live && setS(null));
    return () => {
      live = false;
    };
  }, []);
  if (s === undefined) return <p className="a-cap">Revisando Bing…</p>;
  if (s === null) return null;
  const items: { name: string; ok: boolean; hint: string }[] = [
    { name: "Bing Webmaster (verificación)", ok: s.verified, hint: s.verified ? "Bing ya reconoce tu tienda." : "Lo activa Shopin por ti." },
    { name: "Sitemap y páginas enviados a Bing", ok: !!s.sitemapAt, hint: s.sitemapAt ? `Enviado el ${when(s.sitemapAt)}.` : "Se envía al pasar a producción." },
    {
      name: "Avisos automáticos (IndexNow)",
      ok: !!s.indexNowAt && !s.indexNowError,
      hint: s.indexNowError
        ? `Último intento con error: ${s.indexNowError}`
        : s.indexNowAt
          ? `Último aviso: ${when(s.indexNowAt)} (${s.indexNowSent ?? 0} ${s.indexNowSent === 1 ? "página" : "páginas"}). Cada producto nuevo o cambiado se avisa solo en menos de una hora.`
          : "Empieza solo cuando la tienda está en producción.",
    },
  ];
  const ready = items.filter((i) => i.ok).length;
  return (
    <div className="stack g2" aria-label="Estado en Bing, ChatGPT y Copilot">
      <p className="a-cap">
        Bing, ChatGPT y Copilot: {ready} de {items.length} listas. ChatGPT y Copilot buscan en Bing, así que estar ahí ayuda a que te recomienden.
      </p>
      <ul className="stack g1" style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {items.map((i) => (
          <li key={i.name} className="row g2 wrap-row" style={{ alignItems: "center" }}>
            <span>{i.name}</span>
            <span className={`st ${i.ok ? "pagado" : "nuevo"}`}>{i.ok ? "Listo" : "Pendiente"}</span>
            <span className="a-cap">{i.hint}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}
