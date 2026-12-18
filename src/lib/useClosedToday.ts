"use client";

import { useEffect, useMemo, useState } from "react";
import { useStore } from "@/components/StoreContext";
import { addDaysIso } from "./policies";
import { blockedDaysOf, closedOnDay, limaToday, nextOpenDay, type BlockedDay } from "./blockedDays";

/**
 * Días libres de la marca vistos desde la tienda. `today` (hora de Lima) se calcula en el navegador para no fijarlo en el
 * prerender; mientras tanto es undefined y nada se bloquea. `closed` = hoy no se reciben pedidos; `reopen` = cuándo vuelve.
 */
export function useBlocked(): { list: BlockedDay[]; today: string | undefined; closed: BlockedDay | null; reopen: string | null } {
  const { storefront } = useStore();
  const list = useMemo(() => blockedDaysOf(storefront), [storefront]);
  const [today, setToday] = useState<string>();
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- valor solo del cliente
    setToday(limaToday());
  }, []);
  const closed = today ? closedOnDay(list, today) : null;
  const reopen = closed && today ? nextOpenDay(list, addDaysIso(closed.to, 1)) : null;
  return { list, today, closed, reopen };
}
