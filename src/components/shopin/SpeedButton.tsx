"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { speedNow } from "@/app/app/actions";

/** Botón «Medir velocidad ahora» (PageSpeed Insights) de una marca en Shopin. */
export function SpeedButton({ slug }: { slug: string }) {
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
            const r = await speedNow(slug);
            setMsg(r.ok ? { ok: true, text: r.text } : { ok: false, text: r.message });
            router.refresh();
          });
        }}
      >
        {pending ? "Midiendo… (hasta 1 minuto)" : "Medir velocidad ahora"}
      </button>
      {msg && <p className={msg.ok ? "a-cap" : "shp-err"} role="status">{msg.text}</p>}
    </div>
  );
}
