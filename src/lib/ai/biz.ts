import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { loadBundleFromDb } from "@/lib/db/bundle";
import { orderCode, partyCode } from "@/lib/db/orders";
import { coverageText, deliveryDistricts, presenceOf } from "@/lib/presence";
import { reportFrom } from "@/lib/seo/report";
import { claudeJson, claudeTools, type AiTool } from "./claude";
import type { AskAnswer, CustomerMessage, PushAdvice, ReviewPlan, ReviewReply, SalesInsight, WhoToWrite, WritePick } from "./config";
import { crmAccessFrom, crmCan, customersFrom, daysSince, firstName, hasConsent, type Customer } from "@/lib/crm";
import { BIZ_SCHEMAS, BIZ_SYSTEM } from "./prompts";
import { loadBusiness } from "./business";
import { addDays, customerStats, freeNumbers, periodTotals, productStats, reviewGoal, salesSeries, type BizSnapshot, type FreeNumbers } from "./metrics";
import { gate, loadProfile, recordUsage, type Ctx } from "./server";

/**
 * Fase A del mapa de IA: «el negocio habla». Números gratis, «Pregúntale a tu negocio» (con herramientas de solo
 * lectura, siempre filtradas por la marca) y los botones de Ventas, Pedidos y Reseñas. Solo servidor.
 */

type R<T> = { ok: true; message: string; data: T } | { ok: false; message: string };

/** Números gratis (sin IA, todos los planes). */
export async function businessNumbers(tenantId: string): Promise<FreeNumbers> {
  return freeNumbers(await loadBusiness(serviceClient(), tenantId));
}

/** Contexto estable de la marca para el asesor de negocio (va en caché). */
export async function bizContext(db: SupabaseClient, c: Ctx, snap: BizSnapshot): Promise<string> {
  const b = await loadBundleFromDb(c.slug);
  const prof = await loadProfile(db, c.tenantId);
  const presence = b ? presenceOf(b.tenant) : null;
  const ctx = {
    hoy: snap.today,
    marca: b
      ? { nombre: b.tenant.name, ciudad: b.tenant.city, instagram: b.tenant.instagram, presencia: presence?.mode, cobertura: presence ? coverageText(presence, deliveryDistricts(b.storefront.checkout?.deliveryRates)) : undefined }
      : { slug: c.slug },
    lineas: snap.lines.map((l) => l.name),
    productos: snap.products
      .filter((p) => p.status !== "draft")
      .map((p) => ({ id: p.id, nombre: p.name, linea: snap.lines.find((l) => l.id === p.line)?.name ?? p.line, agotado: p.status === "sold_out" || undefined, opciones: p.variants.map((v) => ({ opcion: v.label, precio: v.price, costo: v.cost ?? undefined })) })),
    datos: {
      ventasDesde: snap.sales[0]?.day ?? null,
      ventasRegistradas: snap.sales.length,
      clientesConPermiso: snap.consented,
      costosCargados: snap.products.some((p) => p.variants.some((v) => v.cost != null)),
    },
    perfil: prof.profile ? { publico: prof.profile.audience, zonas: prof.profile.zones, diferenciales: prof.profile.differentiators, temporadas: prof.profile.seasons, tono: prof.profile.tone } : undefined,
  };
  return `Datos de la tienda (JSON):\n${JSON.stringify(ctx)}`;
}

// ─────────── Herramientas de «Pregúntale a tu negocio» ───────────

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const day = (v: unknown, d: string) => (typeof v === "string" && DAY.test(v) ? v : d);
const int = (v: unknown, d: number, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : d;
};
const range = { desde: { type: "string", description: "Fecha inicial AAAA-MM-DD (incluida)." }, hasta: { type: "string", description: "Fecha final AAAA-MM-DD (incluida)." } };

