import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { brandDetail, checkDomain, STATUS_LABEL } from "@/lib/shopin/data";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { STATUS_CLASS, ago, date, money, serverNow } from "@/components/shopin/format";
import { roleLabel, isRole } from "@/lib/team/roles";
import { AIBack } from "@/components/admin/AdminIcons";
import { GaPropertyForm } from "@/components/shopin/GaPropertyForm";
import { gaConfigured, gaInsights, gaServiceEmail } from "@/lib/shopin/ga";
import { opportunities } from "@/lib/shopin/opportunities";
import { listOrders, offeredServices } from "@/lib/shopin/services";
import { ServiceOrders } from "@/components/shopin/ServiceOrders";
import { limaMonth } from "@/lib/services";
import { costByBrand, loadCosts, usage30 } from "@/lib/shopin/costs";
import { Channels, Funnel, Opportunities } from "@/components/shopin/Insights";
import { conversion, perDay } from "@/components/shopin/format";
import { launchState } from "@/lib/shopin/launch";
import { LaunchCard } from "@/components/shopin/Launch";
import { VercelCard } from "@/components/shopin/VercelCard";
import { vercelState } from "@/lib/shopin/vercelBrand";
import { merchantConfigured } from "@/lib/shopin/merchant";
import { VideoModuleForm } from "@/components/shopin/VideoModuleForm";
import { PlanMeters, planName } from "@/components/PlanMeters";
import { BrandPlanForm } from "@/components/shopin/BrandPlanForm";

type Search = Promise<{ creada?: string; cron?: string }>;

export default function FichaPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Search }) {
  return (
    <Suspense fallback={<Loading />}>
      <Ficha params={params} searchParams={searchParams} />
    </Suspense>
  );
}

const CHANNEL: Record<string, string> = { telegram: "Telegram", email: "Correo", whatsapp: "WhatsApp" };

