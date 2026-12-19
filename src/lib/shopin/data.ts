import { connection } from "next/server";
import { serviceClient } from "@/lib/db/service";
import { validDomain } from "@/lib/hosts";
import { gaTraffic, type GaTraffic } from "./ga";
import { usageFromRpc, type Usage } from "@/lib/plans";
import { demoBrands, type DemoBrand } from "./demoBrand";

/** Datos de Shopin. Solo para el servidor, y solo después de shopinAccess() = ok. */

export type BrandStatus = "pilot" | "active" | "suspended" | "closed";

export const STATUS_LABEL: Record<BrandStatus, string> = {
  pilot: "Piloto",
  active: "Activa",
  suspended: "Suspendida",
  closed: "De baja",
};

/** Estado que se muestra: una marca demo dice «Demo» aunque en la base siga en piloto. */
export const statusLabel = (b: { status: BrandStatus; demo: unknown }) => (b.demo ? "Demo" : STATUS_LABEL[b.status]);

export type Window = { orders: number; sales: number };

export type Brand = {
  id: string;
  slug: string;
  name: string;
  domain: string | null;
  status: BrandStatus;
  plan: string | null;
  monthlyFee: number | null;
  paidUntil: string | null;
  createdAt: string;
  launchedAt: string | null;
  /** Marca demo (vive en una subcarpeta nuestra, sin pase a producción); null en las marcas de clientes. */
  demo: DemoBrand | null;
  lastOrderAt: string | null;
  d7: Window;
  d30: Window;
  /** Los 30 días anteriores (de 60 a 31 días atrás), para ver si crece. */
  p30: Window;
  /** Avisos (Telegram, correo, WhatsApp) que fallaron en los últimos 7 días. */
  failedAlerts: number;
  ig: { username: string; status: string; lastSyncAt: string | null } | null;
  culqi: "off" | "test" | "live";
  /** Google Analytics: ID de propiedad cargado en Shopin y su tráfico (null = sin ID). */
  ga: { propertyId: string; traffic: GaTraffic } | null;
};

type TenantRow = { id: string; slug: string; name: string; domains: string[]; created_at: string };
type AccountRow = { tenant_id: string; status: BrandStatus; plan: string | null; monthly_fee: number | null; paid_until: string | null; launched_at: string | null };

const DAY = 86_400_000;
const isoAgo = (days: number) => new Date(Date.now() - days * DAY).toISOString();

/** Mismas reglas que Inicio y Ventas: no cuentan cancelados, pagos fallidos ni devueltos. */
const counts = (status: string, payment: string) => status !== "cancelled" && payment !== "failed" && payment !== "refunded";

