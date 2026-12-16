import type { SupabaseClient } from "@supabase/supabase-js";
import { serviceClient } from "@/lib/db/service";
import { validDomain } from "@/lib/hosts";
import { sendAlert, channelReady } from "@/lib/alerts/channels";
import type { AlertMessage } from "@/lib/alerts/message";
import { meters, usageFromRpc } from "@/lib/plans";
import { SHOPIN_NAME } from "@/lib/shopin/mode";
import { checkDomain, listBrands } from "@/lib/shopin/data";
import { launchState } from "@/lib/shopin/launch";
import { AVISO_LABEL, wants, type AvisoChannel, type AvisoKind } from "./config";
import { loadPeople, migrateShopinChat, type Person } from "./people";

/**
 * Revisión de Shopin (cron cada 15 minutos, /shopin/cron/avisos). Mira toda la plataforma y avisa a cada
 * usuario lo que eligió en Shopin › Avisos.
 *
 * Dos tipos de hallazgo:
 * - Situaciones (tienda caída, cron caído, reclamo vencido...): quedan abiertas en platform_alert_state;
 *   avisan una sola vez al empezar y otra vez cuando se arreglan.
 * - Hechos (marca nueva, primer pedido, accesos, avisos de plan): avisan una vez y nunca se repiten.
 * La primera corrida solo registra los hechos que ya pasaron, sin avisar (para no mandar el historial entero).
 * El resumen diario sale en la primera corrida desde las 9:00 a. m. de Lima.
 */

const DAY = 86_400_000;
const IG_STALE_H = 36;
const SETTINGS_KEY = "avisos";

type Finding = {
  key: string;
  kind: AvisoKind;
  tenantId: string | null;
  title: string;
  lines: string[];
  path: string;
  /** Revisiones seguidas antes de avisar (la tienda caída espera a la 2.ª para no avisar por un tropiezo). */
  strikes?: number;
  /** Texto del aviso cuando se arregla. */
  fixed?: string;
};

type BrandLite = { id: string; slug: string; name: string; status: string; domain: string | null; launchedAt: string | null; createdAt: string };

type StateRow = { key: string; kind: AvisoKind; tenant_id: string | null; open: boolean; strikes: number; title: string; detail: { lines?: string[]; path?: string; fixed?: string }; notified_at: string | null; first_at: string };

export type RunResult = { checked: AvisoKind[]; opened: string[]; closed: string[]; events: string[]; sent: number; failed: number; digest: boolean; bootstrap: boolean };

/** Hora de Lima (UTC−5, sin horario de verano). */
const limaNow = (now = Date.now()) => new Date(now - 5 * 3600_000);
export const limaDate = (now = Date.now()) => limaNow(now).toISOString().slice(0, 10);

const ago = (iso: string, now = Date.now()) => {
  const min = Math.max(0, Math.round((now - Date.parse(iso)) / 60_000));
  if (min < 60) return `${min} min`;
  const h = Math.round(min / 60);
  return h < 48 ? `${h} h` : `${Math.round(h / 24)} días`;
};

async function brandsLite(db: SupabaseClient): Promise<BrandLite[]> {
  const [tenants, accounts, docs] = await Promise.all([
    db.from("tenants").select("id, slug, name, domains, created_at").order("created_at"),
    db.from("tenant_accounts").select("tenant_id, status, launched_at"),
    db.from("site_docs").select("tenant_id, domain:body->>domain").eq("kind", "tenant").eq("stage", "published"),
  ]);
  if (tenants.error) throw new Error(tenants.error.message);
  const acc = new Map(((accounts.data ?? []) as { tenant_id: string; status: string; launched_at: string | null }[]).map((a) => [a.tenant_id, a]));
  const dom = new Map(((docs.data ?? []) as { tenant_id: string; domain: string | null }[]).map((d) => [d.tenant_id, d.domain ?? ""]));
  return ((tenants.data ?? []) as { id: string; slug: string; name: string; domains: string[]; created_at: string }[]).map((t) => ({
    id: t.id,
    slug: t.slug,
    name: t.name,
    status: acc.get(t.id)?.status ?? "pilot",
    domain: validDomain(dom.get(t.id)) ?? (t.domains ?? []).map((d) => validDomain(d)).find(Boolean) ?? null,
    launchedAt: acc.get(t.id)?.launched_at ?? null,
    createdAt: t.created_at,
  }));
}

