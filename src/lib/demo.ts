import type { SupabaseClient } from "@supabase/supabase-js";
import { storeLive } from "@/lib/hosts";

/**
 * Modo demo: la marca todavía no pasó a producción (STORE_LIVE distinto de 1 en su proyecto de Vercel).
 * «Pasar a producción» en Shopin pone STORE_LIVE=1 y la marca en «activa» a la vez.
 *
 * En demo la tienda se puede recorrer y probar entera (pedidos de prueba, avisos al equipo), pero nada
 * tiene efecto real fuera de la plataforma:
 * - Libro de reclamaciones: la hoja no se registra en la base (queda solo en el navegador, como ejemplo).
 * - Culqi: solo llaves de prueba (pk_test/sk_test); con llaves reales no se muestra ni se cobra con tarjeta.
 * - Google: sin Analytics, Tag Manager, Customer Reviews ni compras enviadas desde el servidor.
 * - Visitas: no cuentan para el consumo del plan.
 * - Una franja arriba avisa que la tienda es de prueba y que no se paga nada.
 */
export const demoMode = () => !storeLive();

/** Llave de Culqi de prueba (pk_test_… / sk_test_…). */
export const isTestKey = (key: string | null | undefined) => /^(pk|sk)_test_/.test(key ?? "");

/**
 * Marcas que todavía no están en producción (estado distinto de «activa» en Shopin).
 * Para los procesos que recorren todas las marcas a la vez (p. ej. compras a Analytics desde el cron),
 * donde STORE_LIVE de un proyecto no dice nada de las demás.
 */
export async function notLiveTenantIds(db: SupabaseClient): Promise<Set<string>> {
  const { data, error } = await db.from("tenant_accounts").select("tenant_id, status");
  if (error || !data) return new Set();
  return new Set(data.filter((a) => a.status !== "active").map((a) => a.tenant_id as string));
}

export const DEMO_MSG = "Tu tienda todavía está en demo: no se cobra nada hasta que pase a producción.";
export const DEMO_AI_MSG = "Tu tienda todavía está en demo: la IA se activa cuando pase a producción.";

/**
 * La marca todavía está en demo (piloto en Shopin, no pasó a producción). Decidido por Alejandro 2026-12-18:
 * en demo no hay cobros de Shopin ni nada que cueste por uso (IA de Claude, avisos por WhatsApp, DataForSEO).
 */
export async function inDemo(db: SupabaseClient, tenantId: string): Promise<boolean> {
  const { data } = await db.from("tenant_accounts").select("status").eq("tenant_id", tenantId).maybeSingle();
  return data?.status === "pilot";
}