export async function listBrands(): Promise<Brand[]> {
  await connection(); // siempre datos del momento
  const db = serviceClient();
  const since60 = isoAgo(60);
  const since30 = isoAgo(30);
  const since7 = isoAgo(7);
  const [tenants, accounts, orders, manual, alerts, ig, pay, last, docs, gaRows] = await Promise.all([
    db.from("tenants").select("id, slug, name, domains, created_at").order("created_at"),
    db.from("tenant_accounts").select("tenant_id, status, plan, monthly_fee, paid_until, launched_at"),
    db.from("orders").select("tenant_id, status, payment_status, subtotal, created_at").gte("created_at", since60),
    db.from("manual_sales").select("tenant_id, total, sold_at").gte("sold_at", since60),
    db.from("alert_outbox").select("tenant_id").eq("status", "failed").gte("created_at", since7),
    db.from("ig_accounts").select("tenant_id, username, status, last_sync_at"),
    db.from("payment_accounts").select("tenant_id, enabled, live").eq("provider", "culqi"),
    db.rpc("shopin_last_orders"),
    // El dominio que usa la tienda vive en el doc «tenant» publicado (Admin › Ajustes); tenants.domains puede estar vacío.
    db.from("site_docs").select("tenant_id, domain:body->>domain").eq("kind", "tenant").eq("stage", "published"),
    // Aparte y sin cortar si falla: la columna llega con la migración 0023.
    db.from("tenant_accounts").select("tenant_id, ga_property_id"),
  ]);
  const err = [tenants, accounts, orders, manual, alerts, ig, pay].find((r) => r.error)?.error;
  if (err) throw new Error(err.message);
  const demos = await demoBrands();

  const acc = new Map(((accounts.data ?? []) as AccountRow[]).map((a) => [a.tenant_id, a]));
  const docDomain = new Map(((docs.data ?? []) as { tenant_id: string; domain: string | null }[]).map((d) => [d.tenant_id, d.domain ?? ""]));
  const lastOrder = new Map(((last.data ?? []) as { tenant_id: string; last_at: string }[]).map((r) => [r.tenant_id, r.last_at]));

  const gaProp = new Map(((gaRows.error ? [] : gaRows.data ?? []) as { tenant_id: string; ga_property_id: string | null }[]).filter((r) => r.ga_property_id).map((r) => [r.tenant_id, r.ga_property_id as string]));
  const gaIds = [...new Set(gaProp.values())];
  const traffic = new Map(await Promise.all(gaIds.map(async (id) => [id, await gaTraffic(id)] as const)));

  return ((tenants.data ?? []) as TenantRow[]).map((t) => {
    const a = acc.get(t.id);
    const d7: Window = { orders: 0, sales: 0 };
    const d30: Window = { orders: 0, sales: 0 };
    const p30: Window = { orders: 0, sales: 0 };
    for (const o of orders.data ?? []) {
      if (o.tenant_id !== t.id) continue;
      const amount = counts(o.status, o.payment_status) ? Number(o.subtotal) : 0;
      if (o.created_at < since30) {
        p30.orders += 1;
        p30.sales += amount;
        continue;
      }
      d30.orders += 1;
      d30.sales += amount;
      if (o.created_at >= since7) {
        d7.orders += 1;
        d7.sales += amount;
      }
    }
    for (const s of manual.data ?? []) {
      if (s.tenant_id !== t.id) continue;
      if (s.sold_at < since30) {
        p30.sales += Number(s.total);
        continue;
      }
      d30.sales += Number(s.total);
      if (s.sold_at >= since7) d7.sales += Number(s.total);
    }
    const igRow = (ig.data ?? []).find((r) => r.tenant_id === t.id);
    const payRow = (pay.data ?? []).find((r) => r.tenant_id === t.id);
    return {
      id: t.id,
      slug: t.slug,
      name: t.name,
      domain: validDomain(docDomain.get(t.id)) ?? t.domains.map((d) => validDomain(d)).find(Boolean) ?? null,
      status: a?.status ?? "pilot",
      plan: a?.plan ?? null,
      monthlyFee: a?.monthly_fee == null ? null : Number(a.monthly_fee),
      paidUntil: a?.paid_until ?? null,
      createdAt: t.created_at,
      launchedAt: a?.launched_at ?? null,
      demo: demos.get(t.slug) ?? null,
      lastOrderAt: lastOrder.get(t.id) ?? null,
      d7,
      d30,
      p30,
      failedAlerts: (alerts.data ?? []).filter((r) => r.tenant_id === t.id).length,
      ig: igRow ? { username: igRow.username, status: igRow.status, lastSyncAt: igRow.last_sync_at } : null,
      culqi: !payRow?.enabled ? "off" : payRow.live ? "live" : "test",
      ga: gaProp.has(t.id) ? { propertyId: gaProp.get(t.id)!, traffic: traffic.get(gaProp.get(t.id)!)! } : null,
    };
  });
}

export type Member = { email: string; name: string | null; role: string; since: string };
export type FailedAlert = { id: number; channel: string; event: string; label: string; error: string | null; at: string };
export type AuditRow = { id: number; action: string; actor: string | null; detail: Record<string, unknown>; at: string };
export type Modules = { label: string; on: boolean; detail?: string }[];

export type BrandDetail = {
  brand: Brand;
  /** Todas las marcas (para repartir costos compartidos). */
  all: Brand[];
  members: Member[];
  modules: Modules;
  /** Módulo de videos (adicional pagado). null = falta la migración 0028. */
  /** `serveMb`: tope de MB servidos al mes (null sin la migración 0053; 0 = sin tope). */
  video: { enabled: boolean; quotaMb: number; usedMb: number; serveMb: number | null } | null;
  alerts: FailedAlert[];
  audit: AuditRow[];
  /** Plan y consumo del mes. null = falta la migración 0029. */
  usage: Usage | null;
};