// ─────────── Situaciones (abiertas o cerradas) ───────────

type Check = { kind: AvisoKind; run: () => Promise<Finding[]> };

function situationChecks(db: SupabaseClient, brands: BrandLite[]): Check[] {
  const live = brands.filter((b) => b.status !== "closed");
  const name = new Map(brands.map((b) => [b.id, b]));
  const ficha = (id: string | null) => (id && name.get(id) ? `/app/m/${name.get(id)!.slug}` : "/app");
  return [
    {
      kind: "store_down",
      run: async () => {
        const doms = live.filter((b) => b.domain);
        const res = await Promise.all(doms.map((b) => checkDomain(b.domain!)));
        return res.flatMap((r, i) => {
          if (r.ok) return [];
          const b = doms[i];
          return [{
            key: `down:${b.id}`, kind: "store_down" as const, tenantId: b.id, strikes: 2, path: "/app/salud",
            title: `${b.name}: la tienda no responde`,
            lines: [`${r.domain} ${r.status ? `responde con error ${r.status}` : "no contesta"}.`, "Revisa el último deploy en Vercel y el dominio."],
            fixed: `${b.name}: la tienda volvió a responder (${r.domain}).`,
          }];
        });
      },
    },
    {
      kind: "alerts_failing",
      run: async () => {
        const since = new Date(Date.now() - 2 * 3600_000).toISOString();
        const stuck = new Date(Date.now() - 15 * 60_000).toISOString();
        const [failed, pending] = await Promise.all([
          db.from("alert_outbox").select("tenant_id, channel, last_error").eq("status", "failed").gte("created_at", since),
          db.from("alert_outbox").select("tenant_id, channel").in("status", ["pending", "sending"]).lt("created_at", stuck).gte("created_at", new Date(Date.now() - 3 * DAY).toISOString()),
        ]);
        if (failed.error || pending.error) throw new Error((failed.error ?? pending.error)!.message);
        const by = new Map<string, { failed: number; pending: number; errors: Set<string> }>();
        for (const r of failed.data ?? []) {
          const x = by.get(r.tenant_id) ?? { failed: 0, pending: 0, errors: new Set<string>() };
          x.failed += 1;
          if (r.last_error) x.errors.add(String(r.last_error).slice(0, 120));
          by.set(r.tenant_id, x);
        }
        for (const r of pending.data ?? []) {
          const x = by.get(r.tenant_id) ?? { failed: 0, pending: 0, errors: new Set<string>() };
          x.pending += 1;
          by.set(r.tenant_id, x);
        }
        return [...by].map(([tid, x]) => {
          const n = name.get(tid)?.name ?? "Una marca";
          return {
            key: `alerts:${tid}`, kind: "alerts_failing" as const, tenantId: tid, path: ficha(tid),
            title: `${n}: fallan avisos de pedidos`,
            lines: [
              ...(x.failed ? [`${x.failed} ${x.failed === 1 ? "aviso falló" : "avisos fallaron"} en las últimas 2 horas.`] : []),
              ...(x.pending ? [`${x.pending} ${x.pending === 1 ? "aviso sigue" : "avisos siguen"} en cola hace más de 15 minutos (¿el cron de la marca corre?).`] : []),
              ...[...x.errors].slice(0, 3).map((e) => `· ${e}`),
              "Los pedidos están guardados; revisa Notificaciones de la marca.",
            ],
            fixed: `${n}: los avisos de pedidos vuelven a salir bien.`,
          };
        });
      },
    },
    {
      kind: "cron_down",
      run: async () => {
        const { data, error } = await db.rpc("shopin_alert_crons");
        if (error) throw new Error(error.message);
        const rows = (data ?? []) as { jobname: string; url: string | null; active: boolean; last_status: string | null; last_run: string | null }[];
        const stale = Date.now() - 10 * 60_000;
        return rows.flatMap((c) => {
          const problem = !c.active
            ? "está apagado"
            : !c.last_run
              ? "todavía no corrió"
              : Date.parse(c.last_run) < stale
                ? `no corre hace ${ago(c.last_run)}`
                : c.last_status && c.last_status !== "succeeded"
                  ? `dio error en la última corrida (${c.last_status})`
                  : null;
          if (!problem) return [];
          const b = brands.find((x) => c.jobname === `alertas-${x.slug}` || (c.url && x.domain && c.url.includes(x.domain)));
          return [{
            key: `cron:${c.jobname}`, kind: "cron_down" as const, tenantId: b?.id ?? null, path: ficha(b?.id ?? null),
            title: `${b?.name ?? c.jobname}: el cron de avisos ${problem}`,
            lines: [`Cron «${c.jobname}»${c.url ? ` → ${c.url}` : ""}.`, "Sin este cron, los avisos de pedidos que fallan no se reintentan."],
            fixed: `${b?.name ?? c.jobname}: el cron de avisos vuelve a correr bien.`,
          }];
        });
      },
    },
    {
      kind: "instagram",
      run: async () => {
        const { data, error } = await db.from("ig_accounts").select("tenant_id, username, status, last_error, last_sync_at, token_expires_at");
        if (error) throw new Error(error.message);
        const liveIds = new Set(live.map((b) => b.id));
        return (data ?? []).flatMap((r) => {
          if (!liveIds.has(r.tenant_id)) return [];
          const stale = !r.last_sync_at || Date.now() - Date.parse(r.last_sync_at) > IG_STALE_H * 3600_000;
          const expiring = r.token_expires_at && Date.parse(r.token_expires_at) - Date.now() < 7 * DAY;
          const problem = r.status === "disconnected" ? "está desconectado" : r.status === "error" ? "da error" : expiring ? "tiene el permiso por vencer" : stale ? `no sincroniza hace ${r.last_sync_at ? ago(r.last_sync_at) : "mucho"}` : null;
          if (!problem) return [];
          const n = name.get(r.tenant_id)?.name ?? "Una marca";
          return [{
            key: `ig:${r.tenant_id}`, kind: "instagram" as const, tenantId: r.tenant_id, path: ficha(r.tenant_id),
            title: `${n}: Instagram @${r.username} ${problem}`,
            lines: [...(r.last_error ? [String(r.last_error).slice(0, 200)] : []), "La marca lo reconecta en Admin › Instagram."],
            fixed: `${n}: Instagram @${r.username} vuelve a sincronizar.`,
          }];
        });
      },
    },
    {
      kind: "usage_near",
      run: async () => {
        const out: Finding[] = [];
        for (const b of live) {
          const { data, error } = await db.rpc("tenant_usage", { tenant_slug: b.slug });
          if (error) throw new Error(error.message);
          const u = usageFromRpc(data);
          if (!u) continue;
          for (const m of meters(u)) {
            if ((m.key !== "storage" && m.key !== "video") || m.level === "ok") continue;
            out.push({
              key: `usage:${b.id}:${m.key}`, kind: "usage_near", tenantId: b.id, path: `/app/m/${b.slug}`,
              title: `${b.name}: ${m.label.toLowerCase()} al ${m.pct} %`,
              lines: [`${m.text} (plan ${u.plan}${u.comped ? ", gratis" : ""}).`, ...(m.left ? [m.left] : [])],
              fixed: `${b.name}: ${m.label.toLowerCase()} volvió a tener espacio.`,
            });
          }
        }
        return out;
      },
    },
    {
      kind: "no_orders",
      run: async () => {
        const { data, error } = await db.rpc("shopin_last_orders");
        if (error) throw new Error(error.message);
        const last = new Map(((data ?? []) as { tenant_id: string; last_at: string }[]).map((r) => [r.tenant_id, r.last_at]));
        const limit = Date.now() - 14 * DAY;
        return brands.flatMap((b) => {
          if (b.status !== "active" || !b.launchedAt || Date.parse(b.launchedAt) > limit) return [];
          const at = last.get(b.id);
          if (at && Date.parse(at) > limit) return [];
          return [{
            key: `quiet:${b.id}`, kind: "no_orders" as const, tenantId: b.id, path: `/app/m/${b.slug}`,
            title: `${b.name}: ${at ? `sin pedidos web hace ${ago(at)}` : "todavía sin pedidos web"}`,
            lines: ["Mira Oportunidades: puede que le falte tráfico, fotos o algo en el checkout."],
          }];
        });
      },
    },
    {
      kind: "complaint_late",
      run: async () => {
        const { data, error } = await db.from("complaints").select("id, tenant_id, code, kind, created_at").eq("status", "open").lt("created_at", new Date(Date.now() - 7 * DAY).toISOString());
        if (error) throw new Error(error.message);
        return (data ?? []).map((c) => {
          const n = name.get(c.tenant_id)?.name ?? "Una marca";
          const left = 30 - Math.floor((Date.now() - Date.parse(c.created_at)) / DAY);
          return {
            key: `complaint:${c.id}`, kind: "complaint_late" as const, tenantId: c.tenant_id, path: ficha(c.tenant_id),
            title: `${n}: ${c.kind === "queja" ? "queja" : "reclamo"} ${c.code} sin responder hace ${ago(c.created_at)}`,
            lines: [left > 0 ? `Quedan ${left} días del plazo legal de 30.` : "Ya pasó el plazo legal de 30 días.", "La marca lo responde en Admin › Reclamaciones."],
            fixed: `${n}: ${c.kind === "queja" ? "la queja" : "el reclamo"} ${c.code} ya tiene respuesta.`,
          };
        });
      },
    },
  ];
}

