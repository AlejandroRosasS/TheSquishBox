import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTenantBundle } from "@/lib/tenant";
import { CITAS_ADMIN_ROUTE, MODALITY_LABEL, icsCalendar, type Modality } from "@/lib/agendas";
import { fullAddress, publicLocales } from "@/lib/locales";
import { partyCode } from "@/lib/db/orders";

/**
 * Calendario de citas para suscribirse desde Google Calendar (u otro): /api/citas/calendario/<marca>/<firma>.
 * La firma es un HMAC del id de la marca con la clave del servidor: quien tiene el link ve las citas, nadie
 * puede adivinarlo. Sin migración ni conexión con Google (Google lo vuelve a leer cada pocas horas).
 */
const SECRET = () => process.env.CALENDAR_FEED_SECRET || process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || "";

export const feedSig = (tenantId: string) => createHmac("sha256", SECRET()).update(`citas-ics:${tenantId}`).digest("hex").slice(0, 32);
export const feedPath = (tenantId: string) => `/api/citas/calendario/${tenantId}/${feedSig(tenantId)}.ics`;
export const feedReady = () => Boolean(SECRET());

type Row = {
  id: string; status: string; type_name: string; starts_at: string; ends_at: string; note: string;
  customer: { name?: string; phone?: string; email?: string } | null; product: { name?: string } | null;
  agendas: { name: string; modality: string; local_id: string | null; video_link: string } | null; orders: { number: number } | null;
};

export async function calendarFeed(db: SupabaseClient, tenantId: string, origin: string): Promise<string> {
  const bundle = await getTenantBundle();
  const from = new Date(Date.now() - 60 * 86_400_000).toISOString();
  const { data } = await db
    .from("appointments")
    .select("id, status, type_name, starts_at, ends_at, note, customer, product, agendas(name, modality, local_id, video_link), orders(number)")
    .eq("tenant_id", tenantId)
    .in("status", ["pending", "confirmed", "done"])
    .gte("starts_at", from)
    .order("starts_at")
    .limit(2000);
  const rows = (data ?? []) as unknown as Row[];
  const locales = publicLocales(bundle.tenant);
  const many = new Set(rows.map((r) => r.agendas?.name)).size > 1;
  return icsCalendar(`Citas · ${bundle.tenant.name}`, rows.map((r) => {
    const ag = r.agendas;
    const local = ag?.local_id ? locales.find((l) => l.id === ag.local_id) : undefined;
    const code = r.orders ? partyCode(r.orders.number, { kind: "appointment" }) : "";
    const who = r.customer?.name ?? "Cliente";
    return {
      uid: `${r.id}@citas`,
      start: r.starts_at,
      end: r.ends_at,
      title: `${r.status === "pending" ? "Por confirmar: " : ""}${who} · ${r.type_name || "Cita"}${many && ag ? ` (${ag.name})` : ""}`,
      tentative: r.status === "pending",
      location: ag?.modality === "presencial" ? (local ? `${local.name}, ${fullAddress(local)}` : "") : ag?.modality === "video" ? ag.video_link || MODALITY_LABEL.video : MODALITY_LABEL[(ag?.modality ?? "llamada") as Modality],
      description: [code, r.customer?.phone, r.customer?.email, r.product?.name ? `Sobre: ${r.product.name}` : "", r.note ? `«${r.note}»` : "", `Panel: ${origin}${CITAS_ADMIN_ROUTE}`].filter(Boolean).join("\n"),
    };
  }));
}
