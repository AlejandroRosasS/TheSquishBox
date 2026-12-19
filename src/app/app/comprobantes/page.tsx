import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { InvoicingSettingsForm } from "@/components/shopin/InvoiceActions";
import { date, serverNow } from "@/components/shopin/format";
import { docLabel, isStale, STATUS_CLASS, STATUS_LABEL, type InvoiceStatus } from "@/lib/invoicing/rules";
import { invoicingFrom } from "@/lib/invoicing/server";
import { money } from "@/lib/billing/currency";

type Search = Promise<Record<string, string | undefined>>;

export default function ComprobantesPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<Loading />}>
      <Comprobantes searchParams={searchParams} />
    </Suspense>
  );
}

const TABS = [
  { key: "por-emitir", label: "Por emitir", statuses: ["pending", "manual", "auto"] },
  { key: "emitidos", label: "Emitidos", statuses: ["issued"] },
  { key: "todos", label: "Todos", statuses: ["pending", "manual", "auto", "issued", "skipped"] },
] as const;

const SIZES = [10, 25, 50, 100];

type Row = {
  id: number;
  tenant_id: string | null;
  product?: string;
  live: boolean;
  doc_type: string;
  customer: { name?: string; doc?: string };
  amount: number;
  currency: string;
  status: InvoiceStatus;
  claimed_at: string | null;
  series: string | null;
  number: number | null;
  issued_type: string | null;
  notice_status: string;
  paid_at: string;
};

const ymd = (v: string | undefined) => (v && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : "");
/** Inicio del día en Lima (UTC-5, sin horario de verano). */
const limaStart = (d: string) => `${d}T00:00:00-05:00`;
const nextDay = (d: string) => new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

