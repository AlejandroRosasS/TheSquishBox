"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/** Respuesta de un botón IA del admin (ver src/app/admin/ai-actions.ts). */
export type AiRes<T> = { ok: boolean; message: string; data?: T; needsPack?: boolean };

/**
 * Estado común de los botones IA: ocupado, error y la ventana de compra cuando no hay pack.
 * `ref` va en <AiBuyDialog ref={ref} … />.
 */
export function useAiCall() {
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const ref = useRef<HTMLDialogElement>(null);
  const call = useCallback(async <T,>(fn: () => Promise<AiRes<T>>): Promise<AiRes<T> | null> => {
    setBusy(true);
    setErr("");
    try {
      const r = await fn();
      if (r.needsPack) {
        ref.current?.showModal();
        return null;
      }
      if (!r.ok) setErr(r.message);
      return r;
    } catch {
      setErr("No pudimos consultar al asesor. Inténtalo de nuevo.");
      return null;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, err, ref, call };
}

/** Copia un texto y avisa con el estado del botón. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Si se muestran los botones IA (asesor prendido en Shopin o pack activo). Una sola consulta por carga del panel. */
let visibleOnce: Promise<{ show: boolean; active: boolean }> | null = null;
export function useAiVisible(): { show: boolean; active: boolean } | null {
  const [v, setV] = useState<{ show: boolean; active: boolean } | null>(null);
  useEffect(() => {
    let alive = true;
    visibleOnce ??= import("@/app/admin/ai-actions").then((m) => m.aiVisibleAction()).catch(() => ({ show: false, active: false }));
    void visibleOnce.then((x) => alive && setV(x));
    return () => { alive = false; };
  }, []);
  return v;
}
