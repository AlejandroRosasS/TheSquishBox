import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { getTenantBundle } from "@/lib/tenant";
import { MODALITY_LABEL, MY_APPOINTMENTS_ROUTE, bookPath, fmtMinutes } from "@/lib/agendas";
import { publicLocales } from "@/lib/locales";

/**
 * /reservar: el link corto de reservas para la bio de Instagram y el Perfil de Empresa en Google.
 * Con una sola agenda va directo a su calendario; con varias, el cliente elige.
 */
export async function generateMetadata(): Promise<Metadata> {
  const { tenant } = await getTenantBundle();
  return { title: "Reserva tu cita", description: `Elige el día y la hora de tu cita con ${tenant.name}.` };
}

export default async function BookIndexPage() {
  const bundle = await getTenantBundle();
  const agendas = bundle.agendas ?? [];
  if (agendas.length === 1) redirect(bookPath(agendas[0]));
  const locales = publicLocales(bundle.tenant);
  return (
    <div className="wrap stack g6" style={{ paddingBlock: "40px 96px", maxWidth: 760 }}>
      <header className="stack g3">
        <p className="eyebrow">Reserva tu cita</p>
        <h1 className="h1">¿Dónde quieres tu cita?</h1>
        {agendas.length > 0 && <p className="body muted">Elige una opción y luego el día y la hora que te acomoden.</p>}
      </header>
      {agendas.length ? (
        <div className="stack g3">
          {agendas.map((a) => {
            const local = a.localId ? locales.find((l) => l.id === a.localId) : undefined;
            return (
              <Link key={a.id} className="quote-card stack g2" href={bookPath(a)} style={{ textDecoration: "none", color: "inherit" }}>
                <b className="h4">{a.name}</b>
                <span className="small muted">{local ? local.name : MODALITY_LABEL[a.modality]} · {a.types.map((t) => `${t.name} (${fmtMinutes(t.minutes)})`).join(", ")}</span>
                <span className="textlink">Ver horarios →</span>
              </Link>
            );
          })}
        </div>
      ) : (
        <p className="body">Por ahora no hay citas disponibles en línea. <Link className="link" href="/contacto">Escríbenos</Link> y te ayudamos.</p>
      )}
      {agendas.length > 0 && <p className="small"><Link className="link" href={MY_APPOINTMENTS_ROUTE}>¿Ya reservaste? Busca tu cita con tu correo</Link></p>}
    </div>
  );
}