/** Comprobantes de los planes: lo que falta emitir en SUNAT SOL, lo emitido y los ajustes del emisor. */
async function Comprobantes({ searchParams }: { searchParams: Search }) {
  const access = await shopinAccess({ accountant: true });
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  if (access.role === "support") {
    return (
      <ShopinShell current="comprobantes" email={access.email} role={access.role}>
        <h1 className="a-h1">Comprobantes</h1>
        <p className="a-sub">Soporte no maneja comprobantes.</p>
      </ShopinShell>
    );
  }
  const sp = await searchParams;
  const canSettings = access.role === "owner";
  const showSettings = canSettings && sp.ver === "ajustes";
  const tab = TABS.find((t) => t.key === sp.ver) ?? TABS[0];
  const f = {
    desde: ymd(sp.desde),
    hasta: ymd(sp.hasta),
    marca: /^[0-9a-f-]{36}$/.test(sp.marca ?? "") ? sp.marca! : "",
    tipo: sp.tipo === "factura" || sp.tipo === "boleta" ? sp.tipo : "",
    estado: (tab.statuses as readonly string[]).includes(sp.estado ?? "") ? sp.estado! : "",
    q: (sp.q ?? "").replace(/[,()*%\\]/g, " ").trim().slice(0, 60),
  };
  const por = SIZES.includes(Number(sp.por)) ? Number(sp.por) : SIZES[0];
  const page = Math.max(1, Math.min(1000, Math.floor(Number(sp.p) || 1)));
  const db = serviceClient();

  let query = db
    .from("billing_invoices")
    .select("id, tenant_id, product, live, currency, doc_type, customer, amount, status, claimed_at, series, number, issued_type, notice_status, paid_at", { count: "exact" })
    .in("status", f.estado ? [f.estado] : [...tab.statuses]);
  if (f.desde) query = query.gte("paid_at", limaStart(f.desde));
  if (f.hasta) query = query.lt("paid_at", limaStart(nextDay(f.hasta)));
  if (f.marca) query = query.eq("tenant_id", f.marca);
  if (f.tipo) query = query.eq("doc_type", f.tipo);
  if (f.q) {
    const num = /^([A-Za-z0-9]{4})-0*(\d{1,8})$/.exec(f.q);
    if (num) query = query.eq("series", num[1].toUpperCase()).eq("number", Number(num[2]));
    else query = query.or(`customer->>name.ilike.*${f.q}*,customer->>doc.ilike.*${f.q}*,charge_id.ilike.*${f.q}*`);
  }
  const from = (page - 1) * por;
  const [rows, setting, tenants] = await Promise.all([
    showSettings ? null : query.order("paid_at", { ascending: tab.key === "por-emitir" }).order("id").range(from, from + por - 1),
    db.from("platform_settings").select("value").eq("key", "invoicing").maybeSingle(),
    db.from("tenants").select("id, name").order("name"),
  ]);
  const ready = !rows?.error && !setting.error;
  const s = invoicingFrom(setting.data?.value);
  const brands = (tenants.data ?? []) as { id: string; name: string }[];
  const name = new Map(brands.map((t) => [t.id, t.name]));
  const list = (rows?.data ?? []) as Row[];
  const total = rows?.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / por));
  const now = serverNow();
  const filtered = Boolean(f.desde || f.hasta || f.marca || f.tipo || f.estado || f.q);
  const link = (patch: Record<string, string | number>) => {
    const u = new URLSearchParams();
    const all = { ver: tab.key, ...f, por: por === SIZES[0] ? "" : String(por), p: "", ...patch };
    for (const [k, v] of Object.entries(all)) if (v !== "" && v != null) u.set(k, String(v));
    return `/app/comprobantes?${u.toString()}`;
  };

  return (
    <ShopinShell current="comprobantes" email={access.email} role={access.role}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Comprobantes</h1>
          <p className="a-sub">Boletas y facturas de las suscripciones que cobra Shopin. Por ahora se emiten a mano en SUNAT SOL: toma el caso aquí, emítelo en SOL y registra la serie y el número.</p>
        </div>
      </div>
      {!ready && <p className="shp-err">Falta correr la migración 0035_invoices.sql en Supabase.</p>}

      <nav className="row g2 wrap-row" aria-label="Secciones de comprobantes">
        {TABS.map((t) => {
          const on = !showSettings && t.key === tab.key;
          return <Link key={t.key} className={`a-btn sm${on ? " primary" : ""}`} href={`/app/comprobantes?ver=${t.key}`} aria-current={on ? "page" : undefined}>{t.label}</Link>;
        })}
        {canSettings && (
          <Link className={`a-btn sm${showSettings ? " primary" : ""}`} href="/app/comprobantes?ver=ajustes" aria-current={showSettings ? "page" : undefined} aria-label="Ajustes de comprobantes" title="Ajustes">
            <span aria-hidden="true" style={{ fontSize: 16 }}>⚙</span>
          </Link>
        )}
      </nav>

      {showSettings ? (
        <>
          <InvoicingSettingsForm issuerRuc={s.issuerRuc} issuerName={s.issuerName} accountantEmails={s.accountantEmails.join(", ")} />
          <p className="a-cap">Acceso del contador: créale un usuario en Supabase (Authentication › Add user) y agrégalo en platform_admins con el rol «accountant». Al entrar activa su código de verificación y solo ve esta sección.</p>
        </>
      ) : (
        <>
          <form className="a-card shp-filters" method="get" action="/app/comprobantes" aria-label="Filtros">
            <input type="hidden" name="ver" value={tab.key} />
            <div className="a-field">
              <label htmlFor="cf-q">Buscar</label>
              <input id="cf-q" name="q" className="a-input" defaultValue={f.q} placeholder="Cliente, RUC/DNI, E001-12 o chr_…" />
            </div>
            <div className="a-field">
              <label htmlFor="cf-desde">Cobrado desde</label>
              <input id="cf-desde" name="desde" type="date" className="a-input" defaultValue={f.desde} />
            </div>
            <div className="a-field">
              <label htmlFor="cf-hasta">Hasta</label>
              <input id="cf-hasta" name="hasta" type="date" className="a-input" defaultValue={f.hasta} />
            </div>
            <div className="a-field">
              <label htmlFor="cf-marca">Marca</label>
              <select id="cf-marca" name="marca" className="a-input" defaultValue={f.marca}>
                <option value="">Todas</option>
                {brands.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
            </div>
            <div className="a-field">
              <label htmlFor="cf-tipo">Tipo</label>
              <select id="cf-tipo" name="tipo" className="a-input" defaultValue={f.tipo}>
                <option value="">Boletas y facturas</option>
                <option value="boleta">Boletas</option>
                <option value="factura">Facturas</option>
              </select>
            </div>
            {tab.statuses.length > 1 && (
              <div className="a-field">
                <label htmlFor="cf-estado">Estado</label>
                <select id="cf-estado" name="estado" className="a-input" defaultValue={f.estado}>
                  <option value="">Todos</option>
                  {tab.statuses.map((x) => <option key={x} value={x}>{STATUS_LABEL[x]}</option>)}
                </select>
              </div>
            )}
            <div className="a-field">
              <label htmlFor="cf-por">Mostrar</label>
              <select id="cf-por" name="por" className="a-input" defaultValue={String(por)}>
                {SIZES.map((n) => <option key={n} value={n}>{n} por página</option>)}
              </select>
            </div>
            <div className="row g2 shp-filters-go">
              <button type="submit" className="a-btn primary">Filtrar</button>
              {filtered && <Link className="a-btn" href={`/app/comprobantes?ver=${tab.key}${por === SIZES[0] ? "" : `&por=${por}`}`}>Limpiar</Link>}
            </div>
          </form>

          <section className="a-card">
            <p className="a-cap" role="status">{total === 0 ? "" : `${from + 1}–${Math.min(from + por, total)} de ${total}`}</p>
            {list.length === 0 ? (
              <p className="a-sub">{filtered ? "Ningún comprobante coincide con los filtros." : tab.key === "por-emitir" ? "No hay comprobantes por emitir." : "Todavía no hay comprobantes."}</p>
            ) : (
              <ul className="shp-list">
                {list.map((r) => {
                  const stale = isStale(r.status, r.claimed_at, now);
                  return (
                    <li key={r.id}>
                      <span className="stack">
                        <Link href={`/app/comprobantes/${r.id}`}>
                          <strong>{r.status === "issued" ? docLabel(r.issued_type ?? r.doc_type, r.series, r.number) : r.doc_type === "factura" ? "Factura" : "Boleta"} · {money(Number(r.amount), r.currency)} · {(r.tenant_id && name.get(r.tenant_id)) || `${r.customer?.name || "Cliente"}${r.product && r.product !== "shopin" ? ` (${r.product})` : ""}`}</strong>
                        </Link>
                        <span className="a-cap">
                          {r.customer?.name || "(sin nombre)"}{r.customer?.doc ? ` · ${r.customer.doc}` : ""} · cobrado {date(r.paid_at, true)}
                          {!r.live && <b className="warn"> · PRUEBA: no emitir</b>}
                          {r.notice_status === "failed" && <span className="warn"> · aviso por correo falló</span>}
                          {stale && <span className="warn"> · tomado hace más de 2 días: revisar</span>}
                        </span>
                      </span>
                      <span className={`st ${STATUS_CLASS[r.status]}`}>{STATUS_LABEL[r.status]}</span>
                    </li>
                  );
                })}
              </ul>
            )}
            {pages > 1 && (
              <nav className="row g2 between" aria-label="Páginas" style={{ marginTop: 12 }}>
                {page > 1 ? <Link className="a-btn sm" href={link({ p: page - 1 })}>‹ Anterior</Link> : <span />}
                <span className="a-cap">Página {page} de {pages}</span>
                {page < pages ? <Link className="a-btn sm" href={link({ p: page + 1 })}>Siguiente ›</Link> : <span />}
              </nav>
            )}
          </section>
        </>
      )}
    </ShopinShell>
  );
}
