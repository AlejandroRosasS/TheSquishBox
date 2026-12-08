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
import { soles } from "@/lib/plans";

type Search = Promise<{ ver?: string; ajustes?: string }>;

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

type Row = {
  id: number;
  tenant_id: string;
  live: boolean;
  doc_type: string;
  customer: { name?: string; doc?: string };
  amount: number;
  status: InvoiceStatus;
  claimed_at: string | null;
  series: string | null;
  number: number | null;
  issued_type: string | null;
  notice_status: string;
  paid_at: string;
};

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
  const { ver, ajustes } = await searchParams;
  const tab = TABS.find((t) => t.key === ver) ?? TABS[0];
  const db = serviceClient();
  const [rows, setting, tenants] = await Promise.all([
    db.from("billing_invoices").select("id, tenant_id, live, doc_type, customer, amount, status, claimed_at, series, number, issued_type, notice_status, paid_at").in("status", [...tab.statuses]).order("created_at", { ascending: tab.key === "por-emitir" }).limit(200),
    db.from("platform_settings").select("value").eq("key", "invoicing").maybeSingle(),
    db.from("tenants").select("id, name"),
  ]);
  const ready = !rows.error;
  const s = invoicingFrom(setting.data?.value);
  const name = new Map(((tenants.data ?? []) as { id: string; name: string }[]).map((t) => [t.id, t.name]));
  const list = (rows.data ?? []) as Row[];
  const now = serverNow();
  const canSettings = access.role === "owner" && ready;
  const showSettings = canSettings && ajustes === "1";

  return (
    <ShopinShell current="comprobantes" email={access.email} role={access.role}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Comprobantes</h1>
          <p className="a-sub">Boletas y facturas de las suscripciones que cobra Shopin. Por ahora se emiten a mano en SUNAT SOL: toma el caso aquí, emítelo en SOL y registra la serie y el número.</p>
        </div>
      </div>
      {!ready && <p className="shp-err">Falta correr la migración 0035_invoices.sql en Supabase.</p>}

      <div className="row g2 wrap-row">
        <nav className="row g2 wrap-row" aria-label="Filtro">
          {TABS.map((t) => (
            <Link key={t.key} className={`a-btn sm${t.key === tab.key ? " primary" : ""}`} href={`/shopin/comprobantes?ver=${t.key}${showSettings ? "&ajustes=1" : ""}`} aria-current={t.key === tab.key ? "page" : undefined}>{t.label}</Link>
          ))}
        </nav>
        {canSettings && (
          <Link
            className={`a-btn sm${showSettings ? " primary" : ""}`}
            href={`/shopin/comprobantes?ver=${tab.key}${showSettings ? "" : "&ajustes=1"}`}
            aria-label={showSettings ? "Cerrar ajustes" : "Ajustes de comprobantes"}
            aria-expanded={showSettings}
            title="Ajustes"
          >
            <span aria-hidden="true" style={{ fontSize: 16 }}>⚙</span>
          </Link>
        )}
      </div>

      <section className="a-card">
        {list.length === 0 ? (
          <p className="a-sub">{tab.key === "por-emitir" ? "No hay comprobantes por emitir." : "Todavía no hay comprobantes."}</p>
        ) : (
          <ul className="shp-list">
            {list.map((r) => {
              const stale = isStale(r.status, r.claimed_at, now);
              return (
                <li key={r.id}>
                  <span className="stack">
                    <Link href={`/shopin/comprobantes/${r.id}`}>
                      <strong>{r.status === "issued" ? docLabel(r.issued_type ?? r.doc_type, r.series, r.number) : r.doc_type === "factura" ? "Factura" : "Boleta"} · {soles(Number(r.amount))} · {name.get(r.tenant_id) ?? "Marca"}</strong>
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
      </section>

      {showSettings && (
        <InvoicingSettingsForm issuerRuc={s.issuerRuc} issuerName={s.issuerName} accountantEmails={s.accountantEmails.join(", ")} />
      )}
      {showSettings && (
        <p className="a-cap">
          Acceso del contador: créale un usuario en Supabase (Authentication › Add user) y agrégalo en platform_admins con el rol «accountant». Al entrar activa su código de verificación y solo ve esta sección.
        </p>
      )}
    </ShopinShell>
  );
}
