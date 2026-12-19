import type { Metadata } from "next";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { readPayLink } from "@/lib/billing/payLink";
import { ShopinLogo } from "@/components/shopin/ShopinLogo";
import { PayScreen } from "./PayScreen";
import type { PayDefaults } from "@/components/billing/PlanPayForm";
import type { ReceiptData } from "@/lib/invoicing/rules";

export const metadata: Metadata = { title: "Pago de tu plan" };
export const dynamic = "force-dynamic";

const str = (v: unknown) => (typeof v === "string" ? v : "");

/**
 * Página de pago de Shopin: el único lugar donde se cobra el plan de una marca (la URL afiliada a Culqi).
 * Se llega desde «Pagar» en el panel de la marca, con un enlace firmado que vence en 30 minutos
 * (src/lib/billing/payLink.ts). Abierta sin sesión en src/proxy.ts.
 */
export default async function PayPage({ searchParams }: { searchParams: Promise<{ t?: string }> }) {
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
          <p className="shp-logo"><ShopinLogo height={40} /></p>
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
