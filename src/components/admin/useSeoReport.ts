"use client";

import { useCallback, useEffect, useState } from "react";
import { useAdmin } from "./AdminContext";
import { useDb } from "./DbContext";
import { reportFrom, type SeoReport } from "@/lib/seo/report";

export type SeoReportState = { report: SeoReport | null; state: "loading" | "ok" | "missing" | "nodb"; reload: () => void };

/** Informe de Google Search Console de la marca (función seo_report). «missing» = falta la migración 0037. */
export function useSeoReport(days: number): SeoReportState {
  const { bundle } = useAdmin();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const slug = bundle.tenant.slug;
  const [report, setReport] = useState<SeoReport | null>(null);
  const [state, setState] = useState<"loading" | "ok" | "missing">("loading");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!client) return;
    let live = true;
    client.rpc("seo_report", { tenant_slug: slug, n_days: days }).then(({ data, error }) => {
      if (!live) return;
      const r = error ? null : reportFrom(data);
      if (error) console.warn("[seo] seo_report:", error.message);
      setReport(r);
      setState(r ? "ok" : "missing");
    });
    return () => {
      live = false;
    };
  }, [client, slug, days, tick]);
  const reload = useCallback(() => setTick((t) => t + 1), []);
  if (!db) return { report: null, state: "nodb", reload };
  return { report, state, reload };
}
