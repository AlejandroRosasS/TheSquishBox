"use server";

import { audit, shopinAccess } from "@/lib/shopin/access";

/** Deja en el registro que alguien entró a Shopin (después del segundo factor). */
export async function recordLogin(): Promise<void> {
  const a = await shopinAccess();
  if (a.state === "ok") await audit(a.userId, "login", null, {});
}
