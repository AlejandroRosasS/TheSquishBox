"use client";

import { useCallback, useEffect, useState } from "react";
import { useDb } from "./DbContext";
import { useAdmin } from "./AdminContext";
import { refreshStore } from "@/app/admin/actions";
import { kickAlerts } from "@/lib/db/orders";
import { readAgenda, type Agenda, type AppointmentStatus } from "@/lib/agendas";

/** Una cita como la ve el equipo. */
export type Appt = {
  id: string;
  orderId: string | null;
  number: number | null;
  agendaId: string;
  typeName: string;
  minutes: number;
  startsAt: string;
  endsAt: string;
  status: AppointmentStatus;
  customer: { name: string; phone: string; email: string };
  product: string;
  note: string;
  marketing: boolean;
  cancelledBy: string | null;
  /** Adelanto (migración 0034): 0 = sin adelanto. */
  deposit: number;
  payStatus: "none" | "pending" | "paid" | "refunded";
  payMethod: string | null;
};

type ApptRow = {
  id: string; order_id: string | null; agenda_id: string; type_name: string; minutes: number; starts_at: string; ends_at: string; status: AppointmentStatus;
  customer: Record<string, unknown> | null; product: Record<string, unknown> | null; note: string; consent: Record<string, unknown> | null; cancelled_by: string | null;
  deposit?: number | string | null; pay_status?: string | null; pay_method?: string | null;
  orders: { number: number; party: Record<string, unknown> | null } | null;
};

const s = (v: unknown) => (typeof v === "string" ? v : "");
const toAppt = (r: ApptRow): Appt => ({
  id: r.id,
  orderId: r.order_id,
  number: r.orders?.number ?? null,
  agendaId: r.agenda_id,
  typeName: r.type_name,
  minutes: r.minutes,
  startsAt: r.starts_at,
  endsAt: r.ends_at,
  status: r.status,
  customer: { name: s(r.customer?.name), phone: s(r.customer?.phone), email: s(r.customer?.email) },
  product: s(r.product?.name),
  note: r.note ?? "",
  marketing: r.consent?.marketing === true,
  cancelledBy: r.cancelled_by,
  deposit: Number(r.deposit) || 0,
  payStatus: (["pending", "paid", "refunded"].includes(r.pay_status ?? "") ? r.pay_status : "none") as Appt["payStatus"],
  payMethod: r.pay_method ?? null,
});

/** Estado del pedido (orders.status) que acompaña a cada estado de la cita. */
const ORDER_STATUS: Record<AppointmentStatus, string> = { pending: "new", confirmed: "accepted", done: "delivered", no_show: "cancelled", cancelled: "cancelled" };
const EVENT_TEXT: Record<AppointmentStatus, string> = {
  pending: "Cita vuelta a «Por confirmar»",
  confirmed: "Cita confirmada por el equipo",
  done: "El cliente asistió a la cita",
  no_show: "El cliente no vino a la cita",
  cancelled: "Cita cancelada por el equipo",
};

export type AgendaDraft = Omit<Agenda, "id"> & { id?: string };

const toRow = (a: AgendaDraft) => ({
  name: a.name.trim(),
  description: a.description.trim(),
  local_id: a.modality === "presencial" ? a.localId : null,
  modality: a.modality,
  video_link: a.modality === "video" ? a.videoLink.trim() : "",
  hours: a.hours,
  closures: a.closures.filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.date)),
  types: a.types.map((t) => ({ id: t.id, name: t.name.trim(), minutes: t.minutes, ...(t.price ? { price: t.price } : {}), ...(t.deposit ? { deposit: t.deposit } : {}), ...(t.description?.trim() ? { description: t.description.trim() } : {}) })),
  slot_step: a.slotStep,
  buffer_min: a.bufferMin,
  notice_hours: a.noticeHours,
  days_ahead: a.daysAhead,
  auto_confirm: a.autoConfirm,
  active: a.active,
  position: a.position,
});

type Local = { agendas: Agenda[]; appts: Appt[] };

/**
 * Agendas y citas del panel. Con base: tablas agendas y appointments (migración 0033).
 * Sin base (demo): se guardan en este navegador.
 */