export const BIZ_TOOLS: AiTool[] = [
  {
    name: "ventas_periodo",
    description: "Totales de ventas de un periodo (pedidos, unidades, ingresos de productos, margen, ticket promedio, ingresos por canal) y la serie por día, semana o mes. Úsala para cuánto vendí, comparar periodos, mejor mes o semana.",
    input_schema: { type: "object", properties: { ...range, agrupar: { type: "string", enum: ["dia", "semana", "mes"] } }, required: ["desde", "hasta"] },
  },
  {
    name: "productos",
    description: "Por producto: unidades e ingresos del periodo pedido, más sell-through de 30 y 90 días, margen de 90 días, stock y días de stock. Úsala para qué se vende más, qué deja más margen, qué reponer o qué no se mueve.",
    input_schema: { type: "object", properties: { ...range, orden: { type: "string", enum: ["unidades", "ingresos", "margen"] } }, required: [] },
  },
  {
    name: "clientes",
    description: "Clientes reconocidos con nombre de pila, distrito, número de compras, gasto total, primera y última compra, días desde la última y productos comprados. Sin celulares ni correos.",
    input_schema: { type: "object", properties: { orden: { type: "string", enum: ["frecuentes", "gasto", "recientes", "inactivos"] }, limite: { type: "integer" }, distrito: { type: "string" } }, required: [] },
  },
  {
    name: "distritos",
    description: "Ventas por distrito (o recojo en tienda) en un periodo: pedidos e ingresos. Solo pedidos de la web.",
    input_schema: { type: "object", properties: range, required: ["desde", "hasta"] },
  },
  {
    name: "pedidos",
    description: "Pedidos de la web de un periodo con número, fecha, estado, cliente (nombre de pila), distrito, total y productos. Estados: new, preparing, ready, waiting, in_transit, delivered.",
    input_schema: { type: "object", properties: { ...range, estado: { type: "string" }, limite: { type: "integer" } }, required: [] },
  },
  {
    name: "resenas",
    description: "Reseñas: promedio, cantidad publicada, meta y cuántas de 5 estrellas faltan, tasa de reseñas por pedido entregado, pedidos entregados sin reseña y las últimas reseñas con su texto.",
    input_schema: { type: "object", properties: {}, required: [] },
  },
  {
    name: "google",
    description: "Resultados en Google Search Console de los últimos N días contra los N anteriores: clics, impresiones, posición, búsquedas y páginas principales.",
    input_schema: { type: "object", properties: { dias: { type: "integer", enum: [7, 28, 90] } }, required: [] },
  },
  {
    name: "visitas",
    description: "Visitas a la tienda por semana en un periodo y la conversión (pedidos de la web ÷ visitas).",
    input_schema: { type: "object", properties: range, required: ["desde", "hasta"] },
  },
  {
    name: "citas",
    description: "Citas agendadas en un periodo por estado y por tipo.",
    input_schema: { type: "object", properties: range, required: ["desde", "hasta"] },
  },
];

const countBy = <T,>(arr: T[], key: (x: T) => string) => arr.reduce<Record<string, number>>((a, x) => ((a[key(x)] = (a[key(x)] ?? 0) + 1), a), {});

