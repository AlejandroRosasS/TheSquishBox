"use client";

import { useCallback, useRef, useState } from "react";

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
