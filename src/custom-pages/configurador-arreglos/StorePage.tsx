import Link from "next/link";
import type { TenantBundle } from "@/tenants";
import type { EnabledCustomPage } from "@/lib/customPages";
import { CONTACT_ROUTE } from "@/lib/legal";
import { MODULE_KEY, normalizePublic } from "./config";
import { ArrangementBuilder } from "./Builder";

/** Configurador de arreglos (tienda). Usa lo publicado desde su panel: bandas, insumos con precio y paletas. */
export function ArrangementStorePage({ bundle, page }: { bundle: TenantBundle; page: EnabledCustomPage }) {
  const data = normalizePublic(bundle.tenant.customPages?.[MODULE_KEY]?.data);
  const ready = !!data && data.items.some((i) => i.kind === "flor" && i.bands.length);
  return (
    <div className="wrap" style={{ paddingBlock: "40px 96px" }}>
      <div className="stack g3" style={{ maxWidth: 720, marginBottom: 32 }}>
        <p className="eyebrow">{bundle.tenant.name}</p>
        <h1 className="h1">{page.label}</h1>
        <p className="lead">
          {ready
            ? "Elige una banda, tus flores y colores, y si lo quieres con florero. Te confirmamos el precio y la entrega por WhatsApp."
            : "Estamos preparando esta página. Mientras tanto, cuéntanos qué arreglo tienes en mente y lo armamos contigo."}
        </p>
      </div>
      {ready ? (
        <ArrangementBuilder data={data} title={page.label} />
      ) : (
        <div className="row g3 wrap-row">
          <Link className="btn" href={CONTACT_ROUTE}>Escríbenos</Link>
          <Link className="btn ghost" href="/tienda">Ver la tienda</Link>
        </div>
      )}
    </div>
  );
}
