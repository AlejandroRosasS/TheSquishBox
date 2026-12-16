"use client";

import { useCallback, useEffect, useState } from "react";
import { useAdmin } from "./AdminContext";
import { useDb } from "./DbContext";
import { crmAccessFrom, customersFrom, type CrmAccess, type Customer } from "@/lib/crm";

export type CrmSettings = { message: string; coupon: string; reminderDays: number | null };

/** Qué abre el plan de la marca en Clientes (función crm_access). null = cargando o sin base. */
export function useCrmAccess(): { access: CrmAccess | null; state: "loading" | "ready" | "missing" | "demo" } {
  const { bundle } = useAdmin();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const slug = bundle.tenant.slug;
  const [access, setAccess] = useState<CrmAccess | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "missing" | "demo">(db ? "loading" : "demo");
  useEffect(() => {
    if (!client) return;
    let live = true;
    client.rpc("crm_access", { tenant_slug: slug }).then(({ data, error }) => {
      if (!live) return;
      if (error || !data) return setState("missing");
      setAccess(crmAccessFrom(data));
      setState("ready");
    });
    return () => {
      live = false;
    };
  }, [client, slug]);
  return { access, state };
}

/** Lista de clientes, ajustes de la marca y cambios por cliente (crm_contacts). */
export function useCustomers(enabled: boolean) {
  const { bundle, toast } = useAdmin();
  const db = useDb();
  const ready = db?.state.phase === "ready" ? db.state : null;
  const client = ready ? db!.client : null;
  const tenantId = ready?.tenantId ?? null;
  const slug = bundle.tenant.slug;
  const [list, setList] = useState<Customer[]>([]);
  const [settings, setSettings] = useState<CrmSettings>({ message: "", coupon: "", reminderDays: null });
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!client || !tenantId || !enabled) return;
    const [c, s] = await Promise.all([
      client.rpc("crm_customers", { tenant_slug: slug }),
      client.from("crm_settings").select("message, coupon, reminder_days").eq("tenant_id", tenantId).maybeSingle(),
    ]);
    if (c.error) setError(/crm_plan/.test(c.error.message) ? "plan" : c.error.message);
    else {
      setList(customersFrom(c.data));
      setError(null);
    }
    if (s.data) setSettings({ message: String(s.data.message ?? ""), coupon: String(s.data.coupon ?? ""), reminderDays: s.data.reminder_days == null ? null : Number(s.data.reminder_days) });
    setLoaded(true);
  }, [client, tenantId, slug, enabled]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 0);
    return () => clearTimeout(t);
  }, [load]);

  /** Guarda solo las columnas que se pasan (no pisa el nombre que vino de sus pedidos). */
  const patch = useCallback(
    async (phone: string, p: Partial<{ name: string | null; email: string | null; source: "manual" | "import"; consent_at: string | null; opt_out_at: string | null; contacted_at: string | null; note: string | null }>, done?: string) => {
      if (!client || !tenantId) return false;
      const { error: e } = await client.from("crm_contacts").upsert({ tenant_id: tenantId, phone, ...p, updated_at: new Date().toISOString() });
      if (e) {
        toast(`No se pudo guardar: ${e.message}`);
        return false;
      }
      setList((l) => {
        const has = l.some((c) => c.phone === phone);
        const apply = (c: Customer): Customer => ({
          ...c,
          ...(p.name !== undefined ? { name: p.name ?? c.name } : {}),
          ...(p.email !== undefined ? { email: p.email ?? c.email } : {}),
          ...(p.consent_at !== undefined ? { consentAt: p.consent_at } : {}),
          ...(p.opt_out_at !== undefined ? { optOutAt: p.opt_out_at } : {}),
          ...(p.contacted_at !== undefined ? { contactedAt: p.contacted_at } : {}),
          ...(p.note !== undefined ? { note: p.note } : {}),
          ...(p.source ? { source: p.source } : {}),
        });
        if (has) return l.map((c) => (c.phone === phone ? apply(c) : c));
        const blank: Customer = { phone, name: null, email: null, orders: 0, spent: 0, firstAt: null, lastAt: null, products: [], webConsentAt: null, consentAt: null, optOutAt: null, contactedAt: null, note: null, source: null };
        return [apply(blank), ...l];
      });
      if (done) toast(done);
      return true;
    },
    [client, tenantId, toast],
  );

  /** Varias filas de una vez (pegar una lista). No pisa clientes que ya existen salvo nombre y correo vacíos. */
  const importRows = useCallback(
    async (rows: { name: string; phone: string; email: string }[], consent: boolean) => {
      if (!client || !tenantId || !rows.length) return 0;
      const now = new Date().toISOString();
      const known = new Set(list.map((c) => c.phone));
      const fresh = [...new Map(rows.filter((r) => !known.has(r.phone)).map((r) => [r.phone, r])).values()];
      if (!fresh.length) return 0;
      const { error: e } = await client.from("crm_contacts").insert(
        fresh.map((r) => ({ tenant_id: tenantId, phone: r.phone, name: r.name || null, email: r.email || null, source: "import", consent_at: consent ? now : null, updated_at: now })),
      );
      if (e) {
        toast(`No se pudo importar: ${e.message}`);
        return -1;
      }
      await load();
      return fresh.length;
    },
    [client, tenantId, list, load, toast],
  );

  const saveSettings = useCallback(
    async (next: CrmSettings) => {
      if (!client || !tenantId) return false;
      const { error: e } = await client.from("crm_settings").upsert({ tenant_id: tenantId, message: next.message.trim() || null, coupon: next.coupon.trim() || null, reminder_days: next.reminderDays, updated_at: new Date().toISOString() });
      if (e) {
        toast(`No se pudo guardar: ${e.message}`);
        return false;
      }
      setSettings(next);
      toast("Mensaje y recordatorio guardados");
      return true;
    },
    [client, tenantId, toast],
  );

  return { list, settings, loaded: loaded || !client, error, patch, importRows, saveSettings, reload: load };
}
