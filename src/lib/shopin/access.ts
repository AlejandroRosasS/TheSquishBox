import { notFound, redirect } from "next/navigation";
import { connection } from "next/server";
import { serverClient } from "@/lib/db/server";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { dbConfigured } from "@/lib/db/env";
import { shopinMode } from "./mode";

/** Solo para el servidor. */

/** accountant = contador: solo entra a Shopin › Comprobantes. */
export type PlatformRole = "owner" | "support" | "accountant";

export type ShopinAccess =
  | { state: "no-db"; missing: string }
  | { state: "signed-out" }
  | { state: "not-admin"; email: string }
  /** Entró con clave pero falta el segundo factor (código de la app de autenticación). */
  | { state: "needs-mfa"; email: string }
  | { state: "ok"; userId: string; email: string; role: PlatformRole };

/**
 * Quién está mirando Shopin. Para ver datos hace falta: sesión, segundo factor (aal2)
 * y una fila en platform_admins. Fuera del despliegue de Shopin, /shopin no existe.
 */
export async function shopinAccess(opts: { accountant?: boolean } = {}): Promise<ShopinAccess> {
  if (!shopinMode()) notFound();
  // Siempre por pedido: la sesión de Supabase usa la hora actual y Next no debe intentar prerenderizarla.
  await connection();
  if (!dbConfigured()) return { state: "no-db", missing: "NEXT_PUBLIC_SUPABASE_URL y NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY" };
  if (!serviceConfigured()) return { state: "no-db", missing: "SUPABASE_SECRET_KEY" };

  const db = await serverClient();
  const { data } = await db.auth.getClaims();
  const claims = data?.claims;
  if (!claims?.sub) return { state: "signed-out" };
  const email = typeof claims.email === "string" ? claims.email : "";

  const { data: admin } = await serviceClient().from("platform_admins").select("role").eq("user_id", claims.sub).maybeSingle();
  if (!admin) return { state: "not-admin", email };
  if (claims.aal !== "aal2") return { state: "needs-mfa", email };
  const role: PlatformRole = admin.role === "support" ? "support" : admin.role === "accountant" ? "accountant" : "owner";
  // El contador solo ve Comprobantes: cualquier otra pantalla lo lleva ahí.
  if (role === "accountant" && !opts.accountant) redirect("/shopin/comprobantes");
  return { state: "ok", userId: claims.sub, email, role };
}

/** Para las acciones del servidor: corta si no hay acceso completo. */
export async function requireShopin(opts: { accountant?: boolean } = {}): Promise<Extract<ShopinAccess, { state: "ok" }>> {
  const a = await shopinAccess(opts);
  if (a.state !== "ok") throw new Error("Sin acceso a Shopin.");
  return a;
}

/** Agrega una fila al registro de Shopin. Nunca corta la acción si falla. */
export async function audit(actor: string, action: string, tenantId: string | null = null, detail: Record<string, unknown> = {}) {
  await serviceClient().from("platform_audit").insert({ actor, action, tenant_id: tenantId, detail });
}
