import { serviceClient } from "@/lib/db/service";
import type { Brand } from "./data";

/** Costos de la plataforma y cuánto cuesta servir cada marca. Solo servidor, después de shopinAccess() = ok. */

export type CostSplit = "shared" | "per_brand" | "per_whatsapp" | "per_email";
export type Cost = { id: number; label: string; amount: number; currency: "PEN" | "USD"; split: CostSplit };

export const SPLIT_LABEL: Record<CostSplit, string> = {
  shared: "Fijo del mes, repartido entre marcas",
  per_brand: "Por cada marca al mes",
  per_whatsapp: "Por cada WhatsApp enviado",
  per_email: "Por cada correo enviado",
};

export type CostsState = { ready: true; costs: Cost[]; usdPen: number | null } | { ready: false };

/** Sin la migración 0024 devuelve ready: false (la pantalla avisa en vez de romperse). */
export async function loadCosts(): Promise<CostsState> {
  const db = serviceClient();
  const [costs, rate] = await Promise.all([
    db.from("platform_costs").select("id, label, amount, currency, split").order("id"),
    db.from("platform_settings").select("value").eq("key", "usd_pen").maybeSingle(),
  ]);
  if (costs.error) return { ready: false };
  const usd = Number(rate.data?.value);
  return {
    ready: true,
    costs: (costs.data ?? []).map((c) => ({ ...c, amount: Number(c.amount) }) as Cost),
    usdPen: Number.isFinite(usd) && usd > 0 ? usd : null,
  };
}

export type Usage = { whatsapp: number; email: number };

/** Avisos enviados en los últimos 30 días por marca (lo que cobra WhatsApp y el servicio de correo). */
export async function usage30(): Promise<Map<string, Usage>> {
  const since = new Date(Date.now() - 30 * 86_400_000).toISOString();
  const { data } = await serviceClient().from("alert_outbox").select("tenant_id, channel").eq("status", "sent").gte("created_at", since);
  const out = new Map<string, Usage>();
  for (const r of data ?? []) {
    const u = out.get(r.tenant_id) ?? { whatsapp: 0, email: 0 };
    if (r.channel === "whatsapp") u.whatsapp += 1;
    else if (r.channel === "email") u.email += 1;
    out.set(r.tenant_id, u);
  }
  return out;
}

export type BrandCost = {
  total: number;
  lines: { label: string; amount: number }[];
  usage: Usage;
  /** Hay costos en dólares y falta el tipo de cambio: el total no los incluye. */
  missingRate: boolean;
};

/** Reparte los costos: los fijos entre las marcas que no están de baja; los demás según uso. Todo en soles, por mes. */
export function costByBrand(brands: Brand[], state: Extract<CostsState, { ready: true }>, usage: Map<string, Usage>): Map<string, BrandCost> {
  const live = brands.filter((b) => b.status !== "closed");
  const out = new Map<string, BrandCost>();
  for (const b of brands) {
    const u = usage.get(b.id) ?? { whatsapp: 0, email: 0 };
    const lines: BrandCost["lines"] = [];
    let missingRate = false;
    if (b.status !== "closed") {
      for (const c of state.costs) {
        const pen = c.currency === "USD" ? (state.usdPen ? c.amount * state.usdPen : null) : c.amount;
        if (pen == null) {
          missingRate = true;
          continue;
        }
        const amount =
          c.split === "shared" ? pen / Math.max(1, live.length) : c.split === "per_brand" ? pen : c.split === "per_whatsapp" ? pen * u.whatsapp : pen * u.email;
        if (amount > 0) lines.push({ label: c.label, amount });
      }
    }
    out.set(b.id, { total: lines.reduce((t, l) => t + l.amount, 0), lines, usage: u, missingRate });
  }
  return out;
}