type DocBody = {
  customOrder?: { enabled?: boolean; label?: string };
  customPages?: Record<string, { enabled?: boolean; label?: string; path?: string }>;
};

export async function brandDetail(slug: string): Promise<BrandDetail | null> {
  const all = await listBrands();
  const brand = all.find((b) => b.slug === slug);
  if (!brand) return null;
  const db = serviceClient();
  const [members, doc, inv, alerts, audit, vacct, vused, use] = await Promise.all([
    db.from("tenant_members").select("user_id, role, created_at").eq("tenant_id", brand.id).order("created_at"),
    db.from("site_docs").select("body").eq("tenant_id", brand.id).eq("kind", "tenant").eq("stage", "published").maybeSingle(),
    db.from("inv_settings").select("enabled").eq("tenant_id", brand.id).maybeSingle(),
    db
      .from("alert_outbox")
      .select("id, channel, event, label, last_error, created_at")
      .eq("tenant_id", brand.id)
      .eq("status", "failed")
      .order("created_at", { ascending: false })
      .limit(10),
    db.from("platform_audit").select("id, action, actor, detail, at").eq("tenant_id", brand.id).order("at", { ascending: false }).limit(20),
    // «*»: incluye video_serve_mb cuando la migración 0053 ya está.
    db.from("tenant_accounts").select("*").eq("tenant_id", brand.id).maybeSingle(),
    db.rpc("video_used_mb", { tenant_slug: slug }),
    db.rpc("tenant_usage", { tenant_slug: slug }),
  ]);
  const serve = vacct.data && "video_serve_mb" in vacct.data ? Number(vacct.data.video_serve_mb) : vacct.data ? null : 20480;
  const video = vacct.error || vused.error ? null : { enabled: Boolean(vacct.data?.video_enabled), quotaMb: Number(vacct.data?.video_quota_mb ?? 500), usedMb: Number(vused.data) || 0, serveMb: serve };

  // Correos del equipo: vienen de Auth (no están en tablas públicas).
  const people: Member[] = await Promise.all(
    (members.data ?? []).map(async (m) => {
      const { data } = await db.auth.admin.getUserById(m.user_id);
      const meta = data.user?.user_metadata as { full_name?: string } | undefined;
      return { email: data.user?.email ?? "(sin correo)", name: meta?.full_name ?? null, role: m.role, since: m.created_at };
    }),
  );

  const body = (doc.data?.body ?? {}) as DocBody;
  const modules: Modules = [
    { label: "Pedidos especiales", on: Boolean(body.customOrder?.enabled), detail: body.customOrder?.label },
    ...Object.entries(body.customPages ?? {}).map(([id, p]) => ({ label: p.label || id, on: Boolean(p.enabled), detail: p.path ? `/${p.path}` : undefined })),
    { label: "Inventario y cotizador", on: Boolean(inv.data?.enabled) },
    { label: "Pago con tarjeta (Culqi)", on: brand.culqi !== "off", detail: brand.culqi === "test" ? "modo prueba" : brand.culqi === "live" ? "en vivo" : undefined },
    { label: "Instagram", on: brand.ig?.status === "ok", detail: brand.ig ? `@${brand.ig.username}` : undefined },
    ...(video ? [{ label: "Videos en productos (plan Deluxe)", on: video.enabled, detail: `${Math.round(video.usedMb)} de ${video.quotaMb} MB` }] : []),
  ];

  return {
    brand,
    all,
    members: people,
    modules,
    video,
    alerts: (alerts.data ?? []).map((a) => ({ id: a.id, channel: a.channel, event: a.event, label: a.label, error: a.last_error, at: a.created_at })),
    audit: (audit.data ?? []) as AuditRow[],
    usage: use.error ? null : usageFromRpc(use.data),
  };
}

export type DomainCheck = { domain: string; ok: boolean; status: number | null };

/** ¿El dominio de la marca responde? Se pide la portada con un límite de 5 segundos. */
export async function checkDomain(domain: string): Promise<DomainCheck> {
  try {
    const res = await fetch(`https://${domain}/`, { method: "HEAD", redirect: "follow", signal: AbortSignal.timeout(5000), cache: "no-store" });
    return { domain, ok: res.ok, status: res.status };
  } catch {
    return { domain, ok: false, status: null };
  }
}
