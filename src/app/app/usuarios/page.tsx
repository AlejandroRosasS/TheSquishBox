import type { Metadata } from "next";
import { Fragment, Suspense } from "react";
import { shopinAccess } from "@/lib/shopin/access";
import { teamEmailReady } from "@/lib/team/email";
import { ShopinShell, Loading } from "@/components/shopin/ShopinShell";
import { ShopinLogin } from "@/components/shopin/ShopinLogin";
import { ShopinUsers } from "@/components/shopin/ShopinUsers";
import { PLATFORM_ROLES } from "@/lib/shopin/roles";
import { listShopinUsers } from "./actions";

export const metadata: Metadata = { title: "Usuarios" };

export default function UsuariosPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Usuarios />
    </Suspense>
  );
}

/** Shopin › Usuarios: quién entra a Shopin y con qué perfil. Solo Dueños. */
async function Usuarios() {
  const access = await shopinAccess();
  if (access.state !== "ok") return <ShopinLogin access={access} />;
  if (access.role !== "owner") {
    return (
      <ShopinShell current="usuarios" email={access.email} role={access.role}>
        <h1 className="a-h1">Usuarios</h1>
        <p className="a-sub">Solo un Dueño de Shopin ve y cambia los usuarios.</p>
      </ShopinShell>
    );
  }
  const users = await listShopinUsers();
  return (
    <ShopinShell current="usuarios" email={access.email} role={access.role}>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Usuarios</h1>
          <p className="a-sub">Quién entra a Shopin y qué ve. Todos entran con contraseña y código de la app de autenticación.</p>
        </div>
      </div>
      <section className="a-card" aria-label="Perfiles">
        <dl className="shp-dl">
          {PLATFORM_ROLES.map((r) => (
            <Fragment key={r.role}>
              <dt>{r.label}</dt>
              <dd>{r.help}</dd>
            </Fragment>
          ))}
        </dl>
      </section>
      <ShopinUsers users={users} emailReady={teamEmailReady()} />
    </ShopinShell>
  );
}