async function runTool(db: SupabaseClient, c: Ctx, snap: BizSnapshot, name: string, input: Record<string, unknown>): Promise<string> {
  const t = snap.today;
  const from = day(input.desde, addDays(t, -29));
  const to = day(input.hasta, t);
  switch (name) {
    case "ventas_periodo": {
      const by = input.agrupar === "dia" ? "day" : input.agrupar === "mes" ? "month" : "week";
      return JSON.stringify({ totales: periodTotals(snap, from, to), serie: salesSeries(snap, from, to, by).slice(-60) });
    }
    case "productos": {
      const stats = productStats(snap);
      const per = new Map<string, { unidades: number; ingresos: number }>();
      for (const s of snap.sales) {
        if (s.day < from || s.day > to) continue;
        for (const l of s.lines) {
          const x = per.get(l.product) ?? { unidades: 0, ingresos: 0 };
          x.unidades += l.qty;
          x.ingresos = Math.round((x.ingresos + l.qty * l.price) * 100) / 100;
          per.set(l.product, x);
        }
      }
      const rows = stats.map((p) => ({ ...p, periodo: per.get(p.id) ?? { unidades: 0, ingresos: 0 } }));
      const o = input.orden === "ingresos" ? (p: (typeof rows)[number]) => p.periodo.ingresos : input.orden === "margen" ? (p: (typeof rows)[number]) => p.margin90 ?? -1 : (p: (typeof rows)[number]) => p.periodo.unidades;
      return JSON.stringify({ periodo: { desde: from, hasta: to }, productos: rows.sort((a, b) => o(b) - o(a)).slice(0, 60) });
    }
    case "clientes": {
      let list = customerStats(snap);
      if (typeof input.distrito === "string" && input.distrito.trim()) {
        const d = input.distrito.trim().toLowerCase();
        list = list.filter((x) => (x.district ?? "").toLowerCase().includes(d));
      }
      const ord = input.orden;
      list.sort((a, b) => (ord === "gasto" ? b.spent - a.spent : ord === "recientes" ? b.last.localeCompare(a.last) : ord === "inactivos" ? (b.orders > 1 ? 1 : 0) - (a.orders > 1 ? 1 : 0) || b.daysSince - a.daysSince : b.orders - a.orders || b.spent - a.spent));
      const recurrent = list.filter((x) => x.orders > 1).length;
      return JSON.stringify({ total: list.length, recurrentes: recurrent, clientes: list.slice(0, int(input.limite, 15, 1, 30)) });
    }
    case "distritos": {
      const m = new Map<string, { pedidos: number; ingresos: number }>();
      for (const s of snap.sales) {
        if (s.kind === "manual" || s.day < from || s.day > to) continue;
        const k = s.district ?? "Sin distrito";
        const x = m.get(k) ?? { pedidos: 0, ingresos: 0 };
        x.pedidos += 1;
        x.ingresos = Math.round((x.ingresos + s.lines.reduce((a, l) => a + l.qty * l.price, 0)) * 100) / 100;
        m.set(k, x);
      }
      return JSON.stringify({ periodo: { desde: from, hasta: to }, distritos: [...m.entries()].map(([distrito, v]) => ({ distrito, ...v })).sort((a, b) => b.ingresos - a.ingresos) });
    }
    case "pedidos": {
      const est = typeof input.estado === "string" ? input.estado : "";
      const list = snap.sales.filter((s) => s.kind !== "manual" && s.day >= from && s.day <= to && (!est || s.status === est));
      return JSON.stringify({
        total: list.length,
        porEstado: countBy(list, (s) => s.status),
        pedidos: list.slice(-int(input.limite, 20, 1, 40)).reverse().map((s) => ({ ref: s.ref, fecha: s.day, estado: s.status, cliente: s.customer, distrito: s.district, total: s.total, productos: s.lines.map((l) => `${l.name}${l.qty > 1 ? ` x${l.qty}` : ""}`) })),
      });
    }
    case "resenas": {
      const g = reviewGoal(snap);
      const pname = (id: string) => snap.products.find((p) => p.id === id)?.name ?? id;
      return JSON.stringify({ ...g, porEstrellas: countBy(snap.reviews.filter((r) => r.status === "approved"), (r) => String(r.rating)), sinReseña: snap.reviewable.slice(0, 15), ultimas: snap.reviews.slice(0, 20).map((r) => ({ estrellas: r.rating, texto: r.body, producto: pname(r.product), fecha: r.day, estado: r.status, respondida: r.replied })) });
    }
    case "google": {
      const n = [7, 28, 90].includes(Number(input.dias)) ? Number(input.dias) : 28;
      const { data } = await db.rpc("seo_report", { tenant_slug: c.slug, n_days: n });
      const r = reportFrom(data);
      if (!r || r.google?.status !== "ok") return JSON.stringify({ estado: "Search Console no está conectado o no tiene datos todavía." });
      return JSON.stringify({ periodo: `${r.from} a ${r.to}`, anterior: `${r.prev_from} a ${r.prev_to}`, totales: r.totals, marca: r.brand, busquedas: r.queries.slice(0, 20), paginas: r.pages.slice(0, 10) });
    }
    case "visitas": {
      const weeks = new Map<string, { semana: string; visitas: number; pedidosWeb: number }>();
      const wk = (d: string) => addDays(d, -((new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7));
      for (const v of snap.traffic) {
        if (v.day < from || v.day > to) continue;
        const x = weeks.get(wk(v.day)) ?? { semana: wk(v.day), visitas: 0, pedidosWeb: 0 };
        x.visitas += v.visits;
        weeks.set(x.semana, x);
      }
      for (const s of snap.sales) {
        if (s.kind === "manual" || s.day < from || s.day > to) continue;
        const x = weeks.get(wk(s.day)) ?? { semana: wk(s.day), visitas: 0, pedidosWeb: 0 };
        x.pedidosWeb += 1;
        weeks.set(x.semana, x);
      }
      const rows = [...weeks.values()].sort((a, b) => a.semana.localeCompare(b.semana));
      const v = rows.reduce((a, r) => a + r.visitas, 0);
      const o = rows.reduce((a, r) => a + r.pedidosWeb, 0);
      return JSON.stringify({ visitas: v, pedidosWeb: o, conversion: v ? `${Math.round((o / v) * 1000) / 10}%` : null, semanas: rows.slice(-30) });
    }
    case "citas": {
      const list = snap.appointments.filter((a) => a.day >= from && a.day <= to);
      return JSON.stringify({ total: list.length, porEstado: countBy(list, (a) => a.status), porTipo: countBy(list, (a) => a.type || "Cita") });
    }
    default:
      return JSON.stringify({ error: "Herramienta desconocida." });
  }
}

/** Pantalla desde donde se pregunta (para que la respuesta tenga contexto). */
export type AskScreen = { path: string; title?: string };

/** «Pregúntale a tu negocio»: responde con las herramientas de solo lectura y guarda la conversación. */
export async function askBusiness(c: Ctx, question: string, history: { q: string; a: string }[], screen: AskScreen | null): Promise<R<AskAnswer & { credits: number; id: number | null }>> {
  const db = serviceClient();
  const g = await gate(db, c, "ask", false);
  if (!g.ok) return g;
  const snap = await loadBusiness(db, c.tenantId);
  const context = await bizContext(db, c, snap);
  const turns: { role: "user" | "assistant"; text: string }[] = [];
  for (const h of history.slice(-4)) turns.push({ role: "user", text: h.q }, { role: "assistant", text: h.a });
  const where = screen?.path ? ` (pregunta hecha desde la pantalla ${screen.title ? `«${screen.title}» ` : ""}${screen.path})` : "";
  turns.push({ role: "user", text: `${question}${where}` });
  const model = g.cfg.models.ask;
  const r = await claudeTools<AskAnswer>({ model, system: BIZ_SYSTEM.ask, context, turns, tools: BIZ_TOOLS, run: (n, i) => runTool(db, c, snap, n, i), schema: BIZ_SCHEMAS.ask, effort: "medium", maxTokens: 16000 });
  const credits = await recordUsage(db, c.tenantId, c.userId, "ask", model, r, true);
  if (!r.ok) return r;
  const data: AskAnswer = { answer: r.data.answer, numbers: r.data.numbers.slice(0, 6), todo: r.data.todo.slice(0, 3), followups: r.data.followups.slice(0, 3) };
  // Historial (migración 0048): si falta, la respuesta igual llega.
  const ins = await db.from("ai_items").insert({ tenant_id: c.tenantId, kind: "chat", target: screen?.path?.slice(0, 120) ?? null, content: { q: question, ...data }, credits, created_by: c.userId }).select("id").maybeSingle();
  return { ok: true, message: `Listo (${credits} créditos).`, data: { ...data, credits, id: (ins.data?.id as number | undefined) ?? null } };
}

export type ChatItem = { id: number; createdAt: string; q: string; answer: AskAnswer; credits: number };

/** Últimas preguntas guardadas (para volver a verlas sin gastar). */
export async function recentChats(tenantId: string): Promise<ChatItem[]> {
  const { data, error } = await serviceClient().from("ai_items").select("id, created_at, credits, content").eq("tenant_id", tenantId).eq("kind", "chat").neq("status", "discarded").order("created_at", { ascending: false }).limit(20);
  if (error) return [];
  return (data ?? []).map((r) => {
    const x = r.content as AskAnswer & { q: string };
    return { id: r.id as number, createdAt: r.created_at as string, q: x.q, answer: { answer: x.answer, numbers: x.numbers ?? [], todo: x.todo ?? [], followups: x.followups ?? [] }, credits: Number(r.credits ?? 0) };
  });
}

// ─────────── Botones de Ventas ───────────

async function simple<T>(c: Ctx, action: "sales" | "push" | "reviewPlan", task: (snap: BizSnapshot) => Promise<string> | string, effort: "low" | "medium" = "medium"): Promise<R<T & { credits: number }>> {
  const db = serviceClient();
  const g = await gate(db, c, action, false);
  if (!g.ok) return g;
  const snap = await loadBusiness(db, c.tenantId);
  const context = await bizContext(db, c, snap);
  const model = g.cfg.models[action];
  const r = await claudeJson<T>({ model, system: BIZ_SYSTEM[action], context, task: await task(snap), schema: BIZ_SCHEMAS[action], effort });
  const credits = await recordUsage(db, c.tenantId, c.userId, action, model, r, true);
  if (!r.ok) return r;
  return { ok: true, message: `Listo (${credits} créditos).`, data: { ...r.data, credits } };
}

/** «Explícame mis ventas»: 30 días contra los 30 anteriores y el mismo periodo del año pasado. */
export function explainSales(c: Ctx) {
  return simple<SalesInsight>(c, "sales", async (snap) => {
    const t = snap.today;
    const f30 = addDays(t, -29);
    const byProduct = (from: string, to: string) => {
      const m = new Map<string, number>();
      for (const s of snap.sales) if (s.day >= from && s.day <= to) for (const l of s.lines) m.set(l.name, (m.get(l.name) ?? 0) + l.qty);
      return Object.fromEntries([...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, 15));
    };
    const visits = (from: string, to: string) => snap.traffic.filter((v) => v.day >= from && v.day <= to).reduce((a, v) => a + v.visits, 0);
    const { data } = await serviceClient().rpc("seo_report", { tenant_slug: c.slug, n_days: 28 });
    const g = reportFrom(data);
    const nums = {
      ultimos30: periodTotals(snap, f30, t),
      anteriores30: periodTotals(snap, addDays(f30, -30), addDays(f30, -1)),
      mismoPeriodoAñoPasado: periodTotals(snap, addDays(f30, -365), addDays(t, -365)),
      semanas: salesSeries(snap, addDays(t, -83), t, "week"),
      unidadesPorProducto: { ultimos30: byProduct(f30, t), anteriores30: byProduct(addDays(f30, -30), addDays(f30, -1)) },
      visitas: { ultimos30: visits(f30, t), anteriores30: visits(addDays(f30, -30), addDays(f30, -1)) },
      google: g && g.google?.status === "ok" ? { clics: g.totals.clicks, clicsAntes: g.totals.prev_clicks, impresiones: g.totals.impressions, impresionesAntes: g.totals.prev_impressions } : null,
    };
    return `Números de ventas (JSON): ${JSON.stringify(nums)}\n\nExplícame mis ventas.`;
  });
}

/** «Qué empujar y qué reponer». */
export function pushAdvice(c: Ctx) {
  return simple<PushAdvice>(c, "push", (snap) => `Números por producto (JSON): ${JSON.stringify(productStats(snap))}\n\n¿Qué empujo y qué repongo?`);
}

/** «Plan para conseguir más reseñas». */
export function reviewPlan(c: Ctx) {
  return simple<ReviewPlan>(c, "reviewPlan", (snap) => {
    const low = snap.reviews.filter((r) => r.rating <= 3).slice(0, 10).map((r) => ({ estrellas: r.rating, texto: r.body, fecha: r.day }));
    return `Reseñas (JSON): ${JSON.stringify({ ...reviewGoal(snap), entregadosSinReseña: snap.reviewable.slice(0, 30), malasRecientes: low })}\n\nArma mi plan para conseguir más reseñas.`;
  });
}

// ─────────── Pedidos y Reseñas ───────────

const STATUS_ES: Record<string, string> = { new: "nuevo", preparing: "en preparación", ready: "listo", waiting: "esperando delivery", in_transit: "en tránsito", delivered: "entregado", cancelled: "cancelado" };

/** «Escribirle al cliente»: mensaje según el estado del pedido. El celular lo agrega el navegador. */
export async function customerMessage(c: Ctx, orderId: string): Promise<R<CustomerMessage & { credits: number }>> {
  const db = serviceClient();
  const g = await gate(db, c, "message", false);
  if (!g.ok) return g;
  const { data: o } = await db.from("orders").select("number, kind, status, payment_status, payment_method, customer, delivery, items, party, total, created_at").eq("tenant_id", c.tenantId).eq("id", orderId).maybeSingle();
  if (!o) return { ok: false, message: "No encontramos ese pedido." };
  const b = await loadBundleFromDb(c.slug);
  const cust = (o.customer ?? {}) as { name?: string };
  const del = (o.delivery ?? {}) as { mode?: string; date?: string; district?: string; local?: { name?: string } };
  const info = {
    tienda: b?.tenant.name ?? c.slug,
    pedido: o.kind === "party" ? partyCode(o.number as number, o.party) : `#${orderCode(o.number as number)}`,
    cliente: (cust.name ?? "").trim().split(/\s+/)[0] || null,
    estado: STATUS_ES[o.status as string] ?? o.status,
    pago: o.payment_status === "paid" ? "pagado" : o.payment_status === "pending" ? `pendiente (${o.payment_method ?? ""})` : o.payment_status,
    entrega: del.mode === "pickup" ? `recojo${del.local?.name ? ` en ${del.local.name}` : ""}` : `delivery a ${del.district ?? "su distrito"}`,
    fechaDeseada: del.date ?? null,
    productos: (Array.isArray(o.items) ? o.items : []).map((i: { name?: string; qty?: number }) => `${i.name ?? ""}${Number(i.qty) > 1 ? ` x${i.qty}` : ""}`),
    total: Number(o.total) || 0,
  };
  const model = g.cfg.models.message;
  const r = await claudeJson<CustomerMessage>({ model, system: BIZ_SYSTEM.message, context: `Tienda: ${info.tienda}`, task: `Pedido (JSON): ${JSON.stringify(info)}\n\nEscribe el mensaje de WhatsApp para este cliente.`, schema: BIZ_SCHEMAS.message, effort: "low", maxTokens: 4000 });
  const credits = await recordUsage(db, c.tenantId, c.userId, "message", model, r, true);
  if (!r.ok) return r;
  return { ok: true, message: `Listo (${credits} créditos).`, data: { ...r.data, credits } };
}

/** «Responder esta reseña». */
export async function replyReview(c: Ctx, reviewId: string): Promise<R<ReviewReply & { credits: number }>> {
  const db = serviceClient();
  const g = await gate(db, c, "reply", false);
  if (!g.ok) return g;
  const { data: rv } = await db.from("reviews").select("rating, body, author_name, products(name)").eq("tenant_id", c.tenantId).eq("id", reviewId).maybeSingle();
  if (!rv) return { ok: false, message: "No encontramos esa reseña." };
  const b = await loadBundleFromDb(c.slug);
  const info = { tienda: b?.tenant.name ?? c.slug, estrellas: rv.rating, texto: rv.body ?? "(solo estrellas)", firma: String(rv.author_name ?? "").trim().split(/\s+/)[0], producto: (rv.products as { name?: string } | null)?.name ?? "" };
  const model = g.cfg.models.reply;
  const r = await claudeJson<ReviewReply>({ model, system: BIZ_SYSTEM.reply, context: `Tienda: ${info.tienda}`, task: `Reseña (JSON): ${JSON.stringify(info)}\n\nEscribe la respuesta pública.`, schema: BIZ_SCHEMAS.reply, effort: "low", maxTokens: 4000 });
  const credits = await recordUsage(db, c.tenantId, c.userId, "reply", model, r, true);
  if (!r.ok) return r;
  return { ok: true, message: `Listo (${credits} créditos).`, data: { ...r.data, credits } };
}

export { freeNumbers, type FreeNumbers };

// ─────────── Clientes ───────────

/**
 * «¿A quién le escribo esta semana?». Solo clientes con permiso de promociones y con el plan que abre «Escribir».
 * Claude recibe alias (c1, c2…), nombre de pila, compras y fechas; el celular se agrega aquí al volver.
 */
export async function whoToWrite(c: Ctx): Promise<R<{ headline: string; picks: WritePick[]; credits: number }>> {
  const db = serviceClient();
  const acc = await db.rpc("crm_access", { tenant_slug: c.slug });
  if (acc.error || !acc.data) return { ok: false, message: "Clientes aún no está activado (falta la migración 0045)." };
  if (!crmCan(crmAccessFrom(acc.data), "write")) return { ok: false, message: "«Escribir» a tus clientes se abre con un plan superior (Ajustes › Suscripción)." };
  const g = await gate(db, c, "whoToWrite", false);
  if (!g.ok) return g;
  const [list, settings] = await Promise.all([db.rpc("crm_customers", { tenant_slug: c.slug }), db.from("crm_settings").select("coupon").eq("tenant_id", c.tenantId).maybeSingle()]);
  const now = Date.now();
  const all = customersFrom(list.data).filter(hasConsent);
  if (!all.length) return { ok: false, message: "Todavía ningún cliente aceptó promociones. Se marca en el checkout o a mano en Clientes." };
  // Los 40 más interesantes: más compras y más días sin volver primero; los que ya recibieron mensaje hace poco al final.
  const score = (x: Customer) => (daysSince(x.lastAt, now) ?? 0) + x.orders * 25 - (x.contactedAt && (daysSince(x.contactedAt, now) ?? 99) < 21 ? 200 : 0);
  const cand = [...all].sort((a, b) => score(b) - score(a)).slice(0, 40);
  const alias = new Map(cand.map((x, i) => [`c${i + 1}`, x]));
  const rows = cand.map((x, i) => ({ id: `c${i + 1}`, nombre: firstName(x.name) || "(sin nombre)", compras: x.orders, gastado: x.spent, primera: x.firstAt?.slice(0, 10), ultima: x.lastAt?.slice(0, 10), diasSinComprar: daysSince(x.lastAt, now), ultimoMensajeHaceDias: daysSince(x.contactedAt, now), productos: x.products.slice(0, 6) }));
  const snap = await loadBusiness(db, c.tenantId, 120);
  const context = await bizContext(db, c, snap);
  const model = g.cfg.models.whoToWrite;
  const coupon = (settings.data?.coupon as string | null) ?? "";
  const r = await claudeJson<WhoToWrite>({ model, system: BIZ_SYSTEM.whoToWrite, context, task: `Cupón vigente: ${coupon || "(ninguno)"}\nClientes con permiso (JSON): ${JSON.stringify(rows)}\n\n¿A quién le escribo esta semana?`, schema: BIZ_SCHEMAS.whoToWrite, effort: "medium" });
  const credits = await recordUsage(db, c.tenantId, c.userId, "whoToWrite", model, r, true);
  if (!r.ok) return r;
  const picks = r.data.picks.slice(0, 10).flatMap((p) => {
    const x = alias.get(p.id);
    return x ? [{ name: x.name ?? "", phone: x.phone, why: p.why, message: p.message }] : [];
  });
  return { ok: true, message: `Listo (${credits} créditos).`, data: { headline: r.data.headline, picks, credits } };
}
