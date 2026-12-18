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

// ─────────── Con herramientas (Pregúntale a tu negocio) ───────────

export type AiTool = { name: string; description: string; input_schema: Record<string, unknown> };
export type ToolsCall = Omit<JsonCall, "task" | "image"> & {
  /** Conversación previa (solo textos finales) y la pregunta de ahora al final. */
  turns: { role: "user" | "assistant"; text: string }[];
  tools: AiTool[];
  /** Ejecuta una herramienta de solo lectura y devuelve su resultado en texto (JSON). */
  run: (name: string, input: Record<string, unknown>) => Promise<string>;
  /** Vueltas máximas de herramientas antes de pedir la respuesta final. */
  maxRounds?: number;
};

export const addUsage = (a: TokenUsage, b: TokenUsage): TokenUsage => ({ input: a.input + b.input, output: a.output + b.output, cacheWrite: a.cacheWrite + b.cacheWrite, cacheRead: a.cacheRead + b.cacheRead, webSearches: a.webSearches + b.webSearches });

/**
 * Claude usa herramientas de solo lectura (filtradas por la marca en el servidor) hasta tener la respuesta,
 * que vuelve en JSON con el esquema pedido. Suma los tokens de todas las vueltas.
 */
export async function claudeTools<T>(c: ToolsCall, apiKey?: string | null): Promise<ClaudeJson<T> & { tools?: string[] }> {
  const key = apiKey ?? (await anthropicKey());
  if (!key) return { ok: false, message: "Falta la llave de Claude en Shopin › Asesor IA." };
  const client = new Anthropic({ apiKey: key, timeout: 240_000, maxRetries: 2 });
  const last = c.turns.length - 1;
  const messages: Anthropic.MessageParam[] = c.turns.map((t, i) =>
    t.role === "user" && i === 0
      ? { role: "user", content: [{ type: "text", text: c.context, cache_control: { type: "ephemeral" } }, { type: "text", text: t.text }] }
      : i === last
        ? { role: t.role, content: [{ type: "text", text: t.text, cache_control: { type: "ephemeral" } }] }
        : { role: t.role, content: t.text },
  );
  let usage: TokenUsage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, webSearches: 0 };
  const used: string[] = [];
  const rounds = c.maxRounds ?? 6;
  const tools = c.tools.map((t) => ({ ...t, input_schema: t.input_schema as Anthropic.Tool.InputSchema }));
  try {
    for (let round = 0; round <= rounds; round++) {
      const res = await client.messages
        .stream({
          model: c.model,
          max_tokens: c.maxTokens ?? 16000,
          output_config: { effort: c.effort ?? "medium", format: { type: "json_schema", schema: c.schema } },
          system: [{ type: "text", text: c.system }],
          // Las herramientas van IGUAL en todas las vueltas: el razonamiento (thinking) que se devuelve queda atado a la
          // lista de herramientas con la que se creó, y si cambia Claude rechaza el pedido (400). Para cerrar, en la
          // última vuelta se le pide por texto que responda con lo que ya juntó.
          tools,
          messages,
        })
        .finalMessage();
      usage = addUsage(usage, usageOf(res.usage));
      const costUsd = usageCostUsd(c.model, usage);
      if (res.stop_reason === "refusal") return { ok: false, message: "Claude no quiso responder esta vez. Prueba con otra pregunta.", usage, costUsd };
      if (res.stop_reason === "max_tokens") return { ok: false, message: "La respuesta salió demasiado larga. Pregunta algo más puntual.", usage, costUsd };
      if (res.stop_reason === "tool_use" && round < rounds) {
        // Se devuelve el contenido tal cual (con el razonamiento) y luego los resultados.
        messages.push({ role: "assistant", content: res.content });
        const results: Anthropic.ToolResultBlockParam[] = [];
        for (const b of res.content) {
          if (b.type !== "tool_use") continue;
          used.push(b.name);
          let out: string;
          try {
            out = await c.run(b.name, (b.input && typeof b.input === "object" ? b.input : {}) as Record<string, unknown>);
          } catch {
            out = JSON.stringify({ error: "No se pudo leer ese dato." });
          }
          results.push({ type: "tool_result", tool_use_id: b.id, content: out.slice(0, 60_000) });
        }
        const closing: Anthropic.TextBlockParam[] = round + 1 >= rounds ? [{ type: "text", text: "Ya no puedes pedir más datos: responde ahora con lo que tienes, sin usar herramientas." }] : [];
        messages.push({ role: "user", content: [...results, ...closing] });
        continue;
      }
      if (res.stop_reason === "tool_use") break;
      const text = res.content.map((b) => (b.type === "text" ? b.text : "")).join("");
      try {
        return { ok: true, data: JSON.parse(text) as T, usage, costUsd, tools: used };
      } catch {
        return { ok: false, message: "La respuesta de Claude llegó incompleta. Inténtalo de nuevo.", usage, costUsd };
      }
    }
    return { ok: false, message: "La pregunta necesitó demasiados datos. Prueba con algo más puntual.", usage, costUsd: usageCostUsd(c.model, usage) };
  } catch (e) {
    const costUsd = usageCostUsd(c.model, usage);
    const u = usage.input || usage.output ? { usage, costUsd } : {};
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, message: "La llave de Claude no es válida: revísala en Shopin › Asesor IA.", ...u };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, message: "Claude está ocupado. Inténtalo en un minuto.", ...u };
    if (e instanceof Anthropic.BadRequestError) return { ok: false, message: /credit|billing/i.test(e.message) ? "La cuenta de Claude se quedó sin saldo." : `Claude rechazó el pedido: ${e.message}`, ...u };
    if (e instanceof Anthropic.APIError) return { ok: false, message: `Claude respondió con error ${e.status ?? ""}. Inténtalo de nuevo.`, ...u };
    return { ok: false, message: "No pudimos conectar con Claude. Inténtalo de nuevo.", ...u };
  }
}

