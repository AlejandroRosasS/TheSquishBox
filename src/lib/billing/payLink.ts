import { createHmac, timingSafeEqual } from "node:crypto";
import { PLAN_IDS, type PlanId } from "@/lib/plans";

/**
 * Enlace a la página de pago de Shopin (www.prep4sales.com/shopin/pagar).
 *
 * Por qué existe: el plan lo cobra Prep4Sales con SU cuenta de Culqi, y la pasarela exige que se cobre
 * desde la URL afiliada. El panel de cada marca vive en el dominio de la marca, así que el botón «Pagar»
 * no cobra ahí: pide este enlace y lleva al dueño a la página de Shopin, que es la única que abre Culqi.
 *
 * El enlace va firmado (HMAC con la llave de servicio de Supabase, que tienen todos los despliegues
 * porque comparten la base) y vence en 30 minutos. Lleva la marca, quién lo pidió, qué quiere hacer
 * (pasar a un plan o cambiar la tarjeta) y a dónde volver. Nada de eso se puede cambiar sin romper la firma.
 */

export type PayIntent = { tenantId: string; userId: string; plan: PlanId | null; back: string; exp: number };

const TTL_S = 30 * 60;

function key(): string {
  const secret = process.env.SUPABASE_SECRET_KEY ?? process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
  if (secret.length < 20) throw new Error("Falta la llave de servicio en el servidor.");
  // Llave derivada: la de servicio nunca se usa tal cual para firmar.
  return createHmac("sha256", secret).update("shopin-pay-link-v1").digest("hex");
}

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64url");
const sig = (body: string) => createHmac("sha256", key()).update(body).digest("base64url");

export function signPayLink(i: Omit<PayIntent, "exp">, now = Date.now()): string {
  const body = b64(JSON.stringify({ t: i.tenantId, u: i.userId, p: i.plan ?? "card", b: i.back, e: Math.floor(now / 1000) + TTL_S }));
  return `${body}.${sig(body)}`;
}

export function readPayLink(token: string | undefined | null, now = Date.now()): PayIntent | null {
  if (!token || token.length > 2000) return null;
  const [body, mac] = token.split(".");
  if (!body || !mac) return null;
  const want = Buffer.from(sig(body));
  const got = Buffer.from(mac);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return null;
  try {
    const o = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Record<string, unknown>;
    const plan = o.p === "card" ? null : (PLAN_IDS as readonly string[]).includes(String(o.p)) ? (o.p as PlanId) : undefined;
    if (plan === undefined || typeof o.t !== "string" || typeof o.u !== "string" || typeof o.b !== "string" || typeof o.e !== "number") return null;
    if (o.e * 1000 < now) return null;
    if (!/^https:\/\/[^/\s]+\//.test(o.b)) return null;
    return { tenantId: o.t, userId: o.u, plan, back: o.b, exp: o.e };
  } catch {
    return null;
  }
}
