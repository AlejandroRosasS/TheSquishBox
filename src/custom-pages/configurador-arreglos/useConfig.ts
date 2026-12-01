"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { dataKey, usePersisted } from "@/lib/admin/storage";
import { useAdmin } from "@/components/admin/AdminContext";
import { useDb } from "@/components/admin/DbContext";
import { refreshStore } from "@/app/admin/actions";
import { moduleByKey } from "@/lib/customPages";
import { MODULE_KEY, normalizeConfig, type ArrangementConfig, type ArrangementPublic } from "./config";

type State = { config: ArrangementConfig; hydrated: boolean; save: (next: ArrangementConfig, pub: ArrangementPublic) => Promise<boolean> };

/**
 * Configuración privada del configurador. Con Supabase: site_docs kind 'settings' (published, solo el equipo),
 * bajo `customPages["configurador-arreglos"]`; al guardar se relee el documento y solo se cambia esa clave.
 * Al guardar también se publica la versión SIN costos para la tienda (documento 'tenant', customPages[...].data).
 * En modo demo, en el navegador.
 */
export function useArrangementConfig(): State {
  const { bundle, toast } = useAdmin();
  const db = useDb();
  const [local, setLocal, localHydrated] = usePersisted<unknown>(dataKey(bundle.tenant.slug, MODULE_KEY), null);
  const ready = db?.state.phase === "ready" ? db.state : null;
  const tenantId = ready?.tenantId;
  const client = db?.client;
  const [remote, setRemote] = useState<ArrangementConfig | null>(null);
  const localConfig = useMemo(() => normalizeConfig(local), [local]);

  useEffect(() => {
    if (!client || !tenantId) return;
    let alive = true;
    void client
      .from("site_docs")
      .select("body")
      .eq("tenant_id", tenantId)
      .eq("kind", "settings")
      .eq("stage", "published")
      .maybeSingle()
      .then(({ data, error }) => {
        if (!alive) return;
        if (error) toast(`No se pudo leer el configurador: ${error.message}`);
        const pages = (data?.body as { customPages?: Record<string, unknown> } | null)?.customPages;
        setRemote(normalizeConfig(pages?.[MODULE_KEY]));
      });
    return () => {
      alive = false;
    };
  }, [client, tenantId, toast]);

  const save = useCallback(
    async (next: ArrangementConfig, pub: ArrangementPublic) => {
      if (!db) {
        setLocal(next);
        return true;
      }
      if (!client || !tenantId) return false;
      const cur = await client.from("site_docs").select("body").eq("tenant_id", tenantId).eq("kind", "settings").eq("stage", "published").maybeSingle();
      if (cur.error) {
        toast(`No se guardó: ${cur.error.message}`);
        return false;
      }
      const prev = (cur.data?.body as Record<string, unknown> | null) ?? {};
      const pages = (prev.customPages && typeof prev.customPages === "object" ? prev.customPages : {}) as Record<string, unknown>;
      const body = { ...prev, customPages: { ...pages, [MODULE_KEY]: next } };
      const { error } = await client
        .from("site_docs")
        .upsert({ tenant_id: tenantId, kind: "settings", stage: "published", body, updated_at: new Date().toISOString(), updated_by: ready?.user.id });
      if (error) {
        toast(`No se guardó: ${error.message}`);
        return false;
      }
      // Lo que ve el cliente: bandas, insumos con precio de venta y paletas. Sin costos.
      const t = await client.from("site_docs").select("body").eq("tenant_id", tenantId).eq("kind", "tenant").eq("stage", "published").maybeSingle();
      const tBody = t.data?.body as Record<string, unknown> | null;
      if (t.error || !tBody) {
        toast(`Se guardó, pero no se pudo publicar en la tienda${t.error ? `: ${t.error.message}` : ""}`);
        setRemote(next);
        return false;
      }
      const mod = moduleByKey(MODULE_KEY);
      const cps = (tBody.customPages && typeof tBody.customPages === "object" ? tBody.customPages : {}) as Record<string, Record<string, unknown>>;
      const entry = cps[MODULE_KEY] ?? { enabled: false, label: mod?.defaultLabel ?? "", path: mod?.defaultPath ?? "" };
      const { data: done, error: e2 } = await client
        .from("site_docs")
        .update({ body: { ...tBody, customPages: { ...cps, [MODULE_KEY]: { ...entry, data: pub } } }, updated_at: new Date().toISOString() })
        .eq("tenant_id", tenantId).eq("kind", "tenant").eq("stage", "published").select("tenant_id");
      setRemote(next);
      if (e2 || !done?.length) {
        toast(`Se guardó, pero no se pudo publicar en la tienda${e2 ? `: ${e2.message}` : " (solo los gestores de la marca pueden)"}`);
        return false;
      }
      await refreshStore();
      return true;
    },
    [db, client, tenantId, ready?.user.id, setLocal, toast],
  );

  if (db) return { config: remote ?? normalizeConfig(null), hydrated: !!remote, save };
  return { config: localConfig, hydrated: localHydrated, save };
}
