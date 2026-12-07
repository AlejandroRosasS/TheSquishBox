import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";

/** Correos de los dueños de una marca (tenant_members con rol owner). */
export async function ownerEmails(tenantId: string, db: SupabaseClient = serviceClient()): Promise<string[]> {
  const { data } = await db.from("tenant_members").select("user_id").eq("tenant_id", tenantId).eq("role", "owner");
  const emails = await Promise.all((data ?? []).map(async (m) => (await db.auth.admin.getUserById(m.user_id)).data.user?.email ?? null));
  return emails.filter((e): e is string => Boolean(e));
}
