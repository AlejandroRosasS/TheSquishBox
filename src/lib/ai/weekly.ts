import { inDemo } from "@/lib/demo";
import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { tenantSlug } from "@/lib/tenant";
import { limaDate, limaTime } from "@/lib/agendas";
import { readConfig } from "@/lib/alerts/server";
import { telegram } from "@/lib/alerts/channels";
import { reportFrom } from "@/lib/seo/report";
import { anthropicKey } from "./claude";
import { creditsLeft, usageCostUsd, type WeeklyReport } from "./config";
import { BIZ_SCHEMAS, BIZ_SYSTEM } from "./prompts";
import { loadBusiness } from "./business";
import { addDays, periodTotals, reviewGoal, type BizSnapshot } from "./metrics";
import { aiConfig, aiStatus, recordUsage } from "./server";
import { bizContext } from "./biz";

/**
 * «Tu semana con IA»: los lunes desde las 8:00 (Lima), por Telegram, solo si la marca lo prendió en Notificaciones
 * (usa créditos). Se arma con la Batch API de Claude, que cuesta la mitad: el lunes se manda el pedido y el cron de
 * alertas (cada minuto) revisa cada 5 minutos si ya está; al terminar descuenta los créditos, lo guarda en ai_items
 * (kind 'weekly', migración 0048) y lo envía. Estado en platform_settings 'ai_weekly:<tenant>'.
 */

type Mark = { week: string; batchId?: string; status: "pending" | "sent" | "failed" | "skipped"; checkedAt?: number; note?: string };
const KEY = (tid: string) => `ai_weekly:${tid}`;
const BATCH_DISCOUNT = 0.5;

async function weeklyTask(db: SupabaseClient, slug: string, snap: BizSnapshot): Promise<string> {
  const t = snap.today;
  const from = addDays(t, -7);
  const to = addDays(t, -1);
  const pFrom = addDays(t, -14);
  const pTo = addDays(t, -8);
  const units = (a: string, b: string) => {
    const m = new Map<string, number>();
    for (const s of snap.sales) if (s.day >= a && s.day <= b) for (const l of s.lines) m.set(l.name, (m.get(l.name) ?? 0) + l.qty);
    return Object.fromEntries([...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 12));
  };
  const visits = (a: string, b: string) => snap.traffic.filter((v) => v.day >= a && v.day <= b).reduce((n, v) => n + v.visits, 0);
  const { data } = await db.rpc("seo_report", { tenant_slug: slug, n_days: 7 });
  const g = reportFrom(data);
  const newReviews = snap.reviews.filter((r) => r.day >= from && r.day <= to);
  const nums = {
    semana: { desde: from, hasta: to, ...periodTotals(snap, from, to), unidades: units(from, to), visitas: visits(from, to) },
    anterior: { desde: pFrom, hasta: pTo, ...periodTotals(snap, pFrom, pTo), unidades: units(pFrom, pTo), visitas: visits(pFrom, pTo) },
    google: g && g.google?.status === "ok" ? { clics: g.totals.clicks, clicsAntes: g.totals.prev_clicks, impresiones: g.totals.impressions, impresionesAntes: g.totals.prev_impressions } : null,
    resenas: { nuevas: newReviews.length, estrellasNuevas: newReviews.map((r) => r.rating), ...reviewGoal(snap) },
    pedidosPendientes: snap.sales.filter((s) => s.kind !== "manual" && ["new", "preparing", "ready", "waiting", "in_transit"].includes(s.status)).length,
  };
  return `Números de la semana (JSON): ${JSON.stringify(nums)}\n\nArma «Tu semana con IA».`;
}

export function weeklyText(brand: string, w: WeeklyReport): string {
  const lines = [`✦ Tu semana con IA · ${brand}`, "", w.headline];
  if (w.best.length) lines.push("", "Lo mejor:", ...w.best.map((x) => `• ${x}`));
  if (w.worst.length) lines.push("", "Lo que bajó:", ...w.worst.map((x) => `• ${x}`));
  if (w.google) lines.push("", `Google: ${w.google}`);
  if (w.reviews) lines.push(`Reseñas: ${w.reviews}`);
  if (w.todo.length) lines.push("", "Esta semana:", ...w.todo.map((x, i) => `${i + 1}. ${x.title}: ${x.why}`));
  return lines.join("\n").slice(0, 3900);
}