/** Lo que solo va en el resumen diario (no avisa al momento). */
const DIGEST_ONLY: AvisoKind[] = ["no_orders"];

// ─────────── Hechos (avisan una vez) ───────────

const ACTION: Record<string, string> = {
  login: "entró a Shopin",
  "password.reset_requested": "pidió cambiar su contraseña de Shopin",
  "tenant.ga_property": "cambió el ID de Google Analytics",
  "cost.added": "agregó un costo",
  "cost.deleted": "borró un costo",
  "cost.usd_rate": "cambió el tipo de cambio",
  "cron.scheduled": "programó el cron de avisos",
  "cron.secret_viewed": "vio el secreto del cron",
  "tenant.base_domain": "cambió el dominio",
  "orders.test_deleted": "borró los pedidos de prueba",
  "tenant.go_live": "pasó la tienda a producción",
  "tenant.video_module": "cambió el módulo de videos",
  "service.created": "creó un servicio adicional",
  "service.saved": "editó un servicio adicional",
  "service.deleted": "borró un servicio adicional",
  "service.order_accept": "aceptó un pedido de servicio",
  "service.order_reject": "rechazó un pedido de servicio",
  "service.order_done": "marcó un servicio como entregado",
  "service.order_cancel": "canceló un servicio",
  "service.order_extend": "registró un pago manual de servicio",
};
/** Del registro no se avisa: la marca nueva tiene su propio aviso y marcar pasos de la lista es rutina. */
const QUIET_ACTIONS = new Set(["tenant.created", "launch.step_marked", "launch.step_unmarked", "service.order_note"]);

