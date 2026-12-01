import Link from "next/link";

/**
 * 404 propio del panel. Sin esto, una dirección mal escrita bajo /admin caía en el 404 de la tienda,
 * que carga Google Analytics / Tag Manager y contaba la visita del equipo como tráfico de la tienda.
 */
export default function AdminNotFound() {
  return (
    <main className="a-login" id="contenido">
      <div className="a-login-form">
        <div className="a-card stack g3">
          <h1 className="a-h1">Esta página del panel no existe</h1>
          <p className="a-sub">Revisa la dirección o vuelve al inicio del panel.</p>
          <Link className="a-btn primary" href="/admin">Ir al panel</Link>
        </div>
      </div>
    </main>
  );
}
