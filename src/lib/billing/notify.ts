import type { SupabaseClient } from "@supabase/supabase-js";
import { notificationBody, type ProductEvent } from "./notifyBody";
import { parseClientKeys, signedHeaders } from "./signature";

export type { ProductEvent };

/**
 * Aviso del hub a un producto (Qoti, …) cuando un cobro que había quedado «por confirmar» se resuelve fuera del pedido
 * original: el webhook de Culqi lo confirma (charge.paid) o alguien en Shopin › Cobros revisa que no se cobró (charge.void).
 *
 * · Solo si el producto tiene billing_clients.notify_url (0056). Sin ella no pasa nada: el producto consulta
 *   GET /shopin/api/billing/accounts/<id>, que sigue siendo la fuente de verdad.
 * · Va firmado con la MISMA llave y el MISMO esquema que los pedidos del producto al hub (signature.ts): cabeceras
 *   X-Billing-Product (el producto destinatario), X-Billing-Timestamp, X-Billing-Nonce y X-Billing-Signature sobre
 *   timestamp \n nonce \n POST \n ruta con query de notify_url \n cuerpo. El producto lo verifica con checkSignature.
 * · Un intento, 5 s, sin reintentos: si falla, queda en el log y el producto lo ve al consultar.
 * · El cuerpo no lleva datos de tarjeta ni del receptor: solo el intento, su estado y montos.
 */
export async function notifyProduct(db: SupabaseClient, product: string, e: ProductEvent, fetchImpl: typeof fetch = fetch): Promise<"sent" | "skipped" | "failed"> {
  try {
    const { data: client } = await db.from("billing_clients").select("notify_url, enabled").eq("id", product).maybeSingle();
    const url = (client?.notify_url as string | null) ?? null;
    if (!url || !client?.enabled) return "skipped";
    const key = parseClientKeys(process.env.BILLING_CLIENT_KEYS).get(product);
    if (!key) {
      console.warn(`[hub-aviso] ${product}: tiene notify_url pero no llave en BILLING_CLIENT_KEYS`);
      return "skipped";
    }
    const { data: row } = await db.from("billing_charges").select("*").eq("id", e.attempt).maybeSingle();
    if (!row || row.product !== product) return "skipped";
    const { data: acct } = row.account_id ? await db.from("billing_accounts").select("external_id").eq("id", row.account_id).maybeSingle() : { data: null };
    const body = JSON.stringify(notificationBody(product, e, row, (acct?.external_id as string | undefined) ?? null));
    const res = await fetchImpl(url, {
      method: "POST",
      headers: { "content-type": "application/json", ...signedHeaders(key, product, "POST", url, body) },
      body,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.warn(`[hub-aviso] ${product} intento ${e.attempt}: el producto respondió ${res.status}`);
      return "failed";
    }
    return "sent";
  } catch (err) {
    console.warn(`[hub-aviso] ${product} intento ${e.attempt}: ${err instanceof Error ? err.message : "sin respuesta"}`);
    return "failed";
  }
}
