import Link from "next/link";
import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { CopyValue, InvoiceActions } from "@/components/shopin/InvoiceActions";
import { date, serverNow } from "@/components/shopin/format";
import { DOC_TYPES, docLabel, isStale, STATUS_CLASS, STATUS_LABEL, type InvoiceStatus } from "@/lib/invoicing/rules";
import { invoicingSettings } from "@/lib/invoicing/server";
import { money } from "@/lib/billing/currency";
import { todayLima } from "@/lib/news";

export default function ComprobantePage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<Loading />}>
      <Comprobante params={params} />
    </Suspense>
  );
}

type Inv = {
  id: number;
  tenant_id: string | null;
  product?: string;
  charge_id: string;
  live: boolean;
  paid_at: string;
  doc_type: "factura" | "boleta";
  customer: { docType?: string; doc?: string; name?: string; address?: string; email?: string };
  description: string;
  amount: number;
  base: number;
  igv: number;
  currency: string;
  status: InvoiceStatus;
  channel: string | null;
  claimed_by: string | null;
  claimed_at: string | null;
  issuer_ruc: string | null;
  issued_type: string | null;
  series: string | null;
  number: number | null;
  issued_on: string | null;
  issued_by: string | null;
  skip_reason: string | null;
  notice_status: string;
  notice_attempts: number;
  notice_error: string | null;
};

const ACTION: Record<string, string> = {
  created: "Cobro confirmado: comprobante pendiente",
  notice_sent: "Aviso por correo enviado",
  claimed: "Tomado para emitir",
  issued: "Emitido y registrado",
  released: "Devuelto a pendiente",
  skipped: "Marcado «no se emite»",
};

