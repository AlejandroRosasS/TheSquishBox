import { Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { serviceClient } from "@/lib/db/service";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { AiConfigEditor, AiKeyForm, AiUsageTable } from "@/components/shopin/AiAgentEditor";
import { aiConfig, agentServiceId, usageByBrand } from "@/lib/ai/server";
import { anthropicKey } from "@/lib/ai/claude";
import { limaMonth } from "@/lib/services";

export default function AsesorIaPage() {
  return (
    <Suspense fallback={<Loading />}>
      <AsesorIa />
    </Suspense>
  );
}

/** Asesor IA de SEO y GEO: packs, precios, modelos, llave de Claude, consumo por marca y pilotos. */
async function AsesorIa() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  const db = serviceClient();
  const [cfg, sid, key, usage, tenants] = await Promise.all([
    aiConfig(db),
    agentServiceId(db),
    anthropicKey(db),
    usageByBrand(limaMonth()),
    db.from("tenants").select("slug, name").order("name"),
  ]);
  const canEdit = access.role === "owner";
  const brands = (tenants.data ?? []).map((t) => ({ slug: t.slug as string, name: t.name as string }));

  return (
    <ShopinShell current="ia" email={access.email} role={access.role}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Asesor IA</h1>
          <p className="a-sub">
            Servicio recurrente: un asesor con Claude que evalúa la tienda, arma el perfil de la marca y escribe textos SEO e informes. Las marcas lo contratan solas en Admin › SEO › Asesor IA, con su tarjeta guardada.
          </p>
        </div>
      </div>
      {!sid || !usage.ready ? (
        <p className="shp-err">Falta correr la migración 0046_ai_agent.sql en Supabase.</p>
      ) : (
        <>
          <AiKeyForm hasKey={!!key} canEdit={canEdit} />
          <AiConfigEditor initial={cfg} canEdit={canEdit} />
          <AiUsageTable rows={usage.rows} brands={brands} packs={cfg.packs} fx={cfg.fx} canEdit={canEdit} />
        </>
      )}
    </ShopinShell>
  );
}
