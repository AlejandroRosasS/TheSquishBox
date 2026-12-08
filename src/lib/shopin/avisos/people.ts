import type { SupabaseClient } from "@supabase/supabase-js";
import { normalizePrefs, type AvisoPrefs } from "./config";

/** Usuarios de Shopin con sus preferencias de avisos. Solo servidor (clave secreta). */

export type Person = { userId: string; email: string; role: "owner" | "support"; prefs: AvisoPrefs; saved: boolean };

const emails = new Map<string, string>();

async function emailOf(db: SupabaseClient, userId: string): Promise<string> {
  const hit = emails.get(userId);
  if (hit !== undefined) return hit;
  const { data } = await db.auth.admin.getUserById(userId);
  const e = data.user?.email?.toLowerCase() ?? "";
  emails.set(userId, e);
  return e;
}

export async function loadPeople(db: SupabaseClient): Promise<Person[]> {
  const [admins, prefs] = await Promise.all([
    db.from("platform_admins").select("user_id, role"),
    db.from("platform_alert_prefs").select("user_id, body"),
  ]);
  const byUser = new Map(((prefs.data ?? []) as { user_id: string; body: unknown }[]).map((p) => [p.user_id, p.body]));
  return Promise.all(
    // El contador (accountant) no recibe los avisos de la plataforma.
    ((admins.data ?? []) as { user_id: string; role: string }[]).filter((a) => a.role !== "accountant").map(async (a) => {
      const role = a.role === "support" ? "support" : "owner";
      const email = await emailOf(db, a.user_id);
      return { userId: a.user_id, email, role, prefs: normalizePrefs(byUser.get(a.user_id), role, email), saved: byUser.has(a.user_id) } as Person;
    }),
  );
}

export async function loadPerson(db: SupabaseClient, userId: string): Promise<Person | null> {
  return (await loadPeople(db)).find((p) => p.userId === userId) ?? null;
}

export async function savePrefs(db: SupabaseClient, userId: string, prefs: AvisoPrefs) {
  const { error } = await db.from("platform_alert_prefs").upsert({ user_id: userId, body: prefs, updated_at: new Date().toISOString() });
  if (error) throw new Error(error.message);
}

/** Un grupo de Telegram pasó a supergrupo: el chat de cada usuario que lo tenía sigue al id nuevo. */
export async function migrateShopinChat(db: SupabaseClient, oldId: string, newId: string) {
  if (!oldId || !newId || oldId === newId) return;
  for (const p of await loadPeople(db)) {
    const list = p.prefs.channels.telegram.recipients;
    if (!list.some((r) => r.to === oldId)) continue;
    p.prefs.channels.telegram.recipients = list.some((r) => r.to === newId) ? list.filter((r) => r.to !== oldId) : list.map((r) => (r.to === oldId ? { ...r, to: newId } : r));
    await savePrefs(db, p.userId, p.prefs);
  }
}