const PLAN_NOTICE: Record<string, string> = {
  near: "está cerca del tope de su plan",
  over: "pasó el tope de su plan",
  scheduled: "tiene un cambio de plan programado",
  remind7: "cambia de plan en 7 días",
  remind1: "cambia de plan mañana",
  changed: "cambió de plan",
  srv_paid: "pagó un servicio adicional",
  srv_ok: "recibió la confirmación de un servicio",
  srv_no: "recibió el rechazo de un servicio",
  srv_done: "recibió un servicio terminado",
  srv_failed: "no pudo renovar un servicio",
  srv_paused: "tiene un servicio en pausa por falta de pago",
};

type Event = Finding & { actor?: string | null };

async function events(db: SupabaseClient, brands: BrandLite[]): Promise<{ list: Event[]; checked: AvisoKind[] }> {
  const name = new Map(brands.map((b) => [b.id, b]));
  const since = new Date(Date.now() - 3 * DAY).toISOString();
  const list: Event[] = [];
  const checked: AvisoKind[] = ["brand_new"];

  for (const b of brands) {
    if (b.createdAt < since) continue;
    list.push({ key: `brand_new:${b.id}`, kind: "brand_new", tenantId: b.id, path: `/app/m/${b.slug}`, title: `Marca nueva: ${b.name}`, lines: [`Slug «${b.slug}». Su lista de lanzamiento está en la Ficha.`] });
  }

  // Primer pedido web después del lanzamiento.
  const launched = brands.filter((b) => b.status === "active" && b.launchedAt);
  const firsts = await Promise.all(
    launched.map((b) => db.from("orders").select("id, number, created_at").eq("tenant_id", b.id).gte("created_at", b.launchedAt!).order("created_at").limit(1).maybeSingle()),
  );
  if (firsts.every((r) => !r.error)) {
    checked.push("first_order");
    firsts.forEach((r, i) => {
      if (!r.data) return;
      const b = launched[i];
      list.push({ key: `first_order:${b.id}`, kind: "first_order", tenantId: b.id, path: `/app/m/${b.slug}`, title: `${b.name} recibió su primer pedido web`, lines: ["Buen momento para escribirle y ver cómo le va."] });
    });
  }

  const audit = await db.from("platform_audit").select("id, actor, tenant_id, action, at").gte("at", since).order("id");
  if (!audit.error) {
    checked.push("security");
    const actors = [...new Set((audit.data ?? []).map((a) => a.actor).filter(Boolean))] as string[];
    const mails = new Map(await Promise.all(actors.map(async (id) => [id, (await db.auth.admin.getUserById(id)).data.user?.email ?? "alguien"] as const)));
    for (const a of audit.data ?? []) {
      if (QUIET_ACTIONS.has(a.action)) continue;
      const who = a.actor ? mails.get(a.actor) ?? "alguien" : "alguien";
      const what = ACTION[a.action] ?? (a.action.startsWith("plan") || a.action.includes(".plan") ? "cambió el plan" : `hizo «${a.action}»`);
      const brand = a.tenant_id ? name.get(a.tenant_id)?.name : null;
      list.push({
        key: `audit:${a.id}`, kind: "security", tenantId: a.tenant_id, actor: a.actor, path: a.tenant_id ? `/app/m/${name.get(a.tenant_id)?.slug ?? ""}` : "/app",
        title: `${who} ${what}${brand ? ` · ${brand}` : ""}`,
        lines: [`${new Date(a.at).toLocaleString("es-PE", { timeZone: "America/Lima", dateStyle: "medium", timeStyle: "short" })}.`, "Si no fuiste tú ni alguien de tu equipo, revisa los accesos de Shopin."],
      });
    }
  }

  // Pedidos de servicios adicionales (migración 0043): si la tabla todavía no existe, no pasa nada.
  const reqs = await db.from("service_orders").select("id, tenant_id, name, price, note, requested_at").eq("status", "requested").gte("requested_at", since).order("id");
  if (!reqs.error) {
    checked.push("service_request");
    for (const r of reqs.data ?? []) {
      const b = name.get(r.tenant_id);
      list.push({
        key: `service_request:${r.id}`, kind: "service_request", tenantId: r.tenant_id, path: "/app/servicios",
        title: `${b?.name ?? "Una marca"} pidió «${r.name}»`,
        lines: [r.note ? `Nota: ${String(r.note).slice(0, 200)}` : "Sin nota.", "Acéptalo o recházalo en Shopin › Servicios."],
      });
    }
  }

  // Avisos de plan (migración 0030): si la tabla todavía no existe, no pasa nada.
  const notices = await db.from("plan_notices").select("id, tenant_id, kind, ok, error, sent_to, created_at").gte("created_at", since).order("id");
  if (!notices.error) {
    checked.push("plan_notice");
    for (const n of notices.data ?? []) {
      const b = name.get(n.tenant_id);
      const what = PLAN_NOTICE[n.kind] ?? `recibió el aviso «${n.kind}»`;
      list.push({
        key: `plan:${n.id}`, kind: "plan_notice", tenantId: n.tenant_id, path: b ? `/app/m/${b.slug}` : "/app",
        title: n.ok ? `${b?.name ?? "Una marca"} ${what}` : `${b?.name ?? "Una marca"}: no llegó el correo de plan`,
        lines: n.ok
          ? [`Se le avisó por correo${(n.sent_to ?? []).length ? ` a ${(n.sent_to as string[]).join(", ")}` : ""}.`]
          : [`Era el aviso «${what}».`, `Error: ${n.error ?? "sin detalle"}`],
      });
    }
  }
  return { list, checked };
}

