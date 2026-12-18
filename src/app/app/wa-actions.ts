"use server";

import { revalidatePath } from "next/cache";
import { audit, shopinAccess } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { WA_PACK_IDS, waConfigFrom, waMarginProblems, type WaConfig, type WaPackId } from "@/lib/whatsapp/config";
import { giveIncludedWa } from "@/lib/whatsapp/server";

/** Shopin › WhatsApp: paquetes, precios, costo de Meta y pilotos sin costo. Solo Dueños de Shopin. */

type Result = { ok: true; message: string } | { ok: false; message: string };

async function ownerOnly(): Promise<{ ok: true; userId: string } | { ok: false; message: string }> {
  const a = await shopinAccess();
  if (a.state !== "ok") return { ok: false, message: "Tu sesión de Shopin venció. Vuelve a entrar." };
  if (a.role !== "owner") return { ok: false, message: "Solo un dueño de Shopin puede cambiar esto." };
  return { ok: true, userId: a.userId };
}

export async function saveWaConfig(raw: WaConfig): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const cfg = waConfigFrom(raw);
  for (const p of cfg.packs) if (p.annual > p.monthly) return { ok: false, message: `El paquete ${p.name}: el anual no puede costar más que el mes a mes.` };
  const low = waMarginProblems(cfg);
  if (low.length) return { ok: false, message: `No se guardó: el margen mínimo es ${Math.round(cfg.minMargin * 100)}%. ${low.join(" · ")}.` };
  const { error } = await serviceClient().from("platform_settings").upsert({ key: "wa_packs", value: cfg, updated_at: new Date().toISOString() });
  if (error) return { ok: false, message: error.message };
  await audit(o.userId, "wa.config", null, { enabled: cfg.enabled });
  revalidatePath("/app/whatsapp");
  return { ok: true, message: "Guardado." };
}

/** Pilotos: dar un paquete sin costo, o quitarlo (paquete vacío). */
export async function setIncludedWa(slug: string, pack: string): Promise<Result> {
  const o = await ownerOnly();
  if (!o.ok) return o;
  const { data: t } = await serviceClient().from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return { ok: false, message: "No existe esa marca." };
  const p = pack ? (WA_PACK_IDS.includes(pack as WaPackId) ? (pack as WaPackId) : null) : null;
  if (pack && !p) return { ok: false, message: "Paquete inválido." };
  const r = await giveIncludedWa(t.id as string, o.userId, p);
  if (r.ok) {
    await audit(o.userId, "wa.included", t.id as string, { pack: p });
    revalidatePath("/app/whatsapp");
  }
  return r;
}
