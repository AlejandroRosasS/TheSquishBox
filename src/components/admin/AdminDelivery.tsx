"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { dataKey, usePersisted } from "@/lib/admin/storage";
import { costsFrom, couriersFrom, ratesFrom, zoneDaysFrom, zonesFrom, type DeliveryZone, type ZoneDays } from "@/lib/delivery";
import type { Storefront } from "@/lib/types";
import { blockedDaysOf, type BlockedDay } from "@/lib/blockedDays";
import { scheduleOf, type Schedule } from "@/lib/schedule";
import { policiesOf, type Policies } from "@/lib/policies";
import { useAdmin } from "./AdminContext";
import { useDb } from "./DbContext";

export type DeliveryState = { zones: DeliveryZone[] | null; save: (next: DeliveryZone[]) => Promise<boolean> };

type SfDoc = Storefront & Record<string, unknown>;
const withRates = (doc: SfDoc, rates: Record<string, number | null>, couriers: Record<string, string>, days: Record<string, ZoneDays>): SfDoc => {
  const keep = doc.checkout.defaultDistrict in rates ? doc.checkout.defaultDistrict : (Object.keys(rates)[0] ?? "");
  return { ...doc, checkout: { ...doc.checkout, deliveryRates: rates, deliveryCouriers: couriers, deliveryDays: days, defaultDistrict: keep } };
};

/**
 * Tarifas de delivery de la marca. Con Supabase:
 * - la lista del admin (precio fijo, a coordinar, costo, activo) va en site_docs kind 'settings' (`deliveryZones`);
 * - las tarifas activas van a `settings.deliveryRates` (las usa place_order para cobrar)
 *   y a `storefront.checkout.deliveryRates` publicado y borrador (las muestra el checkout).
 * En modo demo, en el navegador.
 */
export function useDeliveryZones(): DeliveryState {
  const { bundle, demo, toast } = useAdmin();
  const db = useDb();
  const fallback = useMemo(() => zonesFrom(null, bundle.storefront.checkout.deliveryRates, demo.deliveryCosts, bundle.storefront.checkout.deliveryCouriers, bundle.storefront.checkout.deliveryDays), [bundle.storefront, demo]);
  const [local, setLocal, localHydrated] = usePersisted<DeliveryZone[] | null>(dataKey(bundle.tenant.slug, "delivery-zones"), null);
  const ready = db?.state.phase === "ready" ? db.state : null;
  const tenantId = ready?.tenantId;
  const client = db?.client;
  const [remote, setRemote] = useState<DeliveryZone[] | null>(null);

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
        if (error) toast(`No se pudieron leer las tarifas: ${error.message}`);
        const body = (data?.body as { deliveryZones?: unknown; deliveryCosts?: Record<string, number> } | null) ?? {};
        setRemote(zonesFrom(body.deliveryZones, bundle.storefront.checkout.deliveryRates, body.deliveryCosts ?? {}, bundle.storefront.checkout.deliveryCouriers, bundle.storefront.checkout.deliveryDays));
      });
    return () => {
      alive = false;
    };
  }, [client, tenantId, toast, bundle.storefront]);

  const save = useCallback(
    async (next: DeliveryZone[]) => {
      if (!db) {
        setLocal(next);
        return true;
      }
      if (!client || !ready) return false;
      const rates = ratesFrom(next);
      const couriers = couriersFrom(next);
      const days = zoneDaysFrom(next);
      const cur = await client.from("site_docs").select("body").eq("tenant_id", ready.tenantId).eq("kind", "settings").eq("stage", "published").maybeSingle();
      if (cur.error) {
        toast(`No se guardó: ${cur.error.message}`);
        return false;
      }
      const body: Record<string, unknown> = { ...((cur.data?.body as Record<string, unknown> | null) ?? {}), deliveryZones: next, deliveryRates: rates, deliveryCosts: costsFrom(next) };
      delete body.deliveryRatesAreExample;
      const { error } = await client
        .from("site_docs")
        .upsert({ tenant_id: ready.tenantId, kind: "settings", stage: "published", body, updated_at: new Date().toISOString(), updated_by: ready.user.id });
      if (error) {
        toast(`No se guardó: ${error.message}`);
        return false;
      }
      // La tienda: publicado y, si hay un borrador de Textos, también ahí (para que al publicar Textos no vuelvan las tarifas viejas).
      const texts = ready.docs.texts;
      const pub = texts?.published as SfDoc | null | undefined;
      if (pub?.checkout) {
        const draft = texts?.draft as SfDoc | null | undefined;
        try {
          await db.setDoc("texts", { ...texts!, published: withRates(pub, rates, couriers, days), draft: draft?.checkout ? withRates(draft, rates, couriers, days) : (draft ?? null) });
        } catch (e) {
          toast(`Se guardó para los pedidos, pero no en la tienda: ${e instanceof Error ? e.message : String(e)}`);
          setRemote(next);
          return false;
        }
      }
      setRemote(next);
      return true;
    },
    [db, client, ready, setLocal, toast],
  );

  if (db) return { zones: remote, save };
  return { zones: localHydrated ? (local ?? fallback) : null, save };
}

