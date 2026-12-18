import Anthropic from "@anthropic-ai/sdk";
import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { usageCostUsd, type AiModelId, type TokenUsage } from "./config";

/**
 * Llamadas a Claude del Asesor IA. Solo servidor.
 * La llave es de la empresa (platform_secrets 'anthropic' = { apiKey }); se carga en Shopin › Asesor IA.
 * Cada llamada pide la respuesta en JSON con un esquema fijo (structured outputs) y devuelve los tokens reales.
 */

export async function anthropicKey(db: SupabaseClient = serviceClient()): Promise<string | null> {
  const { data } = await db.from("platform_secrets").select("value").eq("key", "anthropic").maybeSingle();
  const k = (data?.value as { apiKey?: string } | null)?.apiKey;
  return typeof k === "string" && k.startsWith("sk-ant-") ? k : null;
}

export type ClaudeJson<T> = { ok: true; data: T; usage: TokenUsage; costUsd: number } | { ok: false; message: string; usage?: TokenUsage; costUsd?: number };

export type JsonCall = {
  model: AiModelId;
  /** Instrucciones fijas de la acción (van primero y se guardan en la caché de Claude). */
  system: string;
  /** Contexto de la marca (estable entre llamadas de la misma marca: también se guarda en la caché). */
  context: string;
  /** Lo que se pide esta vez. */
  task: string;
  schema: Record<string, unknown>;
  maxTokens?: number;
  effort?: "low" | "medium" | "high";
  /** Foto para que Claude la mire (base64), antes del pedido. */
  image?: { data: string; mediaType: "image/jpeg" | "image/png" | "image/webp" | "image/gif" };
};

const usageOf = (u: Anthropic.Usage): TokenUsage => ({
  input: u.input_tokens ?? 0,
  output: u.output_tokens ?? 0,
  cacheWrite: u.cache_creation_input_tokens ?? 0,
  cacheRead: u.cache_read_input_tokens ?? 0,
  webSearches: u.server_tool_use?.web_search_requests ?? 0,
});

export async function claudeJson<T>(c: JsonCall, apiKey?: string | null): Promise<ClaudeJson<T>> {
  const key = apiKey ?? (await anthropicKey());
  if (!key) return { ok: false, message: "Falta la llave de Claude en Shopin › Asesor IA." };
  const client = new Anthropic({ apiKey: key, timeout: 240_000, maxRetries: 2 });
  try {
    const stream = client.messages.stream({
      model: c.model,
      max_tokens: c.maxTokens ?? 16000,
      output_config: { effort: c.effort ?? "medium", format: { type: "json_schema", schema: c.schema } },
      system: [{ type: "text", text: c.system }],
      messages: [
        {
          role: "user",
          content: [
            // El contexto de la marca se repite entre acciones: con caché cuesta 5% en las siguientes llamadas.
            { type: "text", text: c.context, cache_control: { type: "ephemeral" } },
            ...(c.image ? [{ type: "image" as const, source: { type: "base64" as const, media_type: c.image.mediaType, data: c.image.data } }] : []),
            { type: "text", text: c.task },
          ],
        },
      ],
    });
    const res = await stream.finalMessage();
    const usage = usageOf(res.usage);
    const costUsd = usageCostUsd(c.model, usage);
    if (res.stop_reason === "refusal") return { ok: false, message: "Claude no quiso responder esta vez. Prueba con otra pregunta.", usage, costUsd };
    if (res.stop_reason === "max_tokens") return { ok: false, message: "La respuesta salió demasiado larga. Inténtalo de nuevo.", usage, costUsd };
    const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
    try {
      return { ok: true, data: JSON.parse(text) as T, usage, costUsd };
    } catch {
      return { ok: false, message: "La respuesta de Claude llegó incompleta. Inténtalo de nuevo.", usage, costUsd };
    }
  } catch (e) {
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, message: "La llave de Claude no es válida: revísala en Shopin › Asesor IA." };
    if (e instanceof Anthropic.PermissionDeniedError) return { ok: false, message: "La cuenta de Claude no tiene permiso para este modelo." };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, message: "Claude está ocupado. Inténtalo en un minuto." };
    if (e instanceof Anthropic.BadRequestError) return { ok: false, message: /credit|billing/i.test(e.message) ? "La cuenta de Claude se quedó sin saldo." : `Claude rechazó el pedido: ${e.message}` };
    if (e instanceof Anthropic.APIError) return { ok: false, message: `Claude respondió con error ${e.status ?? ""}. Inténtalo de nuevo.` };
    return { ok: false, message: "No pudimos conectar con Claude. Inténtalo de nuevo." };
  }
}

/** Prueba la llave con una llamada mínima (Shopin › Asesor IA › Probar). */
export async function testKey(apiKey: string): Promise<{ ok: true; usd: number } | { ok: false; message: string }> {
  const r = await claudeJson<{ ok: boolean }>(
    { model: "claude-haiku-5-5", system: "Responde solo con el JSON pedido.", context: "Prueba de conexión.", task: "Devuelve ok = true.", schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"], additionalProperties: false }, maxTokens: 2000, effort: "low" },
    apiKey,
  );
  return r.ok ? { ok: true, usd: r.costUsd } : { ok: false, message: r.message };
}
