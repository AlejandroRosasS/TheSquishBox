"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useAdmin } from "./AdminContext";
import { useDb } from "./DbContext";
import { accessFrom, FULL_ACCESS, type SeoAccess } from "@/lib/seo/access";
import type { Gate } from "@/components/seo/SeoReport";

/** Qué ve esta marca en Inteligencia SEO según su plan (función seo_access; sin la migración 0043 se ve todo). */
export function useSeoAccess(): SeoAccess | null {
  const { bundle } = useAdmin();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const slug = bundle.tenant.slug;
  const [access, setAccess] = useState<SeoAccess | null>(null);
  useEffect(() => {
    if (!client) return;
    let live = true;
    client.rpc("seo_access", { tenant_slug: slug }).then(({ data, error }) => {
      if (!live) return;
      setAccess(error || !data ? FULL_ACCESS : accessFrom(data));
    });
    return () => {
      live = false;
    };
  }, [client, slug]);
  if (!db) return FULL_ACCESS;
  return access;
}

/** Botón para subir de plan (lleva a Ajustes › Suscripción, donde se paga con tarjeta). */
export function UpsellButton({ label = "Pasar a Pro" }: { label?: string }) {
  return <Link className="a-btn primary sm" href="/admin/ajustes#suscripcion">{label}</Link>;
}

/** Candados del plan para los informes (null = se ve todo). */
export function gateOf(a: SeoAccess | null): Gate | undefined {
  if (!a || a.effective !== "free") return undefined;
  return { can: a.can, upsell: <UpsellButton /> };
}

export type RecoStatus = "done" | "dismissed";

/** Estado de las recomendaciones (Hecho / Descartar). Sin fila = pendiente. */
export function useSeoRecos() {
  const db = useDb();
  const ready = db?.state.phase === "ready" ? db.state : null;
  const client = ready ? db!.client : null;
  const tenantId = ready?.tenantId ?? null;
  const [map, setMap] = useState<Map<string, RecoStatus>>(new Map());
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    if (!client || !tenantId) return;
    let live = true;
    client
      .from("seo_recos")
      .select("key, status")
      .eq("tenant_id", tenantId)
      .then(({ data }) => {
        if (!live) return;
        setMap(new Map(((data ?? []) as { key: string; status: RecoStatus }[]).map((r) => [r.key, r.status])));
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [client, tenantId]);

  const set = useCallback(
    async (key: string, status: RecoStatus | null): Promise<string | null> => {
      if (!client || !tenantId) return "Sin conexión a la base de datos.";
      const { error } = status
        ? await client.from("seo_recos").upsert({ tenant_id: tenantId, key, status, updated_at: new Date().toISOString() })
        : await client.from("seo_recos").delete().eq("tenant_id", tenantId).eq("key", key);
      if (error) return error.message;
      setMap((m) => {
        const n = new Map(m);
        if (status) n.set(key, status);
        else n.delete(key);
        return n;
      });
      return null;
    },
    [client, tenantId],
  );
  return { status: map, loaded: loaded || !client, set };
}
