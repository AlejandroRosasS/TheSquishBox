"use server";

import { revalidatePath } from "next/cache";
import { audit, shopinAccess } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { aiConfigFrom, AI_PACK_IDS, type AiConfig, type AiPackId } from "@/lib/ai/config";
import { testKey } from "@/lib/ai/claude";
import { giveIncluded } from "@/lib/ai/billing";

/** Shopin › Asesor IA: packs y precios, modelos, llave de Claude y pilotos sin costo. Solo Dueños de Shopin. */

type Result = { ok: true; message: string } | { ok: false; message: string };

async function ownerOnly(): Promise<{ ok: true; userId: string } | { ok: false; message: string }> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  if (a.role !== "owner") return { ok: false, message: "Solo un dueño de Shopin puede cambiar esto." };
  return { ok: true, userId: a.userId };
}

export async function saveAiConfig(raw: AiConfig): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const cfg = aiConfigFrom(raw);
  for (const p of cfg.packs) if (p.annual > p.monthly) return { ok: false, message: `El pack ${p.name}: el anual no puede costar más que el mes a mes.` };
  const db = serviceClient();
  const { error } = await db.from("platform_settings").upsert({ key: "ai_agent", value: cfg, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  await audit(o.userId, "ai.config", null, { enabled: cfg.enabled });
  revalidatePath("/app/ia");
  return { ok: true, message: "Guardado." };
}

/** Guarda la llave de Claude después de probarla con una llamada mínima. Vacía = la borra. */
export async function saveAnthropicKey(rawKey: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const key = String(rawKey ?? "").trim();
  const db = serviceClient();
  if (!key) {
    await db.from("platform_secrets").delete().eq("key", "anthropic");
    await audit(o.userId, "ai.key", null, { removed: true });
    revalidatePath("/app/ia");
    return { ok: true, message: "Llave borrada: el asesor queda sin conexión." };
  }
  if (!/^sk-ant-[A-Za-z0-9_-]{20,}$/.test(key)) return { ok: false, message: "La llave de Claude empieza con sk-ant-." };
  const t = await testKey(key);
  if (!t.ok) return { ok: false, message: `No la guardamos: ${t.message}` };
  const { error } = await db.from("platform_secrets").upsert({ key: "anthropic", value: { apiKey: key }, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  await audit(o.userId, "ai.key", null, { saved: true });
  revalidatePath("/app/ia");
  return { ok: true, message: "Llave probada y guardada." };
}

/** Pilotos: dar el asesor sin costo con un pack, o quitarlo (pack vacío). */
export async function setIncludedAi(slug: string, pack: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const { data: t } = await serviceClient().from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const p = pack ? (AI_PACK_IDS.includes(pack as AiPackId) ? (pack as AiPackId) : null) : null;
  if (pack && !p) return { ok: false, message: "Pack inválido." };
  const r = await giveIncluded(t.id as string, o.userId, p);
  if (r.ok) {
    await audit(o.userId, "ai.included", t.id as string, { pack: p });
    revalidatePath("/app/ia");
  }
  return r;
}
