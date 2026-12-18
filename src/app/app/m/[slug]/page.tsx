import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { brandDetail, checkDomain, statusLabel } from "@/lib/shopin/data";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { STATUS_CLASS, ago, date, money, serverNow } from "@/components/shopin/format";
import { roleLabel, isMemberRole } from "@/lib/team/roles";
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
import { meters, PLAN_LABEL } from "@/lib/plans";
import { BrandPlanForm } from "@/components/shopin/BrandPlanForm";
import { SeoCard } from "@/components/shopin/SeoCard";
import { PresenceCard } from "@/components/shopin/PresenceCard";
import { FoldCard } from "@/components/shopin/FoldCard";
import { CrmCard } from "@/components/shopin/CrmCard";

type Search = Promise<{ creada?: string; cron?: string }>;

/** «Sincronizar ahora» (Inteligencia SEO) puede tardar hasta un minuto. */
export const maxDuration = 120;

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
    b.domain && !b.demo ? checkDomain(b.domain) : null,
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

  // Resúmenes para las tarjetas cerradas: lo más útil de cada una en una línea.
  const topMeter = d.usage ? meters(d.usage).filter((m) => m.max != null).sort((x, y) => y.pct - x.pct)[0] : undefined;
  const sumConsumo = d.usage && (
    <>
      <strong>Plan {PLAN_LABEL[d.usage.plan].toUpperCase()}{d.usage.comped ? " gratis" : ""}</strong>
      {topMeter && (
        <span className={topMeter.level === "over" ? "bad" : topMeter.level === "near" ? "warn" : undefined}>
          · {topMeter.level === "over" ? "pasó el tope de " : `${topMeter.pct}% de `}{topMeter.label.replace(/ este mes$/, "").toLowerCase()}
        </span>
      )}
    </>
  );
  const marginNow = cost && cost.lines.length > 0 && b.monthlyFee != null ? b.monthlyFee - cost.total : null;
  const sumCobro = (
    <>
      {d.usage ? planName(d.usage) : b.plan ?? "Sin plan (piloto)"}
      {b.paidUntil && <span>· pagado hasta {date(b.paidUntil)}</span>}
      {marginNow != null && <span className={marginNow < 0 ? "bad" : undefined}>· margen {money(marginNow)}</span>}
    </>
  );
  const sumDatos = (
    <>
      {b.demo?.url ?? b.domain ?? "Sin dominio"}
      {dom && !dom.ok && <span className="bad">no responde</span>}
      {b.ig ? <span className={b.ig.status === "ok" ? undefined : "warn"}>· @{b.ig.username}{b.ig.status === "ok" ? "" : ` (${b.ig.status})`}</span> : <span className="warn">· sin Instagram</span>}
    </>
  );
  const srvOpen = services.list.filter((o) => o.status === "requested" || o.status === "active" || o.status === "paused");
  const srvReq = services.list.filter((o) => o.status === "requested").length;
  const sumServicios = !services.ready ? "Falta la migración 0043" : srvOpen.length === 0 ? "Ninguno" : srvReq ? <strong>{srvReq} por aceptar · {srvOpen.length} abiertos</strong> : `${srvOpen.length} en curso`;
  const sumPedidos = `${b.d30.orders} en 30 días · ${money(b.d30.sales)} · último ${ago(b.lastOrderAt, now)}`;
  const ventas = opps.filter((o) => o.kind === "venta").length;
  const sumOpps = opps.length === 0 ? "Ninguna por ahora" : <strong>{opps.length} {opps.length === 1 ? "oportunidad" : "oportunidades"}{ventas ? ` · ${ventas} de servicio` : ""}</strong>;
  const sumTrafico = !gaConfigured()
    ? <span className="warn">Falta GA_SERVICE_ACCOUNT</span>
    : !b.ga
      ? <span className="warn">Sin ID de GA4</span>
      : !b.ga.traffic.ok
        ? <span className="bad">No se pudo leer</span>
        : `${b.ga.traffic.d30.sessions.toLocaleString("es-PE")} visitas en 30 días · conversión ${conversion(b.d30.orders, b.ga.traffic.d30.sessions)}`;
  const sumEmbudo = ins?.ok ? `${ins.visitors.toLocaleString("es-PE")} visitaron → ${ins.events.add_to_cart.users} al carrito → ${ins.events.purchase.users} pagaron` : null;
  const topCh = ins?.ok ? ins.channels[0] : undefined;
  const sumFuentes = ins?.ok && topCh ? `${topCh.label} primero (${ins.sessions ? Math.round((topCh.sessions / ins.sessions) * 100) : 0}% de visitas)` : null;
  const owners = d.members.filter((m) => m.role === "owner").length;
  const sumEquipo = `${d.members.length} ${d.members.length === 1 ? "persona" : "personas"}${owners ? ` · ${owners} ${owners === 1 ? "dueño" : "dueños"}` : ""}`;
  const modsOn = d.modules.filter((m) => m.on).length;
  const sumModulos = `${modsOn} de ${d.modules.length} prendidos`;
  const sumVideo = !d.video ? null : d.video.enabled ? `Prendidos · ${Math.round(d.video.usedMb)} de ${d.video.quotaMb} MB` : "Apagados";
  const sumAvisos = d.alerts.length === 0 ? "Ninguno" : <span className="bad">{d.alerts.length} {d.alerts.length === 1 ? "falló" : "fallaron"} · último {ago(d.alerts[0].at, now)}</span>;
  const sumHistorial = d.audit.length === 0 ? "Sin cambios" : `Último: ${d.audit[0].action} · ${ago(d.audit[0].at, now)}`;

  return (
    <ShopinShell current="marcas" email={access.email}>
      <div className="shp-h">
        <div className="stack g2">
          <Link href="/app" className="a-cap" style={{ display: "inline-flex", alignItems: "center", gap: 4, minHeight: 44 }}>
            <AIBack size="sm" /> Marcas
          </Link>
          <h1 className="a-h1">{b.name}</h1>
          <p className="a-sub">
            <span className={`st ${STATUS_CLASS[b.status]}`}>{statusLabel(b)}</span> · {b.slug}
          </p>
        </div>
        {(b.demo || b.domain) && (
          <a className="a-btn" href={b.demo ? `${b.demo.url}/admin` : `https://${b.domain}/admin`} target="_blank" rel="noreferrer">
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
        <FoldCard id="datos" title="Datos" summary={sumDatos}>
          <dl className="shp-kv">
            <dt>Dominio</dt>
            <dd>
              {b.demo?.url ?? b.domain ?? "Sin dominio"}
              {dom && <span className={dom.ok ? "muted" : "warn"}> · {dom.ok ? "responde" : `no responde${dom.status ? ` (${dom.status})` : ""}`}</span>}
            </dd>
            <dt>Alta en la base</dt>
            <dd>{date(b.createdAt)}</dd>
            <dt>Lanzada</dt>
            <dd>{date(b.launchedAt)}</dd>
            <dt>Instagram</dt>
            <dd>{b.ig ? `@${b.ig.username} · ${b.ig.status === "ok" ? "conectado" : b.ig.status} · sync ${ago(b.ig.lastSyncAt, now)}` : "No conectado"}</dd>
          </dl>
        </FoldCard>
        <FoldCard id="plan-y-cobro" title="Plan y cobro" summary={sumCobro}>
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
        </FoldCard>
      </div>

      <FoldCard id="plan-y-consumo-de-este-mes" title="Plan y consumo de este mes" summary={sumConsumo}>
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
      </FoldCard>

      <FoldCard id="pedidos" title="Pedidos" summary={sumPedidos}>
        <div className="kpis">
          <div className="kpi"><span className="l">Pedidos 7 días</span><strong className="num" style={{ fontSize: 24 }}>{b.d7.orders}</strong><span className="a-cap">{money(b.d7.sales)} en ventas</span></div>
          <div className="kpi"><span className="l">Pedidos 30 días</span><strong className="num" style={{ fontSize: 24 }}>{b.d30.orders}</strong><span className="a-cap">{money(b.d30.sales)} en ventas</span></div>
          <div className="kpi"><span className="l">Último pedido</span><strong style={{ fontSize: 20 }}>{ago(b.lastOrderAt, now)}</strong><span className="a-cap">{date(b.lastOrderAt, true)}</span></div>
        </div>
      </FoldCard>

      <FoldCard id="oportunidades" title="Oportunidades" summary={sumOpps}>
        <Opportunities list={opps} services={offered} />
        <p className="a-cap">
          Reglas sobre sus pedidos, Google Analytics y módulos de los últimos 30 días. <Link href="/app/oportunidades">Ver todas las marcas</Link>
        </p>
      </FoldCard>

      <FoldCard id="servicios" title="Servicios adicionales" summary={sumServicios}>
        {services.ready ? (
          <ServiceOrders list={services.list} canEdit={canEdit} month={limaMonth(now)} showBrand={false} empty="No ha pedido ningún servicio adicional." />
        ) : (
          <p className="a-cap">Falta correr la migración 0043 en Supabase.</p>
        )}
        <p className="a-cap">
          La marca los pide en Ajustes › Suscripción › Servicios. <Link href="/app/servicios">Catálogo y pedidos de todas las marcas</Link>
        </p>
      </FoldCard>

      <PresenceCard slug={b.slug} />

      <SeoCard slug={b.slug} serviceEmail={gaServiceEmail()} />

      <FoldCard id="trafico-google-analytics" title="Tráfico (Google Analytics)" summary={sumTrafico}>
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
      </FoldCard>

      {ins?.ok && (
        <div className="shp-pair">
          <FoldCard id="embudo-de-compra-30-dias" title="Embudo de compra · 30 días" summary={sumEmbudo}>
            <Funnel ins={ins} />
            <p className="a-cap">Personas únicas por paso, según Google Analytics. «Pago confirmado» se mide desde el servidor al confirmar el pago.</p>
          </FoldCard>
          <FoldCard id="de-donde-vienen-30-dias" title="De dónde vienen · 30 días" summary={sumFuentes}>
            <Channels ins={ins} />
            <p className="a-cap">Pedidos = pedidos registrados en la web desde esa fuente. Pagos = pagos confirmados. WhatsApp = clics al botón de WhatsApp.</p>
          </FoldCard>
        </div>
      )}

      <div className="a-grid2">
        <FoldCard id="equipo" title="Equipo" summary={sumEquipo}>
          <ul className="shp-list">
            {d.members.map((m) => (
              <li key={m.email}>
                <span className="stack">
                  <strong>{m.name ?? m.email}</strong>
                  {m.name && <span className="a-cap">{m.email}</span>}
                </span>
                <span className="a-cap">{isMemberRole(m.role) ? roleLabel(m.role) : m.role}</span>
              </li>
            ))}
            {d.members.length === 0 && <li className="muted">Sin usuarios.</li>}
          </ul>
        </FoldCard>
        <FoldCard id="modulos" title="Módulos" summary={sumModulos}>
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
        </FoldCard>
        <FoldCard id="videos-en-productos-plan-deluxe" title="Videos en productos (plan Deluxe)" summary={sumVideo}>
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
        </FoldCard>
        <CrmCard slug={b.slug} canEdit={access.role === "owner"} />
      </div>

      <FoldCard id="avisos-que-fallaron" title="Avisos que fallaron" summary={sumAvisos}>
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
      </FoldCard>

      <FoldCard id="historial-en-shopin" title="Historial en Shopin" summary={sumHistorial}>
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
      </FoldCard>
      {b.status !== "pilot" && launchCard}
    </ShopinShell>
  );
}