export function useCitas() {
  const db = useDb();
  const { bundle } = useAdmin();
  const key = `admin:${bundle.tenant.slug}:citas`;
  const [agendas, setAgendas] = useState<Agenda[] | null>(null);
  const [appts, setAppts] = useState<Appt[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const ready = db?.state.phase === "ready" ? db.state : null;

  const readLocal = useCallback((): Local => {
    try {
      return { agendas: [], appts: [], ...(JSON.parse(localStorage.getItem(key) ?? "{}") as Partial<Local>) };
    } catch {
      return { agendas: [], appts: [] };
    }
  }, [key]);
  const writeLocal = (next: Local) => {
    localStorage.setItem(key, JSON.stringify(next));
    setAgendas(next.agendas);
    setAppts(next.appts);
  };

  const load = useCallback(async () => {
    if (!db) {
      const l = readLocal();
      setAgendas(l.agendas);
      setAppts(l.appts);
      return;
    }
    if (!ready) return;
    const since = new Date(Date.now() - 45 * 86400000).toISOString();
    const cols = "id, order_id, agenda_id, type_name, minutes, starts_at, ends_at, status, customer, product, note, consent, cancelled_by, orders(number, party)";
    const appts = (extra: string) =>
      db.client.from("appointments").select(cols + extra).eq("tenant_id", ready.tenantId).gte("starts_at", since).order("starts_at").limit(1000);
    const [ag, ap0] = await Promise.all([
      db.client.from("agendas").select("*").eq("tenant_id", ready.tenantId).order("position").order("created_at"),
      appts(", deposit, pay_status, pay_method"),
    ]);
    // Sin la migración 0034 no existen las columnas del adelanto: se leen las citas sin ellas.
    const ap = ap0.error && /deposit|pay_status|pay_method/i.test(ap0.error.message) ? await appts("") : ap0;
    if (ag.error || ap.error) {
      const msg = (ag.error ?? ap.error)!.message;
      // Sin la migración 0033 las tablas no existen.
      if (/agendas|appointments|does not exist|schema cache/i.test(msg)) setMissing(true);
      else setError(msg);
      setAgendas([]);
      setAppts([]);
      return;
    }
    setAgendas((ag.data ?? []).map(readAgenda).filter((a): a is Agenda => !!a));
    setAppts(((ap.data ?? []) as unknown as ApptRow[]).map(toAppt));
  }, [db, ready, readLocal]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- carga inicial
    void load();
  }, [load]);

  /** Guarda una agenda (nueva o existente). Devuelve un mensaje de error o null. */
  const saveAgenda = async (a: AgendaDraft): Promise<string | null> => {
    if (!db) {
      const l = readLocal();
      const id = a.id ?? `demo-${Date.now().toString(36)}`;
      const next = { ...a, id } as Agenda;
      writeLocal({ ...l, agendas: a.id ? l.agendas.map((x) => (x.id === id ? next : x)) : [...l.agendas, next] });
      return null;
    }
    if (!ready) return "La marca no está cargada en la base.";
    const row = { ...toRow(a), updated_at: new Date().toISOString() };
    const r = a.id
      ? await db.client.from("agendas").update(row).eq("id", a.id).eq("tenant_id", ready.tenantId).select("id")
      : await db.client.from("agendas").insert({ ...row, tenant_id: ready.tenantId }).select("id");
    if (r.error) return r.error.message;
    if (!r.data?.length) return "No tienes permiso para cambiar esto.";
    await refreshStore();
    await load();
    return null;
  };

  const deleteAgenda = async (id: string): Promise<string | null> => {
    if (!db) {
      const l = readLocal();
      writeLocal({ ...l, agendas: l.agendas.filter((x) => x.id !== id) });
      return null;
    }
    if (!ready) return "La marca no está cargada en la base.";
    const r = await db.client.from("agendas").delete().eq("id", id).eq("tenant_id", ready.tenantId);
    if (r.error) return /foreign key|violates/i.test(r.error.message) ? "Esta agenda ya tiene citas: apágala en vez de borrarla (así se guarda el historial)." : r.error.message;
    await refreshStore();
    await load();
    return null;
  };

  /** Marca el adelanto como recibido (Yape): el pedido R- queda pagado y la base confirma la cita si la agenda confirma sola. */
  const markDepositPaid = async (ap: Appt): Promise<string | null> => {
    if (!db) {
      const l = readLocal();
      writeLocal({ ...l, appts: l.appts.map((x) => (x.id === ap.id ? { ...x, payStatus: "paid" } : x)) });
      return null;
    }
    if (!ready) return "La marca no está cargada en la base.";
    if (!ap.orderId) return "Esta cita no tiene pedido.";
    const r = await db.client.from("orders").update({ payment_status: "paid" }).eq("id", ap.orderId).eq("tenant_id", ready.tenantId).neq("payment_status", "paid").select("id");
    if (r.error) return r.error.message;
    await db.client.from("order_events").insert({ tenant_id: ready.tenantId, order_id: ap.orderId, kind: "paid", text: `Adelanto de la cita recibido${ap.payMethod === "yape" ? " por Yape" : ""} (marcado por el equipo)` });
    kickAlerts();
    await load();
    return null;
  };

  /** Cambia el estado de una cita y de su pedido (R-0000). Al confirmar o cancelar, el cliente recibe un correo. */
  const setStatus = async (ap: Appt, status: AppointmentStatus): Promise<string | null> => {
    if (!db) {
      const l = readLocal();
      writeLocal({ ...l, appts: l.appts.map((x) => (x.id === ap.id ? { ...x, status, cancelledBy: status === "cancelled" ? "equipo" : x.cancelledBy } : x)) });
      return null;
    }
    if (!ready) return "La marca no está cargada en la base.";
    const now = new Date().toISOString();
    const r = await db.client.from("appointments")
      .update({ status, updated_at: now, ...(status === "cancelled" ? { cancelled_by: "equipo" } : {}) })
      .eq("id", ap.id).eq("tenant_id", ready.tenantId).select("id, orders(party)");
    if (r.error) return r.error.message;
    if (!r.data?.length) return "No tienes permiso para cambiar esto.";
    if (ap.orderId) {
      const party = ((r.data[0] as unknown as { orders: { party: Record<string, unknown> | null } | null }).orders?.party ?? {}) as Record<string, unknown>;
      await db.client.from("orders").update({ status: ORDER_STATUS[status], party: { ...party, status } }).eq("id", ap.orderId);
      await db.client.from("order_events").insert({ tenant_id: ready.tenantId, order_id: ap.orderId, kind: "note", text: EVENT_TEXT[status] });
    }
    // Correo al cliente (confirmación o cancelación) sin esperar al cron.
    if (status === "confirmed" || status === "cancelled") kickAlerts();
    await load();
    return null;
  };

  return { agendas, appts, missing, error, demo: !db, load, saveAgenda, deleteAgenda, setStatus, markDepositPaid };
}