// ─────────── Con búsqueda web (GEO y menciones) ───────────

/**
 * Investigación con la búsqueda web de Claude (herramienta del servidor, US$ 10 por 1,000 búsquedas). Devuelve notas
 * en texto: la búsqueda web trae citas y las citas no se pueden mezclar con JSON estructurado, así que el JSON se arma
 * después con `claudeJson` sobre estas notas.
 */
export async function claudeResearch(c: { model: AiModelId; system: string; context: string; task: string; maxSearches: number; maxTokens?: number }, apiKey?: string | null): Promise<{ ok: true; text: string; sources: { title: string; url: string }[]; usage: TokenUsage; costUsd: number } | { ok: false; message: string; usage?: TokenUsage; costUsd?: number }> {
  const key = apiKey ?? (await anthropicKey());
  if (!key) return { ok: false, message: "Falta la llave de Claude en Shopin › Asesor IA." };
  const client = new Anthropic({ apiKey: key, timeout: 300_000, maxRetries: 2 });
  const messages: Anthropic.MessageParam[] = [{ role: "user", content: [{ type: "text", text: c.context, cache_control: { type: "ephemeral" } }, { type: "text", text: c.task }] }];
  let usage: TokenUsage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, webSearches: 0 };
  const parts: string[] = [];
  const sources = new Map<string, string>();
  try {
    // pause_turn: el servidor cortó su ciclo de búsquedas; se devuelve la respuesta tal cual y sigue solo.
    for (let i = 0; i < 4; i++) {
      const res = await client.messages
        .stream({
          model: c.model,
          max_tokens: c.maxTokens ?? 12000,
          output_config: { effort: "medium" },
          system: [{ type: "text", text: c.system }],
          tools: [{ type: "web_search_20260318", name: "web_search", max_uses: c.maxSearches, user_location: { type: "approximate", country: "PE", timezone: "America/Lima" } }],
          messages,
        })
        .finalMessage();
      usage = addUsage(usage, usageOf(res.usage));
      for (const b of res.content) {
        if (b.type === "text") {
          parts.push(b.text);
          for (const ct of b.citations ?? []) if (ct.type === "web_search_result_location" && ct.url) sources.set(ct.url, ct.title ?? ct.url);
        }
      }
      if (res.stop_reason === "refusal") return { ok: false, message: "Claude no quiso responder esta vez.", usage, costUsd: usageCostUsd(c.model, usage) };
      if (res.stop_reason !== "pause_turn") break;
      messages.push({ role: "assistant", content: res.content });
    }
    const text = parts.join("").trim();
    const costUsd = usageCostUsd(c.model, usage);
    if (!text) return { ok: false, message: "La búsqueda no trajo resultados. Inténtalo de nuevo.", usage, costUsd };
    return { ok: true, text, sources: [...sources.entries()].slice(0, 12).map(([url, title]) => ({ url, title })), usage, costUsd };
  } catch (e) {
    const costUsd = usageCostUsd(c.model, usage);
    const u = usage.input || usage.output ? { usage, costUsd } : {};
    if (e instanceof Anthropic.AuthenticationError) return { ok: false, message: "La llave de Claude no es válida: revísala en Shopin › Asesor IA.", ...u };
    if (e instanceof Anthropic.RateLimitError) return { ok: false, message: "Claude está ocupado. Inténtalo en un minuto.", ...u };
    if (e instanceof Anthropic.BadRequestError) return { ok: false, message: /credit|billing/i.test(e.message) ? "La cuenta de Claude se quedó sin saldo." : `Claude rechazó el pedido: ${e.message}`, ...u };
    if (e instanceof Anthropic.APIError) return { ok: false, message: `Claude respondió con error ${e.status ?? ""}. Inténtalo de nuevo.`, ...u };
    return { ok: false, message: "No pudimos conectar con Claude. Inténtalo de nuevo.", ...u };
  }
}