// ─────────── Envío ───────────

const toMessage = (f: { title: string; lines: string[]; path: string }, origin: string): AlertMessage => ({
  title: f.title,
  lines: f.lines,
  oneLine: [f.title, ...f.lines].join(" · "),
  url: `${origin}${f.path}`,
});

type Tally = { sent: number; failed: number };

async function deliver(db: SupabaseClient, people: Person[], kind: AvisoKind, m: AlertMessage, opts: { skipUser?: string | null; key: string }, tally: Tally) {
  for (const p of people) {
    if (opts.skipUser && p.userId === opts.skipUser) continue;
    for (const ch of ["telegram", "email"] as AvisoChannel[]) {
      if (!wants(p.prefs, ch, kind)) continue;
      for (const r of p.prefs.channels[ch].recipients) {
        const res = await sendAlert(ch, r.to, m, SHOPIN_NAME, `shopin-${opts.key}-${p.userId}-${r.to}`.slice(0, 250));
        if (res.migratedTo) {
          await migrateShopinChat(db, r.to, res.migratedTo);
          r.to = res.migratedTo;
        }
        if (res.ok) tally.sent += 1;
        else tally.failed += 1;
        await db.from("platform_alert_sends").insert({ user_id: p.userId, kind, channel: ch, recipient: r.label, title: m.title, ok: res.ok, error: res.ok ? null : res.error });
      }
    }
  }
}

