import Link from "next/link";
import type { TenantBundle } from "@/tenants";
import { Photo } from "@/components/Photo";
import { Rich } from "@/components/Rich";
import { IconClock, IconPin, IconWhatsApp } from "@/components/Icons";
import { embedUrl, fullAddress, groupedHours, localPath, localesOf, publicLocales, type Local } from "@/lib/locales";
import { MY_APPOINTMENTS_ROUTE, agendaForLocal } from "@/lib/agendas";
import { ClosuresNote, LocalActions, OpenNow } from "./LocalLive";

/** Llave de la plataforma para el mapa incrustado (Maps Embed API, sin costo). Sin llave: sin mapa, con botones. */
const mapsKey = () => process.env.NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY || undefined;

/** /locales: con un local, su ficha; con varios, tarjetas que abren /locales/<local>. */
export function LocalesView({ bundle }: { bundle: TenantBundle }) {
  const c = localesOf(bundle.tenant);
  const list = publicLocales(bundle.tenant);
  if (list.length === 1) return <LocalDetail bundle={bundle} local={list[0]} eyebrow={c.eyebrow || c.title} />;
  return (
    <div className="wrap" style={{ paddingBlock: "48px 96px" }}>
      <div className="stack g4" style={{ maxWidth: 720, marginBottom: 40 }}>
        {c.eyebrow && <p className="eyebrow">{c.eyebrow}</p>}
        <h1 className="h1"><Rich text={c.title} /></h1>
        {c.lead && <p className="lead"><Rich text={c.lead} /></p>}
      </div>
      <ul className="loc-grid">
        {list.map((l, i) => (
          <li key={l.id}>
            <Link className="loc-card" href={localPath(l, list.length)}>
              <div className="ph loc-ph">
                {l.photos[0] ? <Photo src={l.photos[0]} alt={`Local ${l.name}`} slot="16:10" loading={i < 2 ? "eager" : "lazy"} /> : <span className="loc-noph" aria-hidden="true"><IconPin /></span>}
              </div>
              <div className="stack g2">
                <h2 className="loc-name">{l.name}</h2>
                <p className="small muted">{fullAddress(l)}</p>
                <OpenNow local={l} />
              </div>
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Ficha de un local: fotos, dirección, botones, horario y mapa. */
export function LocalDetail({ bundle, local: l, eyebrow, back }: { bundle: TenantBundle; local: Local; eyebrow: string; back?: boolean }) {
  const { tenant } = bundle;
  const hours = groupedHours(l.hours);
  const map = embedUrl(l, mapsKey());
  const [main, ...rest] = l.photos;
  const tags = [l.pickup && "Recojo de pedidos web", l.parking && "Estacionamiento", l.accessible && "Accesible en silla de ruedas"].filter(Boolean) as string[];
  const agenda = agendaForLocal(bundle.agendas, l.id);
  const phone = l.phone || l.whatsapp;
  return (
    <div className="wrap" style={{ paddingBlock: "40px 96px" }}>
      {back && <p className="small" style={{ marginBottom: 20 }}><Link className="link" href="/locales">← Todos los locales</Link></p>}
      <div className={`loc-detail ${main ? "" : "no-photo"}`}>
        {main && (
          <div className="stack g3">
            <div className="ph loc-ph big"><Photo src={main} alt={`Local ${l.name}`} slot="16:10" loading="eager" fetchPriority="high" /></div>
            {rest.length > 0 && (
              <div className="loc-thumbs">
                {rest.slice(0, 4).map((src, i) => (
                  <div key={src} className="ph loc-ph"><Photo src={src} alt={`Local ${l.name}, foto ${i + 2}`} slot="16:10" /></div>
                ))}
              </div>
            )}
          </div>
        )}
        <div className="stack g5">
          <div className="stack g3">
            {eyebrow && <p className="eyebrow">{eyebrow}</p>}
            <h1 className="h1">{l.name}</h1>
            <OpenNow local={l} />
          </div>
          <ul className="contact-list">
            <li>
              <IconPin size="sm" />
              <div>
                <span className="label">Dirección</span>
                <span>{fullAddress(l)}</span>
                {l.reference && <span className="small muted">{l.reference}</span>}
              </div>
            </li>
            {phone && (
              <li>
                <IconWhatsApp size="sm" />
                <div>
                  <span className="label">Teléfono y WhatsApp</span>
                  <span>{phone}</span>
                </div>
              </li>
            )}
          </ul>
          <LocalActions local={l} brandWhatsapp={tenant.whatsapp} brandName={tenant.name} agenda={agenda} />
          {l.note && <div className="note"><span><Rich text={l.note} /></span></div>}
          <div className="contact-card stack g3">
            <h2 className="loc-h"><IconClock size="sm" /> {l.mode === "appointment" ? "Horario de citas" : "Horario de atención"}</h2>
            <dl className="loc-hours">
              {hours.map((h) => (
                <div key={h.days}><dt>{h.days}</dt><dd>{h.hours}</dd></div>
              ))}
            </dl>
            {l.mode === "appointment" && <p className="small muted">{agenda ? "Atendemos solo con cita: elige tu día y hora en «Reservar cita»." : "Atendemos solo con cita: resérvala por WhatsApp y te confirmamos la hora."}</p>}
            {l.mode === "both" && <p className="small muted">{agenda ? "Puedes venir en este horario o reservar una cita." : "Puedes venir en este horario o reservar una cita por WhatsApp."}</p>}
            {agenda && l.mode !== "hours" && <p className="small"><Link className="link" href={MY_APPOINTMENTS_ROUTE}>¿Ya reservaste? Busca tu cita con tu correo</Link></p>}
          </div>
          <ClosuresNote local={l} />
          {tags.length > 0 && (
            <ul className="loc-tags" aria-label="Servicios del local">
              {tags.map((t) => <li key={t} className="badge soft">{t}</li>)}
            </ul>
          )}
        </div>
      </div>
      {map && (
        <div className="loc-map">
          <iframe src={map} title={`Mapa de ${l.name}: ${fullAddress(l)}`} loading="lazy" referrerPolicy="no-referrer-when-downgrade" allowFullScreen />
        </div>
      )}
    </div>
  );
}
