"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { linksNow, setLinksEnabled } from "@/app/app/actions";

/** Ficha › Search Console: activar DataForSEO para la marca y medir enlaces ya (Bing + DataForSEO). */
export function LinksControls({ slug, enabled, summary }: { slug: string; enabled: boolean; summary: string }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="stack g2">
      <label className="row g2" style={{ minHeight: 44 }}>
        <input
          type="checkbox"
          checked={enabled}
          disabled={pending}
          onChange={(e) => {
            const on = e.target.checked;
            start(async () => {
              setMsg(null);
              const r = await setLinksEnabled(slug, on);
              setMsg(r.ok ? { ok: true, text: on ? "DataForSEO activado: la marca lo ve si su plan lo incluye (Deluxe)." : "DataForSEO apagado para esta marca." } : { ok: false, text: r.message });
              router.refresh();
            });
          }}
        />
        Enlaces con DataForSEO (pago por uso, solo si su plan lo incluye)
      </label>
      <span className="a-cap">{summary}</span>
      <div className="row g2 wrap-row">
        <button
          type="button"
          className="a-btn sm"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setMsg(null);
              const r = await linksNow(slug);
              setMsg(r.ok ? { ok: true, text: r.text } : { ok: false, text: r.message });
              router.refresh();
            })
          }
        >
          {pending ? "Midiendo…" : "Medir enlaces ahora"}
        </button>
        {msg && <span className={msg.ok ? "a-cap" : "shp-err"} role="status">{msg.text}</span>}
      </div>
    </div>
  );
}
