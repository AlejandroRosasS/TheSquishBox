import type { Metadata } from "next";
import { Suspense } from "react";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { readPayLink } from "@/lib/billing/payLink";
import { SHOPIN_LOGOS, SHOPIN_LOGO_RATIO, shopinAssetUrl } from "@/lib/shopin/brand";
import { PayScreen } from "./PayScreen";
import type { PayDefaults } from "@/components/billing/PlanPayForm";
import type { ReceiptData } from "@/lib/invoicing/rules";

export const metadata: Metadata = { title: "Pago de tu plan · Shopin", robots: { index: false, follow: false } };

const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Página de pago de Shopin: el único lugar donde se cobra el plan de una marca. Se ve como
 * www.prep4sales.com/shopin/pagar (la URL afiliada a Culqi), que la web corporativa reenvía aquí.
 * Se llega desde «Pagar» en el panel de la marca, con un enlace firmado que vence en 30 minutos
 * (src/lib/billing/payLink.ts). Abierta sin sesión en src/proxy.ts (SHOPIN_SERVER).
 */
type Search = Promise<{ t?: string }>;

export default function PayPage({ searchParams }: { searchParams: Search }) {
  return (
    <Suspense fallback={<main className="shp-login shp-pay" id="contenido"><div className="a-card"><p className="a-sub" aria-busy="true">Cargando…</p></div></main>}>
      <Pay searchParams={searchParams} />
    </Suspense>
  );
}

async function Pay({ searchParams }: { searchParams: Search }) {
  const { t } = await searchParams;
  const intent = readPayLink(t);
  let brand = "";
  let defaults: PayDefaults | null = null;
  if (intent && serviceConfigured()) {
    const db = serviceClient();
    const [{ data: tenant }, { data: profile }, { data: sf }] = await Promise.all([
      db.from("tenants").select("name").eq("id", intent.tenantId).maybeSingle(),
      db.from("billing_profiles").select("email, ruc, business_name, receipt_type, receipt_doc_type, receipt_doc, receipt_name, receipt_address").eq("tenant_id", intent.tenantId).maybeSingle(),
      db.from("site_docs").select("business:body->business").eq("tenant_id", intent.tenantId).eq("kind", "storefront").eq("stage", "published").maybeSingle(),
    ]);
    const biz = (sf?.business ?? {}) as Record<string, unknown>;
    const receipt: Partial<ReceiptData> | null = profile?.receipt_doc
      ? { type: profile.receipt_type === "factura" ? "factura" : "boleta", docType: str(profile.receipt_doc_type), doc: str(profile.receipt_doc), name: str(profile.receipt_name), address: str(profile.receipt_address) }
      : null;
    brand = str(tenant?.name);
    defaults = {
      email: str(profile?.email) || str(biz.email),
      receipt,
      ruc: str(profile?.ruc) || str(biz.ruc) || null,
      businessName: str(profile?.business_name) || str(biz.legalName) || null,
      phone: str(biz.phone),
      address: str(biz.address),
    };
  }

  return (
    <main className="shp-login shp-pay" id="contenido">
      <div className="a-card">
        <div className="stack g2" style={{ alignItems: "center", textAlign: "center" }}>
          {/* URL absoluta: la página se ve desde www.prep4sales.com, que no tiene las fotos de Shopin. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <p className="shp-logo"><img src={shopinAssetUrl(SHOPIN_LOGOS.logoOnLight)} alt="Shopin" height={40} width={Math.round(40 * SHOPIN_LOGO_RATIO)} /></p>
          {brand && <p className="a-sub">Pago del plan de <b>{brand}</b></p>}
        </div>
        {intent && defaults && t ? (
          <PayScreen token={t} plan={intent.plan} back={intent.back} defaults={defaults} />
        ) : (
          <p className="a-sub" role="alert">El enlace de pago venció o no es válido. Vuelve al panel de tu tienda y dale «Pagar» de nuevo.</p>
        )}
        <p className="a-cap" style={{ textAlign: "center" }}>Cobra Shopin, de Prep4Sales. Tu tarjeta se escribe en la ventana segura de Culqi.</p>
      </div>
    </main>
  );
}