/** Desde el cron de alertas de la marca. Devuelve cuántos mensajes de Telegram salieron. */
export async function sendAiWeekly(db: SupabaseClient, origin: string, now: number = Date.now()): Promise<number> {
  const today = limaDate(now);
  const { data: t } = await db.from("tenants").select("id, name").eq("slug", tenantSlug()).maybeSingle();
  if (!t) return 0;
  const tid = t.id as string;
  const { data: m } = await db.from("platform_settings").select("value").eq("key", KEY(tid)).maybeSingle();
  const mark = (m?.value ?? null) as Mark | null;
  const save = (v: Mark) => db.from("platform_settings").upsert({ key: KEY(tid), value: v, updated_at: new Date().toISOString() });

  // 1. Pedido pendiente: revisar cada 5 minutos si la Batch API ya terminó.
  if (mark?.status === "pending" && mark.batchId) {
    if (mark.checkedAt && now - mark.checkedAt < 5 * 60_000) return 0;
    await save({ ...mark, checkedAt: now });
    return collect(db, tid, t.name as string, origin, mark);
  }

  // 2. Lunes desde las 8:00, una vez por semana.
  const monday = new Date(`${today}T12:00:00Z`).getUTCDay() === 1;
  if (!monday || Number(limaTime(now).slice(0, 2)) < 8 || mark?.week === today) return 0;
  const cfg = await readConfig(db, tid);
  const tg = cfg.channels.telegram;
  const chats = tg.on && cfg.events.ai_weekly === true && tg.events.ai_weekly !== false && process.env.TELEGRAM_BOT_TOKEN ? tg.recipients.map((x) => x.to) : [];
  if (!chats.length) return 0;
  // Marca en demo: sin llamadas reales a Claude.
  if (await inDemo(db, tid)) {
    await save({ week: today, status: "skipped", note: "marca en demo" });
    return 0;
  }
  const ai = await aiConfig(db);
  const { ready, status } = await aiStatus(db, tid, ai);
  if (!ready || !status.active || creditsLeft(status) < ai.estimate.weekly) {
    await save({ week: today, status: "skipped", note: !status.active ? "sin pack activo" : "sin créditos" });
    return 0;
  }
  // Se marca antes de pedir: si dos crons corren a la vez, solo uno manda el pedido.
  const { error } = await save({ week: today, status: "pending", checkedAt: now });
  if (error) return 0;
  const key = await anthropicKey(db);
  if (!key) {
    await save({ week: today, status: "failed", note: "sin llave de Claude" });
    return 0;
  }
  const slug = tenantSlug();
  const snap = await loadBusiness(db, tid);
  const context = await bizContext(db, { tenantId: tid, slug, userId: null }, snap);
  try {
    const client = new Anthropic({ apiKey: key, timeout: 60_000, maxRetries: 2 });
    const batch = await client.messages.batches.create({
      requests: [
        {
          custom_id: `weekly-${today}`,
          params: {
            model: ai.models.weekly,
            max_tokens: 8000,
            output_config: { effort: "medium", format: { type: "json_schema", schema: BIZ_SCHEMAS.weekly } },
            system: [{ type: "text", text: BIZ_SYSTEM.weekly }],
            messages: [{ role: "user", content: [{ type: "text", text: context }, { type: "text", text: await weeklyTask(db, slug, snap) }] }],
          },
        },
      ],
    });
    await save({ week: today, status: "pending", batchId: batch.id, checkedAt: now });
  } catch (e) {
    await save({ week: today, status: "failed", note: e instanceof Error ? e.message.slice(0, 200) : "error" });
  }
  return 0;
}

async function collect(db: SupabaseClient, tid: string, brand: string, origin: string, mark: Mark): Promise<number> {
  const key = await anthropicKey(db);
  if (!key || !mark.batchId) return 0;
  const client = new Anthropic({ apiKey: key, timeout: 60_000, maxRetries: 2 });
  const save = (v: Mark) => db.from("platform_settings").upsert({ key: KEY(tid), value: v, updated_at: new Date().toISOString() });
  const b = await client.messages.batches.retrieve(mark.batchId).catch(() => null);
  if (!b || b.processing_status !== "ended") return 0;
  const ai = await aiConfig(db);
  const model = ai.models.weekly;
  let report: WeeklyReport | null = null;
  for await (const r of await client.messages.batches.results(mark.batchId)) {
    if (r.result.type !== "succeeded") continue;
    const msg = r.result.message;
    const usage = { input: msg.usage.input_tokens ?? 0, output: msg.usage.output_tokens ?? 0, cacheWrite: msg.usage.cache_creation_input_tokens ?? 0, cacheRead: msg.usage.cache_read_input_tokens ?? 0, webSearches: 0 };
    const costUsd = Math.round(usageCostUsd(model, usage) * BATCH_DISCOUNT * 100000) / 100000;
    try {
      report = JSON.parse(msg.content.map((c) => (c.type === "text" ? c.text : "")).join("")) as WeeklyReport;
    } catch {
      report = null;
    }
    await recordUsage(db, tid, null, "weekly", model, report ? { ok: true, data: report, usage, costUsd } : { ok: false, message: "json", usage, costUsd }, true);
  }
  if (!report) {
    await save({ ...mark, status: "failed", note: "sin resultado" });
    return 0;
  }
  await db.from("ai_items").insert({ tenant_id: tid, kind: "weekly", target: mark.week, content: report, credits: 0 });
  const cfg = await readConfig(db, tid);
  const tg = cfg.channels.telegram;
  const chats = tg.on && cfg.events.ai_weekly === true && tg.events.ai_weekly !== false && process.env.TELEGRAM_BOT_TOKEN ? tg.recipients.map((x) => x.to) : [];
  const text = weeklyText(brand, report);
  const url = `${origin}/admin/ventas`;
  const button = url.startsWith("https://") ? { reply_markup: { inline_keyboard: [[{ text: "Ver mis ventas", url }]] } } : {};
  let sent = 0;
  for (const chat of chats) {
    const { json } = await telegram("sendMessage", { chat_id: chat, text, ...button }).catch(() => ({ json: { ok: false } as Record<string, unknown> }));
    if (json.ok) sent++;
  }
  await save({ ...mark, status: "sent", note: `${sent} chats` });
  return sent;
}
