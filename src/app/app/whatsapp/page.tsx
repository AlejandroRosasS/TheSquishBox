import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { WaConfigEditor, WaUsageTable } from "@/components/shopin/WaPacksEditor";
import { MISSING_0049, waConfig, waUsageByBrand } from "@/lib/whatsapp/server";
import { limaMonth } from "@/lib/services";

export default function WhatsAppPage() {
  return (
    <Suspense fallback={<Loading />}>
      <WhatsApp />
    </Suspense>
  );
}

/** Avisos por WhatsApp: paquetes que compran las marcas (nunca incluidos en un plan), costo de Meta y consumo. */
async function WhatsApp() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const db = serviceClient();
  const [cfg, usage, tenants] = await Promise.all([waConfig(db), waUsageByBrand(limaMonth()), db.from("tenants").select("slug, name").order("name")]);
  const canEdit = access.role === "owner";
  const brands = (tenants.data ?? []).map((t) => ({ slug: t.slug as string, name: t.name as string }));
  const configured = Boolean(process.env.WHATSAPP_TOKEN?.trim() && process.env.WHATSAPP_PHONE_NUMBER_ID?.trim());
  const template = Boolean(process.env.WHATSAPP_TEMPLATE?.trim());

  return (
    <ShopinShell current="whatsapp" email={access.email} role={access.role}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Avisos por WhatsApp</h1>
          <p className="a-sub">
            Paquetes de avisos de pedidos por WhatsApp. Nunca vienen incluidos en un plan: cualquier marca los compra aparte en Admin › Notificaciones, con su tarjeta guardada. Sin paquete, WhatsApp no avisa (Telegram y correo siguen igual).
          </p>
        </div>
      </div>
      {(!configured || !template) && (
        <p className="shp-err">
          {!configured ? "Falta conectar el número de WhatsApp de la plataforma: WHATSAPP_TOKEN y WHATSAPP_PHONE_NUMBER_ID como variables compartidas del team en Vercel (para todas las marcas y Shopin). " : ""}
          {!template ? "Falta WHATSAPP_TEMPLATE (plantilla de utilidad aprobada por Meta). Sin plantilla, WhatsApp solo entrega si la persona escribió al número en las últimas 24 horas." : ""}
          {" "}Pasos en docs/ALERTAS.md.
        </p>
      )}
      {!usage.ready ? (
        <p className="shp-err">{MISSING_0049}</p>
      ) : (
        <>
          <WaConfigEditor initial={cfg} canEdit={canEdit} />
          <WaUsageTable rows={usage.rows} brands={brands} cfg={cfg} canEdit={canEdit} />
        </>
      )}
    </ShopinShell>
  );
}