/** Manda un aviso de prueba a los destinatarios de un canal de un usuario. */
export async function sendTest(person: Person, ch: AvisoChannel, origin: string): Promise<{ ok: boolean; message: string }> {
  if (!channelReady(ch)) return { ok: false, message: ch === "telegram" ? "Falta TELEGRAM_BOT_TOKEN en el proyecto de Shopin." : "Faltan RESEND_API_KEY o ALERTS_FROM_EMAIL en el proyecto de Shopin." };
  const db = serviceClient();
  const m = toMessage({ title: "Aviso de prueba de Shopin", lines: ["Si lees esto, aquí te llegarán los avisos que elegiste en Shopin › Avisos."], path: "/app/avisos" }, origin);
  const errors: string[] = [];
  for (const r of person.prefs.channels[ch].recipients) {
    const res = await sendAlert(ch, r.to, m, SHOPIN_NAME);
    if (res.migratedTo) await migrateShopinChat(db, r.to, res.migratedTo);
    await db.from("platform_alert_sends").insert({ user_id: person.userId, kind: "test", channel: ch, recipient: r.label, title: m.title, ok: res.ok, error: res.ok ? null : res.error });
    if (!res.ok) errors.push(`${r.label}: ${res.error}`);
  }
  return errors.length ? { ok: false, message: errors.join(" · ") } : { ok: true, message: "Aviso de prueba enviado." };
}