/** Un comprobante: todos los datos para emitirlo en SOL, la reserva y el historial. */
async function Comprobante({ params }: { params: Promise<{ id: string }> }) {
  const access = await shopinAccess({ accountant: true });
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const { id } = await params;
  const db = serviceClient();
  const { data } = /^\d+$/.test(id) && access.role !== "support" ? await db.from("billing_invoices").select("*").eq("id", Number(id)).maybeSingle() : { data: null };
  if (!data) {
    return (
      <ShopinShell current="comprobantes" email={access.email} role={access.role}>
        <h1 className="a-h1">No existe ese comprobante</h1>
        <Link className="a-btn" href="/app/comprobantes">Volver a Comprobantes</Link>
      </ShopinShell>
    );
  }
  const inv = data as Inv;
  const [{ data: t }, { data: ev }, settings] = await Promise.all([
    inv.tenant_id ? db.from("tenants").select("name, slug").eq("id", inv.tenant_id).maybeSingle() : Promise.resolve({ data: null as { name: string; slug: string } | null }),
    db.from("billing_invoice_events").select("actor, action, detail, at").eq("invoice_id", inv.id).order("at"),
    invoicingSettings(db),
  ]);
  const ids = [...new Set([inv.claimed_by, inv.issued_by, ...((ev ?? []) as { actor: string | null }[]).map((e) => e.actor)].filter((x): x is string => Boolean(x)))];
  const who = new Map<string, string>();
  await Promise.all(ids.map(async (u) => {
    const { data: x } = await db.auth.admin.getUserById(u);
    who.set(u, x.user?.email ?? "alguien");
  }));
  const c = inv.customer ?? {};
  const mine = inv.claimed_by === access.userId;
  const stale = isStale(inv.status, inv.claimed_at, serverNow());

  return (
    <ShopinShell current="comprobantes" email={access.email} role={access.role}>
      <div className="shp-h">
        <div className="stack g1">
          <Link className="a-cap" href="/app/comprobantes">← Comprobantes</Link>
          <h1 className="a-h1">{inv.status === "issued" ? docLabel(inv.issued_type ?? inv.doc_type, inv.series, inv.number) : `${inv.doc_type === "factura" ? "Factura" : "Boleta"} por emitir`} · {money(Number(inv.amount), inv.currency)}</h1>
          <p className="a-sub">{t?.name ?? `${inv.customer?.name || "Cliente"}${inv.product && inv.product !== "shopin" ? ` (${inv.product})` : ""}`} · cobrado el {date(inv.paid_at, true)}</p>
        </div>
        <span className={`st ${STATUS_CLASS[inv.status]}`}>{STATUS_LABEL[inv.status]}</span>
      </div>

      {!inv.live && <p className="a-banner warn" role="alert">Cobro en MODO PRUEBA de Culqi: NO lo emitas en SOL. Sirve para probar el flujo.</p>}
      {stale && <p className="a-banner warn" role="alert">Tomado hace más de 2 días sin registrar el resultado. Revisa en SOL si se emitió: si sí, regístralo; si no, devuélvelo a pendiente.</p>}

      <section className="a-card stack g2" aria-labelledby="cp-datos">
        <h2 className="a-label" id="cp-datos">Datos para SOL</h2>
        <dl className="shp-dl">
          <dt>Emisor</dt><dd>{settings.issuerRuc ? <CopyValue value={settings.issuerRuc} /> : <span className="warn">Falta el RUC emisor en Ajustes</span>}{settings.issuerName ? ` · ${settings.issuerName}` : ""}</dd>
          <dt>Tipo</dt><dd>{inv.doc_type === "factura" ? "Factura electrónica" : "Boleta de venta electrónica"}</dd>
          <dt>Cliente</dt><dd><CopyValue value={c.name || ""} /></dd>
          <dt>Documento</dt><dd>{c.doc ? <>{DOC_TYPES[c.docType ?? ""] ?? "Doc."} <CopyValue value={c.doc} /></> : "Sin documento"}</dd>
          {c.address ? <><dt>Dirección</dt><dd><CopyValue value={c.address} /></dd></> : null}
          <dt>Correo del cliente</dt><dd>{c.email ? <CopyValue value={c.email} /> : "—"}</dd>
          <dt>Descripción</dt><dd><CopyValue value={inv.description} /></dd>
          <dt>Moneda</dt><dd>{inv.currency === "USD" ? <b>Dólares (US$): en SOL elige la moneda «Dólar americano»</b> : "Soles (S/)"}</dd>
          <dt>Cantidad</dt><dd>1 (servicio, unidad ZZ)</dd>
          <dt>Valor de venta</dt><dd><CopyValue value={Number(inv.base).toFixed(2)} /> {inv.currency}</dd>
          <dt>IGV 18 %</dt><dd>{Number(inv.igv).toFixed(2)} {inv.currency}</dd>
          <dt>Total</dt><dd><b><CopyValue value={Number(inv.amount).toFixed(2)} /> {inv.currency}</b> (operación gravada · forma de pago: contado, ya pagado con tarjeta)</dd>
          <dt>Cobro Culqi</dt><dd className="a-cap">{inv.charge_id}</dd>
        </dl>
      </section>

      <InvoiceActions
        id={inv.id}
        status={inv.status}
        docType={inv.doc_type}
        canSkip={access.role === "owner"}
        mine={mine}
        claimedBy={inv.claimed_by ? who.get(inv.claimed_by) ?? "otra persona" : null}
        claimedAt={inv.claimed_at}
        today={todayLima()}
        notice={{ status: inv.notice_status, attempts: inv.notice_attempts, error: inv.notice_error }}
      />

      {inv.status === "issued" && (
        <section className="a-card stack g1">
          <h2 className="a-label">Emitido</h2>
          <p>{docLabel(inv.issued_type ?? inv.doc_type, inv.series, inv.number)} · emitido el {date(inv.issued_on)} por RUC {inv.issuer_ruc}{inv.channel === "sol" ? " en SUNAT SOL" : ""}.</p>
          <p className="a-cap">Tomado por {inv.claimed_by ? who.get(inv.claimed_by) : "—"} · registrado por {inv.issued_by ? who.get(inv.issued_by) : "—"}.</p>
        </section>
      )}
      {inv.status === "skipped" && <p className="a-sub">No se emite: {inv.skip_reason}</p>}

      <section className="a-card">
        <h2 className="a-label">Historial</h2>
        <ul className="shp-list">
          {((ev ?? []) as { actor: string | null; action: string; detail: Record<string, unknown>; at: string }[]).map((e, i) => (
            <li key={i}>
              <span className="stack">
                <strong>{ACTION[e.action] ?? e.action}</strong>
                <span className="a-cap">
                  {e.actor ? who.get(e.actor) : "Shopin"}
                  {typeof e.detail?.reason === "string" ? ` · ${e.detail.reason}` : ""}
                  {e.action === "issued" ? ` · ${String(e.detail.series)}-${String(e.detail.number)}` : ""}
                </span>
              </span>
              <span className="a-cap">{date(e.at, true)}</span>
            </li>
          ))}
        </ul>
      </section>
    </ShopinShell>
  );
}
