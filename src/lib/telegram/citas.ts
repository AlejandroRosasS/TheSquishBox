import type { SupabaseClient } from "@supabase/supabase-js";
import { APPT_STATUS_LABEL, addDays, fmtDay, fmtMinutes, fmtTime, limaDate, limaMs, limaTime, type AppointmentStatus } from "@/lib/agendas";
import { DAYS } from "@/lib/locales";
import { partyCode } from "@/lib/db/orders";

/**
 * /citas en el bot de la marca: las citas de un día.
 * /citas (hoy) · /citas mañana · /citas lunes (el próximo, hoy incluido) · /citas 15/12 · /citas 15/12/2026 · /citas 2026-12-15.
 * Las que están por confirmar traen un botón «Confirmar»; el correo al cliente sale con el cron de alertas.
 */

const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").trim();

/** Texto del comando → fecha AAAA-MM-DD (hora de Lima). null = no se entendió. */
export function parseDay(arg: string, now: number = Date.now()): string | null {
  const today = limaDate(now);
  const a = norm(arg);
  if (!a || a === "hoy") return today;
  if (a === "manana") return addDays(today, 1);
  if (a === "pasado manana" || a === "pasado") return addDays(today, 2);
  if (a === "ayer") return addDays(today, -1);
  const day = DAYS.find((d) => norm(d.label) === a || norm(d.short) === a);
  if (day) {
    for (let i = 0; i < 7; i++) {
      const d = addDays(today, i);
      const key = (["sun", "mon", "tue", "wed", "thu", "fri", "sat"] as const)[new Date(`${d}T12:00:00Z`).getUTCDay()];
      if (key === day.key) return d;
    }
  }
  const iso = a.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  const dmy = a.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  let y: number, m: number, d: number;
  if (iso) [y, m, d] = [Number(iso[1]), Number(iso[2]), Number(iso[3])];
  else if (dmy) {
    d = Number(dmy[1]);
    m = Number(dmy[2]);
    y = dmy[3] ? Number(dmy[3].length === 2 ? `20${dmy[3]}` : dmy[3]) : Number(today.slice(0, 4));
    // Sin año y ya pasó hace más de 2 meses: es del año siguiente (en diciembre, «/citas 5/1» es enero).
    if (!dmy[3]) {
      const guess = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
      if (guess < addDays(today, -60)) y += 1;
    }
  } else return null;
  const out = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const back = new Date(`${out}T12:00:00Z`);
  return Number.isNaN(back.getTime()) || back.getUTCDate() !== d ? null : out;
}

type Row = {
  id: string; status: AppointmentStatus; type_name: string; minutes: number; starts_at: string; note: string;
  customer: { name?: string; phone?: string } | null; product: { name?: string } | null;
  agendas: { name: string } | null; orders: { number: number } | null;
};

/** Mensaje con las citas del día y botones para confirmar las pendientes. */
export async function citasMessage(db: SupabaseClient, tenant: { id: string; name: string }, date: string): Promise<{ text: string; buttons: { text: string; callback_data: string }[][] }> {
  const from = new Date(limaMs(date, "00:00")).toISOString();
  const to = new Date(limaMs(addDays(date, 1), "00:00")).toISOString();
  const { data, error } = await db
    .from("appointments")
    .select("id, status, type_name, minutes, starts_at, note, customer, product, agendas(name), orders(number)")
    .eq("tenant_id", tenant.id)
    .gte("starts_at", from)
    .lt("starts_at", to)
    .order("starts_at");
  const title = `📅 Citas del ${fmtDay(date)}`;
  if (error) return { text: `${title}\n\nTodavía no están activadas las citas en esta tienda.`, buttons: [] };
  const rows = (data ?? []) as unknown as Row[];
  const live = rows.filter((r) => r.status !== "cancelled");
  const cancelled = rows.length - live.length;
  if (!live.length) return { text: `${title}\n\nNo hay citas ese día.${cancelled ? ` (${cancelled} ${cancelled === 1 ? "cancelada" : "canceladas"})` : ""}\n\nOtro día: /citas mañana, /citas viernes o /citas 15/12.`, buttons: [] };
  const many = new Set(live.map((r) => r.agendas?.name)).size > 1;
  const lines = [`${title} · ${live.length}`, ""];
  for (const r of live) {
    const code = r.orders ? partyCode(r.orders.number, { kind: "appointment" }) : "";
    const flag = r.status === "pending" ? "⏳ " : r.status === "confirmed" ? "" : r.status === "done" ? "✅ " : "❌ ";
    lines.push(
      `${flag}${fmtTime(limaTime(Date.parse(r.starts_at)))} · ${r.customer?.name ?? ""} · ${r.type_name} (${fmtMinutes(r.minutes)})`,
      [r.status !== "confirmed" ? APPT_STATUS_LABEL[r.status] : "", many ? r.agendas?.name ?? "" : "", r.product?.name ?? "", r.customer?.phone ?? "", code].filter(Boolean).join(" · "),
      ...(r.note ? [`«${r.note.replace(/\s+/g, " ").slice(0, 140)}»`] : []),
      "",
    );
  }
  if (cancelled) lines.push(`Canceladas: ${cancelled}`);
  const pending = live.filter((r) => r.status === "pending" && Date.parse(r.starts_at) > Date.now());
  if (pending.length) lines.push("⏳ = por confirmar. Confírmala aquí o en el panel (Citas).");
  return {
    text: lines.join("\n").trim(),
    buttons: pending.slice(0, 8).map((r) => [{ text: `Confirmar ${fmtTime(limaTime(Date.parse(r.starts_at)))} · ${(r.customer?.name ?? "").split(" ")[0]}`, callback_data: `ap:c:${r.id}` }]),
  };
}

/** Botón «Confirmar» de /citas. Solo citas de la marca de este chat. Devuelve el texto para el aviso de Telegram. */
export async function confirmFromBot(db: SupabaseClient, tenantId: string, id: string): Promise<string> {
  const { data: ap } = await db.from("appointments").select("id, status, starts_at, order_id, customer").eq("id", id).eq("tenant_id", tenantId).maybeSingle();
  if (!ap) return "No encontré esa cita.";
  if (ap.status !== "pending") return `Esa cita ya está «${APPT_STATUS_LABEL[ap.status as AppointmentStatus]}».`;
  if (Date.parse(ap.starts_at as string) <= Date.now()) return "Esa cita ya pasó.";
  await db.from("appointments").update({ status: "confirmed", updated_at: new Date().toISOString() }).eq("id", id);
  if (ap.order_id) {
    const { data: o } = await db.from("orders").select("party").eq("id", ap.order_id).maybeSingle();
    await db.from("orders").update({ status: "accepted", party: { ...((o?.party as Record<string, unknown>) ?? {}), status: "confirmed" } }).eq("id", ap.order_id);
    await db.from("order_events").insert({ tenant_id: tenantId, order_id: ap.order_id, kind: "note", text: "Cita confirmada desde Telegram" });
  }
  const name = ((ap.customer as { name?: string } | null)?.name ?? "").split(" ")[0];
  return `Confirmada${name ? `: ${name}` : ""}. Le llega el correo en un minuto.`;
}
