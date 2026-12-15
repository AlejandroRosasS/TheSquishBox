"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { seoSyncNow } from "@/app/app/actions";

/** Botón «Sincronizar ahora» de Inteligencia SEO en la Ficha de una marca. */
export function SeoSyncButton({ slug }: { slug: string }) {
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="stack g1">
      <button
        type="button"
        className="a-btn sm"
        disabled={pending}
        onClick={() => {
          setMsg(null);
          start(async () => {
            const r = await seoSyncNow(slug);
            setMsg(r.ok ? { ok: true, text: r.text } : { ok: false, text: r.message });
            router.refresh();
          });
        }}
      >
        {pending ? "Sincronizando… (hasta 1 minuto)" : "Sincronizar ahora"}
      </button>
      {msg && <p className={msg.ok ? "a-cap" : "shp-err"} role="status">{msg.text}</p>}
    </div>
  );
}