/** Lo que se edita en Ajustes › Entregas y cambios y vive en el storefront (además de las tarifas). */
export type ShipSettings = { schedule: Schedule; blocked: BlockedDay[]; policies: Policies };
export type ShipSettingsState = { value: ShipSettings | null; save: (next: ShipSettings) => Promise<boolean> };

const settingsOf = (sf: Pick<Storefront, "checkout" | "policies">): ShipSettings => ({ schedule: scheduleOf(sf), blocked: blockedDaysOf(sf), policies: policiesOf(sf) });

/**
 * Días y horarios, días libres y políticas (envíos y cambios). Con Supabase van al storefront publicado
 * (`checkout.schedule`, `checkout.blockedDays`, `policies`) y, si hay un borrador de Textos, también ahí
 * (para que al publicar Textos no vuelvan los valores viejos). En modo demo, en el navegador.
 */
export function useShipSettings(): ShipSettingsState {
  const { bundle, toast } = useAdmin();
  const db = useDb();
  const fallback = useMemo(() => settingsOf(bundle.storefront), [bundle.storefront]);
  const [local, setLocal, localHydrated] = usePersisted<ShipSettings | null>(dataKey(bundle.tenant.slug, "ship-settings"), null);
  const ready = db?.state.phase === "ready" ? db.state : null;
  const texts = ready?.docs.texts;
  const pub = texts?.published as SfDoc | null | undefined;
  const remote = useMemo(() => (pub?.checkout ? settingsOf(pub) : ready ? fallback : null), [pub, ready, fallback]);

  const save = useCallback(
    async (next: ShipSettings) => {
      if (!db) {
        setLocal(next);
        return true;
      }
      if (!ready || !texts || !pub?.checkout) {
        toast("No se guardó: la tienda todavía no tiene textos publicados.");
        return false;
      }
      const put = (doc: SfDoc): SfDoc => ({
        ...doc,
        policies: { ...(doc.policies ?? {}), ...next.policies },
        checkout: { ...doc.checkout, schedule: next.schedule, blockedDays: next.blocked },
      });
      const draft = texts.draft as SfDoc | null | undefined;
      try {
        await db.setDoc("texts", { ...texts, published: put(pub), draft: draft?.checkout ? put(draft) : (draft ?? null) });
        return true;
      } catch (e) {
        toast(`No se guardó: ${e instanceof Error ? e.message : String(e)}`);
        return false;
      }
    },
    [db, ready, texts, pub, setLocal, toast],
  );

  if (db) return { value: remote, save };
  return { value: localHydrated ? (local ?? fallback) : null, save };
}
