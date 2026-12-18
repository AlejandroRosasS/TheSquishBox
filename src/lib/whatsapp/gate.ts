import { inDemo } from "@/lib/demo";
import type { SupabaseClient } from "@supabase/supabase-js";
import { emailOwners } from "@/lib/team/owners";
import { sendAlert } from "@/lib/alerts/channels";
import { readConfig } from "@/lib/alerts/server";
import { fmtDate } from "@/lib/billing/server";
import { waLeft } from "./config";
import { waConfig, waStatus } from "./server";

/**
 * Freno de WhatsApp en la cola de avisos: WhatsApp solo sale si la marca tiene un paquete activo y le quedan avisos
 * (los del mes más el exceso que permite su tope). Nunca viene incluido en un plan.
 * Los pedidos nunca se pierden: siguen en Pedidos y Telegram y correo avisan igual.
 */
export type WaGate = {
  /** Avisos que todavía pueden salir este mes. */
  remaining: number;
  /** Por qué no sale (null = sí sale). */
  reason: string | null;
  /** Se acabó el paquete del mes (para el aviso único a la marca). */
  exhausted: boolean;
  periodStart: string | null;
  paidUntil: string | null;
  messages: number;
  canOverage: boolean;
};

export async function loadWaGate(db: SupabaseClient, tenantId: string): Promise<WaGate> {
  const cfg = await waConfig(db);
  const { ready, status: s } = await waStatus(db, tenantId, cfg);
  const base = { periodStart: s.periodStart, paidUntil: s.paidUntil, messages: s.messages, canOverage: s.overageMode !== "continue" && !s.included, exhausted: false };
  if (!ready) return { ...base, remaining: 0, reason: "falta la migración 0049 de paquetes de WhatsApp" };
  // Marca en demo: cada aviso por WhatsApp cuesta (Meta), así que no sale ninguno.
  if (await inDemo(db, tenantId)) return { ...base, remaining: 0, reason: "la tienda está en demo: sin avisos por WhatsApp" };
  if (!s.orderId) return { ...base, remaining: 0, reason: "la marca no tiene un paquete de avisos por WhatsApp" };
  if (!s.active) return { ...base, remaining: 0, reason: "el paquete de WhatsApp está en pausa por falta de pago" };
  const left = waLeft(s);
  if (left <= 0) return { ...base, remaining: 0, exhausted: true, reason: `se acabaron los ${s.messages + s.overageMessages} avisos por WhatsApp de este mes` };
  return { ...base, remaining: left, reason: null };
}

/**
 * Aviso único por mes de paquete cuando se acaban los avisos de WhatsApp: por Telegram (solo la propia marca, que
 * es la que tiene su bot) y si no, por correo a los dueños. Usa plan_notices (kind 'wa_out') para no repetirse.
 */
export async function waOutNotice(db: SupabaseClient, tenantId: string, brand: string, origin: string, g: WaGate, own: boolean) {
  if (!g.exhausted || !g.periodStart) return;
  const { data: claimed, error } = await db.from("plan_notices").insert({ tenant_id: tenantId, kind: "wa_out", period: g.periodStart }).select("id").maybeSingle();
  if (error || !claimed) return;
  const url = `${origin}/admin/notificaciones#whatsapp`;
  const title = "Se acabaron tus avisos por WhatsApp de este mes";
  const lines = [
    `Usaste todos los avisos de tu paquete de WhatsApp. Desde ahora los avisos ya no salen por WhatsApp${g.paidUntil ? ` hasta el ${fmtDate(g.paidUntil)}, cuando se renueva` : ""}.`,
    "Telegram y correo siguen avisando, y tus pedidos siguen entrando a Pedidos en el admin.",
    g.canOverage ? "Para no quedarte sin WhatsApp: sube de paquete o activa el exceso con un tope en Notificaciones." : "Si quieres más avisos, sube de paquete o sube tu tope de exceso en Notificaciones.",
  ];
  const sent: string[] = [];
  const errors: string[] = [];
  if (own) {
    const cfg = await readConfig(db, tenantId);
    for (const r of cfg.channels.telegram.on ? cfg.channels.telegram.recipients : []) {
      const res = await sendAlert("telegram", r.to, { title, lines, oneLine: title, url }, brand);
      if (res.ok) sent.push(r.label || r.to);
      else errors.push(`${r.label || r.to}: ${res.error}`);
    }
  }
  let err = errors.join(" · ") || null;
  if (!sent.length) {
    const m = await emailOwners(db, tenantId, brand, `wa-out-${tenantId}-${g.periodStart}`, title, lines, url, "Ver mis avisos");
    sent.push(...m.to);
    err = [err, m.error].filter(Boolean).join(" · ") || null;
  }
  await db.from("plan_notices").update({ sent_to: sent, ok: !err, error: err }).eq("id", claimed.id);
}