/** Ficha de una marca (solo lectura en S1): datos, cobro, equipo, módulos, avisos fallidos e historial. */
async function Ficha({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Search }) {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const { slug } = await params;
  const d = await brandDetail(slug);
  if (!d) {
    return (
      <ShopinShell current="marcas" email={access.email}>
        <h1 className="a-h1">No existe la marca «{slug}»</h1>
        <Link className="a-btn" href="/app">Volver a Marcas</Link>
      </ShopinShell>
    );
  }
  const { brand: b } = d;
  const [dom, ins, costs, usage, launch, sp, vercel, services, offered] = await Promise.all([
    b.domain ? checkDomain(b.domain) : null,
    b.ga ? gaInsights(b.ga.propertyId) : null,
    loadCosts(),
    usage30(),
    launchState(b),
    searchParams,
    vercelState(b.slug),
    listOrders(b.id),
    offeredServices(),
  ]);
  const canEdit = access.role === "owner";
  const vercelLinked = vercel.configured && !!vercel.link;
  const launchCard = (
    <>
      <VercelCard b={b} v={vercel} canEdit={canEdit} />
      <LaunchCard b={b} l={launch} canEdit={canEdit} vercelLinked={vercelLinked} merchantReady={merchantConfigured()} />
    </>
  );
  const cost = costs.ready ? costByBrand(d.all, costs, usage).get(b.id) : undefined;
  const opps = opportunities(b, ins);
  const now = serverNow();

  return (
    <ShopinShell current="marcas" email={access.email}>
      <div className="shp-h">
        <div className="stack g2">
          <Link href="/app" className="a-cap" style={{ display: "inline-flex", alignItems: "center", gap: 4, minHeight: 44 }}>
            <AIBack size="sm" /> Marcas
          </Link>
          <h1 className="a-h1">{b.name}</h1>
          <p className="a-sub">
            <span className={`st ${STATUS_CLASS[b.status]}`}>{STATUS_LABEL[b.status]}</span> · {b.slug}
          </p>
        </div>
        {b.domain && (
          <a className="a-btn" href={`https://${b.domain}/admin`} target="_blank" rel="noreferrer">
            Abrir su admin
          </a>
        )}
      </div>

      {sp.creada && (
        <p className="shp-ok" role="status">
          Marca creada. Sigue la lista de lanzamiento: lo marcado como «Tú» se hace en Vercel, el DNS y el admin de la marca.
          {sp.cron && <span className="warn"> El cron de avisos no se pudo crear: {sp.cron}</span>}
        </p>
      )}
      {b.status === "pilot" && launchCard}

      <div className="a-grid2">
        <section className="a-card">
          <h2 className="a-label">Datos</h2>
          <dl className="shp-kv">
            <dt>Dominio</dt>
            <dd>
              {b.domain ?? "Sin dominio"}
              {dom && <span className={dom.ok ? "muted" : "warn"}> · {dom.ok ? "responde" : `no responde${dom.status ? ` (${dom.status})` : ""}`}</span>}
            </dd>
            <dt>Alta en la base</dt>
            <dd>{date(b.createdAt)}</dd>
            <dt>Lanzada</dt>
            <dd>{date(b.launchedAt)}</dd>
            <dt>Instagram</dt>
            <dd>{b.ig ? `@${b.ig.username} · ${b.ig.status === "ok" ? "conectado" : b.ig.status} · sync ${ago(b.ig.lastSyncAt, now)}` : "No conectado"}</dd>
          </dl>
        </section>
        <section className="a-card">
          <h2 className="a-label">Plan y cobro</h2>
          <dl className="shp-kv">
            <dt>Plan</dt>
            <dd>{d.usage ? planName(d.usage) : b.plan ?? "Sin plan (piloto)"}</dd>
            <dt>Monto mensual</dt>
            <dd>{b.monthlyFee == null ? "Sin definir" : money(b.monthlyFee)}</dd>
            <dt>Pagado hasta</dt>
            <dd>{date(b.paidUntil)}</dd>
            <dt>Te cuesta al mes</dt>
            <dd>
              {!costs.ready ? (
                <span className="muted">Falta correr la migración 0024</span>
              ) : cost && cost.lines.length > 0 ? (
                <>
                  {money(cost.total)}
                  {cost.missingRate && <span className="warn"> · falta el tipo de cambio</span>}
                </>
              ) : (
                <Link href="/app/costos">Cargar costos</Link>
              )}
            </dd>
            {cost && cost.lines.length > 0 && (
              <>
                <dt>Margen</dt>
                <dd className={b.monthlyFee != null && b.monthlyFee - cost.total < 0 ? "warn" : undefined}>
                  {b.monthlyFee == null ? `Sin cobro: pierdes ${money(cost.total)} al mes` : money(b.monthlyFee - cost.total)}
                </dd>
              </>
            )}
          </dl>
          <p className="a-cap">Registrar pagos y suspender llega en la fase S3.</p>
        </section>
      </div>

      <section className="a-card">
        <h2 className="a-label">Plan y consumo de este mes</h2>
        {d.usage ? (
          <>
            <BrandPlanForm
              slug={b.slug}
              plan={d.usage.plan}
              comped={d.usage.comped}
              planNext={d.usage.planNext}
              planNextAt={d.usage.planNextAt}
              plans={d.usage.plans}
              canEdit={access.role === "owner"}
            />
            <PlanMeters usage={d.usage} />
            <p className="a-cap">
              Mes anterior: {d.usage.prevVisits.toLocaleString("es-PE")} visitas y {d.usage.prevOrders} pedidos web.{" "}
              {d.usage.countingSince ? `Visitas contadas desde el ${date(d.usage.countingSince)} (contador propio, sin robots ni el equipo de la marca).` : "El contador de visitas todavía no registra ninguna."}
              {d.usage.overMonths > 0 && ` Lleva ${d.usage.overMonths} ${d.usage.overMonths === 1 ? "mes" : "meses"} seguidos sobre el tope (pasa de plan a los ${d.usage.rules.overMonths}).`}
              {d.usage.comped && " No se le cobra ni recibe avisos."}
            </p>
          </>
        ) : (
          <p className="a-cap">Falta correr la migración 0029 en Supabase.</p>
        )}
      </section>

      <div className="kpis">
        <div className="kpi"><span className="l">Pedidos 7 días</span><strong className="num" style={{ fontSize: 24 }}>{b.d7.orders}</strong><span className="a-cap">{money(b.d7.sales)} en ventas</span></div>
        <div className="kpi"><span className="l">Pedidos 30 días</span><strong className="num" style={{ fontSize: 24 }}>{b.d30.orders}</strong><span className="a-cap">{money(b.d30.sales)} en ventas</span></div>
        <div className="kpi"><span className="l">Último pedido</span><strong style={{ fontSize: 20 }}>{ago(b.lastOrderAt, now)}</strong><span className="a-cap">{date(b.lastOrderAt, true)}</span></div>
      </div>

      <section className="a-card">
        <h2 className="a-label">Oportunidades</h2>
        <Opportunities list={opps} services={offered} />
        <p className="a-cap">
          Reglas sobre sus pedidos, Google Analytics y módulos de los últimos 30 días. <Link href="/app/oportunidades">Ver todas las marcas</Link>
        </p>
      </section>

      <section className="a-card stack g2">
        <h2 className="a-label">Servicios adicionales</h2>
        {services.ready ? (
          <ServiceOrders list={services.list} canEdit={canEdit} month={limaMonth(now)} showBrand={false} empty="No ha pedido ningún servicio adicional." />
        ) : (
          <p className="a-cap">Falta correr la migración 0038 en Supabase.</p>
        )}
        <p className="a-cap">
          La marca los pide en Ajustes › Suscripción › Servicios. <Link href="/app/servicios">Catálogo y pedidos de todas las marcas</Link>
        </p>
      </section>

      <section className="a-card">
        <h2 className="a-label">Tráfico (Google Analytics)</h2>
        {!gaConfigured() ? (
          <p className="a-sub">Falta la cuenta de servicio de Google (variable GA_SERVICE_ACCOUNT en el proyecto de Shopin).</p>
        ) : !b.ga ? (
          <p className="a-sub">Carga el ID de propiedad de GA4 de esta marca para ver sus visitas.</p>
        ) : !b.ga.traffic.ok ? (
          <p className="shp-err">No se pudo leer: {b.ga.traffic.error}</p>
        ) : (
          <>
            <div className="kpis">
              <div className="kpi"><span className="l">Visitas 7 días</span><strong className="num" style={{ fontSize: 24 }}>{b.ga.traffic.d7.sessions}</strong><span className="a-cap">{perDay(b.ga.traffic.d7.sessions, 7)} por día · {b.ga.traffic.d7.users} personas</span></div>
              <div className="kpi"><span className="l">Visitas 30 días</span><strong className="num" style={{ fontSize: 24 }}>{b.ga.traffic.d30.sessions}</strong><span className="a-cap">{perDay(b.ga.traffic.d30.sessions, 30)} por día · {b.ga.traffic.d30.users} personas</span></div>
              <div className="kpi"><span className="l">Conversión 30 días</span><strong className="num" style={{ fontSize: 24 }}>{conversion(b.d30.orders, b.ga.traffic.d30.sessions)}</strong><span className="a-cap">pedidos por cada 100 visitas</span></div>
            </div>
            <p className="a-cap">Hasta ayer (Google tarda en procesar el día). {b.ga.traffic.d30.views} páginas vistas en 30 días. Se actualiza cada hora.</p>
          </>
        )}
        {gaConfigured() && (
          <>
            <GaPropertyForm slug={b.slug} current={b.ga?.propertyId ?? null} canEdit={access.role === "owner"} />
            <p className="a-cap">
              En GA › Administrar › Acceso a la propiedad, agrega como <strong>Lector</strong> a: <span className="shp-secret">{gaServiceEmail()}</span>
            </p>
          </>
        )}
      </section>

      {ins?.ok && (
        <div className="shp-pair">
          <section className="a-card">
            <h2 className="a-label">Embudo de compra · 30 días</h2>
            <Funnel ins={ins} />
            <p className="a-cap">Personas únicas por paso, según Google Analytics. «Pago confirmado» se mide desde el servidor al confirmar el pago.</p>
          </section>
          <section className="a-card">
            <h2 className="a-label">De dónde vienen · 30 días</h2>
            <Channels ins={ins} />
            <p className="a-cap">Pedidos = pedidos registrados en la web desde esa fuente. Pagos = pagos confirmados. WhatsApp = clics al botón de WhatsApp.</p>
          </section>
        </div>
      )}

      <div className="a-grid2">
        <section className="a-card">
          <h2 className="a-label">Equipo</h2>
          <ul className="shp-list">
            {d.members.map((m) => (
              <li key={m.email}>
                <span className="stack">
                  <strong>{m.name ?? m.email}</strong>
                  {m.name && <span className="a-cap">{m.email}</span>}
                </span>
                <span className="a-cap">{isRole(m.role) ? roleLabel(m.role) : m.role}</span>
              </li>
            ))}
            {d.members.length === 0 && <li className="muted">Sin usuarios.</li>}
          </ul>
        </section>
        <section className="a-card">
          <h2 className="a-label">Módulos</h2>
          <ul className="shp-list">
            {d.modules.map((m) => (
              <li key={m.label}>
                <span className="stack">
                  <strong>{m.label}</strong>
                  {m.detail && <span className="a-cap">{m.detail}</span>}
                </span>
                <span className={`st ${m.on ? "publicado" : "borrador"}`}>{m.on ? "Prendido" : "Apagado"}</span>
              </li>
            ))}
          </ul>
        </section>
        <section className="a-card">
          <h2 className="a-label">Videos en productos (plan Deluxe)</h2>
          <p className="a-cap">Se prenden y apagan solos con el plan Deluxe. Aquí solo para excepciones.</p>
          {d.video ? (
            <VideoModuleForm
              slug={b.slug}
              video={d.video}
              plays30={usage.get(b.id)?.videoPlays ?? 0}
              gb30={usage.get(b.id)?.videoGb ?? 0}
              canEdit={access.role === "owner"}
            />
          ) : (
            <p className="a-cap">Falta correr la migración 0028 en Supabase.</p>
          )}
        </section>
      </div>

      <section className="a-card">
        <h2 className="a-label">Avisos que fallaron</h2>
        {d.alerts.length === 0 ? (
          <p className="a-sub">Ninguno. Todos los avisos de pedidos salieron bien.</p>
        ) : (
          <ul className="shp-list">
            {d.alerts.map((a) => (
              <li key={a.id}>
                <span className="stack">
                  <strong>{CHANNEL[a.channel] ?? a.channel} · {a.label || a.event}</strong>
                  <span className="a-cap">{a.error ?? "Sin detalle del error"}</span>
                </span>
                <span className="a-cap">{date(a.at, true)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="a-card">
        <h2 className="a-label">Historial en Shopin</h2>
        {d.audit.length === 0 ? (
          <p className="a-sub">Todavía nadie cambió nada de esta marca desde Shopin.</p>
        ) : (
          <ul className="shp-list">
            {d.audit.map((r) => (
              <li key={r.id}>
                <span>{r.action}</span>
                <span className="a-cap">{date(r.at, true)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>
      {b.status !== "pilot" && launchCard}
    </ShopinShell>
  );
}
