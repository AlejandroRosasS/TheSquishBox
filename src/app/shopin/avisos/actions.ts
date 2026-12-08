"use server";

import { headers } from "next/headers";
import { requireShopin } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { AVISO_CHANNELS, AVISO_KINDS, normalizePrefs, type AvisoChannel, type AvisoPrefs } from "@/lib/shopin/avisos/config";
import { loadPerson, savePrefs } from "@/lib/shopin/avisos/people";
import { ensureShopinWebhook, newLinkCode } from "@/lib/shopin/avisos/telegram";
import { runAvisos, sendTest } from "@/lib/shopin/avisos/engine";

/** Acciones de Shopin › Avisos. Cada usuario solo toca sus propias preferencias. */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

async function origin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  return `${proto}://${host}`;
}

type Res = { ok: true; prefs: AvisoPrefs } | { ok: false; message: string };

/** Guarda las preferencias (lo que manda el navegador se limpia: solo canales y tipos conocidos). */
export async function saveAvisoPrefs(raw: AvisoPrefs): Promise<Res> {
  const a = await requireShopin();
  const prefs = normalizePrefs(raw, a.role === "support" ? "support" : "owner", a.email);
  for (const ch of AVISO_CHANNELS) {
    prefs.channels[ch].kinds = Object.fromEntries(AVISO_KINDS.map((k) => [k, prefs.channels[ch].kinds[k] !== false])) as AvisoPrefs["kinds"];
    if (ch === "email") prefs.channels.email.recipients = prefs.channels.email.recipients.filter((r) => EMAIL_RE.test(r.to)).map((r) => ({ to: r.to.toLowerCase(), label: r.to.toLowerCase() }));
  }
  prefs.kinds = Object.fromEntries(AVISO_KINDS.map((k) => [k, prefs.kinds[k] !== false])) as AvisoPrefs["kinds"];
  try {
    await savePrefs(serviceClient(), a.userId, prefs);
    return { ok: true, prefs };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "No se pudo guardar." };
  }
}

export async function startTelegramLink(): Promise<{ ok: true; code: string; chatUrl: string; groupUrl: string } | { ok: false; message: string }> {
  const a = await requireShopin();
  const r = await newLinkCode(serviceClient(), a.userId);
  if (r.ok) await ensureShopinWebhook(await origin()).catch((e) => console.error("shopin setWebhook", e));
  return r;
}

/** ¿Ya se vinculó el chat del código? Devuelve las preferencias actualizadas. */
export async function checkTelegramLink(code: string): Promise<{ linked: string | null; prefs: AvisoPrefs | null }> {
  const a = await requireShopin();
  const db = serviceClient();
  const { data } = await db.from("platform_tg_codes").select("linked_label").eq("code", code).eq("user_id", a.userId).maybeSingle();
  const label = (data?.linked_label as string | null) ?? null;
  if (!label) return { linked: null, prefs: null };
  await db.from("platform_tg_codes").delete().eq("code", code);
  return { linked: label, prefs: (await loadPerson(db, a.userId))?.prefs ?? null };
}

export async function sendAvisoTest(ch: AvisoChannel): Promise<{ ok: boolean; message: string }> {
  const a = await requireShopin();
  const person = await loadPerson(serviceClient(), a.userId);
  if (!person || !person.prefs.channels[ch].recipients.length) return { ok: false, message: "Agrega un destinatario primero." };
  return sendTest(person, ch, await origin());
}

/** «Revisar ahora»: corre la misma revisión del cron (manda lo que haya nuevo). */
export async function reviewNow(): Promise<{ ok: boolean; message: string }> {
  await requireShopin();
  try {
    const r = await runAvisos(await origin());
    const parts = [
      r.opened.length ? `${r.opened.length} ${r.opened.length === 1 ? "aviso nuevo" : "avisos nuevos"}` : "nada nuevo",
      r.closed.length ? `${r.closed.length} resuelto${r.closed.length === 1 ? "" : "s"}` : "",
      r.events.length ? `${r.events.length} hecho${r.events.length === 1 ? "" : "s"}` : "",
      r.failed ? `${r.failed} envío${r.failed === 1 ? "" : "s"} fallaron` : "",
    ].filter(Boolean);
    return { ok: true, message: `Revisado: ${parts.join(", ")}.` };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "No se pudo revisar." };
  }
}