// ─────────── Resumen y /pendientes ───────────

const DATE_FMT = new Intl.DateTimeFormat("es-PE", { timeZone: "America/Lima", weekday: "long", day: "numeric", month: "long" });

/** Pendientes de la lista de lanzamiento de las marcas que aún no salen a producción. */
async function launchPending(): Promise<string[]> {
  const brands = (await listBrands()).filter((b) => b.status === "pilot");
  const out: string[] = [];
  for (const b of brands) {
    const l = await launchState(b);
    if (!l.ready) continue;
    const todo = l.phases.flatMap((ph) => ph.steps).filter((s) => s.state !== "done");
    if (!todo.length) {
      out.push(`• ${b.name}: lista completa, lista para pasar a producción.`);
      continue;
    }
    const mine = todo.filter((s) => s.who === "alejandro");
    const next = (mine.length ? mine : todo).slice(0, 3).map((s) => s.label).join("; ");
    out.push(`• ${b.name}: ${todo.length} ${todo.length === 1 ? "paso pendiente" : "pasos pendientes"}${mine.length ? ` (${mine.length} te ${mine.length === 1 ? "toca" : "tocan"} a ti)` : ""}. Siguiente: ${next}.`);
  }
  return out;
}

/** Texto de pendientes para una persona: lo abierto que eligió ver + la lista de lanzamiento. */
export async function pendingText(person: Person | null, opts: { daily: boolean }): Promise<{ title: string; lines: string[] }> {
  const db = serviceClient();
  const { data } = await db.from("platform_alert_state").select("kind, title, first_at").eq("open", true).order("first_at");
  const open = ((data ?? []) as { kind: AvisoKind; title: string; first_at: string }[]).filter((s) => !person || person.prefs.kinds[s.kind]);
  const lines: string[] = [];
  if (open.length) {
    lines.push(`Abierto ahora (${open.length}):`);
    for (const s of open) lines.push(`• ${s.title} (hace ${ago(s.first_at)})`);
  }
  let launch: string[] = [];
  try {
    launch = await launchPending();
  } catch (e) {
    launch = [`• No se pudo leer la lista de lanzamiento: ${e instanceof Error ? e.message : "error"}`];
  }
  if (launch.length) {
    if (lines.length) lines.push("");
    lines.push("Lanzamiento de marcas:", ...launch);
  }
  if (!lines.length) lines.push("Todo en orden: no hay nada abierto ni marcas en lanzamiento.");
  const day = DATE_FMT.format(new Date());
  return { title: opts.daily ? `Resumen de ${SHOPIN_NAME} · ${day}` : `Pendientes de ${SHOPIN_NAME}`, lines };
}

// ─────────── La revisión ───────────

