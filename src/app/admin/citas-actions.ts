"use server";

import { currentMember } from "@/lib/instagram/auth";
import { feedPath, feedReady } from "@/lib/calendarFeed";

/** Ruta del calendario de citas (.ics) de la marca, solo para miembros del equipo. */
export async function calendarFeedPath(): Promise<{ ok: true; path: string } | { ok: false; error: string }> {
  const me = await currentMember();
  if (!me) return { ok: false, error: "Sin acceso." };
  if (!feedReady()) return { ok: false, error: "Falta la clave del servidor." };
  return { ok: true, path: feedPath(me.tenantId) };
}
