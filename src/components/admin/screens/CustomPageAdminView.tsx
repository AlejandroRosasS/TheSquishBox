"use client";

import Link from "next/link";
import { useAdmin } from "../AdminContext";
import { AdminPage } from "../AdminPage";
import { ADMIN_PANELS } from "@/custom-pages/admin";
import { modulesFor } from "@/lib/customPages";
import { withBase } from "@/lib/basePath";

/**
 * Panel de una página a medida (/admin/a-medida/<módulo>). Va aparte del admin general y se marca como
 * hecho a medida para la marca. Prender, nombre del link y dirección están en Ajustes › Módulos.
 */
export function CustomPageAdminView({ moduleKey }: { moduleKey: string }) {
  const { bundle } = useAdmin();
  const { tenant } = bundle;
  const mod = modulesFor(tenant.slug).find((m) => m.key === moduleKey);
  const Panel = ADMIN_PANELS[moduleKey];

  if (!mod || !Panel) {
    return (
      <AdminPage title="A medida">
        <div className="a-card stack g3" style={{ maxWidth: 520 }}>
          <h1 className="a-h1">Esta página a medida no está disponible</h1>
          <p className="a-sub">No es parte de {tenant.name}.</p>
          <Link className="a-btn" href="/admin/ajustes#modulos" style={{ alignSelf: "flex-start" }}>Ir a Módulos</Link>
        </div>
      </AdminPage>
    );
  }

  const s = tenant.customPages?.[mod.key];
  const on = !!s?.enabled;
  return (
    <AdminPage title={mod.title} back={{ href: "/admin/ajustes#modulos", label: "Módulos" }}>
      <div className="stack g5">
        <header className="a-card" style={{ borderStyle: "dashed", background: "var(--a-purple-bg)" }}>
          <p className="a-navlabel" style={{ padding: 0, color: "var(--a-purple)" }}>A medida para {tenant.name}</p>
          <div className="row between g3" style={{ flexWrap: "wrap" }}>
            <h1 className="a-h1">{mod.title}</h1>
            <span className={`st ${on ? "pagado" : "cancelado"}`}>{on ? `Prendida en /${s!.path}` : "Apagada en la tienda"}</span>
          </div>
          <p className="a-sub">{mod.description} Esta sección se hizo especialmente para tu marca y no cambia el resto del panel.</p>
          <div className="row g2" style={{ flexWrap: "wrap" }}>
            <Link className="a-btn" href="/admin/ajustes#modulos">Prender o cambiar el link</Link>
            {on && <a className="a-btn" href={withBase(`/${s!.path}`)} target="_blank" rel="noreferrer">Ver en la tienda</a>}
          </div>
        </header>
        <Panel />
      </div>
    </AdminPage>
  );
}