export async function runAvisos(origin: string, now = Date.now()): Promise<RunResult> {
  const db = serviceClient();
  const [brands, people, settingsRow, statesRes] = await Promise.all([
    brandsLite(db),
    loadPeople(db),
    db.from("platform_settings").select("value").eq("key", SETTINGS_KEY).maybeSingle(),
    db.from("platform_alert_state").select("*").eq("open", true),
  ]);
  if (statesRes.error) throw new Error(`Falta la migración 0031 (${statesRes.error.message})`);
  const settings = (settingsRow.data?.value ?? {}) as { bootstrapped?: boolean; digest?: string };
  const bootstrap = !settings.bootstrapped;
  const openStates = new Map(((statesRes.data ?? []) as StateRow[]).map((s) => [s.key, s]));
  const tally: Tally = { sent: 0, failed: 0 };
  const result: RunResult = { checked: [], opened: [], closed: [], events: [], sent: 0, failed: 0, digest: false, bootstrap };
  const nowIso = new Date(now).toISOString();

  // 1. Situaciones.
  const checks = situationChecks(db, brands);
  const ran = await Promise.all(checks.map(async (c) => {
    try {
      return { kind: c.kind, findings: await c.run() };
    } catch (e) {
      console.error(`[avisos] ${c.kind}`, e);
      return { kind: c.kind, findings: null };
    }
  }));
  const seen = new Set<string>();
  for (const { kind, findings } of ran) {
    if (!findings) continue; // si una revisión falla, no se cierra lo que estaba abierto de ese tipo
    result.checked.push(kind);
    for (const f of findings) {
      seen.add(f.key);
      const prev = openStates.get(f.key);
      const strikes = (prev?.strikes ?? 0) + 1;
      const detail = { lines: f.lines, path: f.path, fixed: f.fixed };
      const notify = !prev?.notified_at && strikes >= (f.strikes ?? 1) && !DIGEST_ONLY.includes(f.kind);
      await db.from("platform_alert_state").upsert({
        key: f.key, kind: f.kind, tenant_id: f.tenantId, open: true, strikes, title: f.title, detail,
        notified_at: prev?.notified_at ?? (notify ? nowIso : null), first_at: prev?.first_at ?? nowIso, last_at: nowIso, closed_at: null,
      });
      if (notify) {
        result.opened.push(f.key);
        await deliver(db, people, f.kind, toMessage(f, origin), { key: `${f.key}-${prev?.first_at ?? nowIso}` }, tally);
      }
    }
  }
  for (const s of openStates.values()) {
    if (seen.has(s.key) || !result.checked.includes(s.kind)) continue;
    await db.from("platform_alert_state").update({ open: false, closed_at: nowIso }).eq("key", s.key);
    result.closed.push(s.key);
    if (s.notified_at && s.detail?.fixed) {
      await deliver(db, people, s.kind, toMessage({ title: `Resuelto: ${s.detail.fixed}`, lines: [`Estuvo abierto ${ago(s.first_at, now)}.`], path: s.detail.path ?? "/app" }, origin), { key: `${s.key}-fixed-${nowIso}` }, tally);
    }
  }

  // 2. Hechos: se guardan una sola vez (si la clave ya existe, no se repiten).
  const ev = await events(db, brands);
  result.checked.push(...ev.checked);
  for (const e of ev.list) {
    const { data: inserted } = await db
      .from("platform_alert_state")
      .upsert({ key: e.key, kind: e.kind, tenant_id: e.tenantId, open: false, strikes: 1, title: e.title, detail: { lines: e.lines, path: e.path }, notified_at: bootstrap ? null : nowIso, closed_at: nowIso }, { onConflict: "key", ignoreDuplicates: true })
      .select("key");
    if (!inserted?.length || bootstrap) continue;
    result.events.push(e.key);
    await deliver(db, people, e.kind, toMessage(e, origin), { key: e.key, skipUser: e.kind === "security" ? e.actor : null }, tally);
  }

  // 3. Resumen diario desde las 9:00 de Lima (una vez por día).
  const today = limaDate(now);
  const next = { ...settings, bootstrapped: true };
  if (limaNow(now).getUTCHours() >= 9 && settings.digest !== today) {
    next.digest = today;
    await db.from("platform_settings").upsert({ key: SETTINGS_KEY, value: next, updated_at: nowIso });
    for (const p of people) {
      if (!(["telegram", "email"] as AvisoChannel[]).some((ch) => wants(p.prefs, ch, "digest"))) continue;
      const t = await pendingText(p, { daily: true });
      await deliver(db, [p], "digest", toMessage({ ...t, path: "/app/avisos" }, origin), { key: `digest-${today}` }, tally);
    }
    result.digest = true;
  } else if (bootstrap) {
    await db.from("platform_settings").upsert({ key: SETTINGS_KEY, value: next, updated_at: nowIso });
  }

  result.sent = tally.sent;
  result.failed = tally.failed;
  return result;
}

export const avisoLabel = (k: string) => AVISO_LABEL[k as AvisoKind] ?? (k === "test" ? "Prueba" : k);
