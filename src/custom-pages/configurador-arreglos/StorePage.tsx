import Link from "next/link";
import type { TenantBundle } from "@/tenants";
import type { EnabledCustomPage } from "@/lib/customPages";
import { CONTACT_ROUTE } from "@/lib/legal";

/**
 * Configurador de arreglos (tienda). Por ahora solo la página prendida en su dirección;
 * el paso a paso (banda de precio, flores por color, florero, fotos) llega en la siguiente parte.
 */
export function ArrangementStorePage({ bundle, page }: { bundle: TenantBundle; page: EnabledCustomPage }) {
  return (
    <div className="wrap" style={{ paddingBlock: "48px 96px" }}>
      <div className="stack g5" style={{ maxWidth: 640 }}>
        <p className="eyebrow">{bundle.tenant.name}</p>
        <h1 className="h1">{page.label}</h1>
        <p className="lead">Estamos preparando esta página. Mientras tanto, cuéntanos qué arreglo tienes en mente y lo armamos contigo.</p>
        <div className="row g3 wrap-row">
          <Link className="btn" href={CONTACT_ROUTE}>Escríbenos</Link>
          <Link className="btn ghost" href="/tienda">Ver la tienda</Link>
        </div>
      </div>
    </div>
  );
}
