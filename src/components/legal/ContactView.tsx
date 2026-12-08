import type { TenantBundle } from "@/tenants";
import { whatsappLink } from "@/lib/format";
import { businessOf, isPlaceholder, isShown } from "@/lib/legal";
import { isContactForm } from "@/lib/customOrder";
import { Rich } from "@/components/Rich";
import { ContactForm } from "@/components/party/ContactForm";
import { IconClock, IconInstagram, IconMail, IconPin, IconWhatsApp } from "@/components/Icons";
import { WhatsAppLink } from "@/components/WhatsAppLink";
import Link from "next/link";
import { LOCALES_ROUTE, localesOf, publicLocales } from "@/lib/locales";

/**
 * Página Contacto: datos de la marca + formulario (motivo, mensaje y datos del cliente).
 * Razón social, RUC, Libro de reclamaciones y páginas legales van en el pie de página.
 * Sin datos del servidor: la usan la tienda y la vista previa del admin.
 */
export function ContactView({ bundle }: { bundle: TenantBundle }) {
  const { tenant, storefront: sf } = bundle;
  const b = businessOf(tenant, sf);
  const show = { phone: isShown(b, "phone"), email: isShown(b, "email"), address: isShown(b, "address"), hours: isShown(b, "hours"), instagram: isShown(b, "instagram") };
  const wa = show.phone ? whatsappLink(b.phone) : null;
  const ig = `https://www.instagram.com/${tenant.instagram}/`;
  const mail = !show.email || isPlaceholder(b.email) ? null : `mailto:${b.email}`;
  const locales = publicLocales(tenant);
  const anyData = Object.values(show).some(Boolean) || locales.length > 0;
  const withForm = tenant.customOrder.enabled && isContactForm(tenant);
  return (
    <div className="wrap" style={{ paddingBlock: "48px 96px" }}>
      <div className={`split ${withForm ? "wide-right" : ""}`}>
        <div className="stack g5">
          <p className="eyebrow">{sf.contact.eyebrow}</p>
          <h1 className="h1"><Rich text={sf.contact.title} /></h1>
          <p className="lead">{sf.contact.lead}</p>
          <div className="row g3 wrap-row">
            {wa && <WhatsAppLink className="btn" href={wa} location="contacto_boton" inquiry="general"><IconWhatsApp size="sm" /> Escríbenos por WhatsApp</WhatsAppLink>}
            {mail && <a className="btn ghost" href={mail}><IconMail size="sm" /> Enviar un correo</a>}
          </div>
          {anyData && (
            <div className="contact-card stack g4">
              <ul className="contact-list">
                {show.phone && <li><IconWhatsApp size="sm" /><div><span className="label">WhatsApp y teléfono</span>{wa ? <WhatsAppLink className="link" href={wa} location="contacto_datos" inquiry="general">{b.phone}</WhatsAppLink> : <span>{b.phone}</span>}</div></li>}
                {show.email && <li><IconMail size="sm" /><div><span className="label">Correo</span>{mail ? <a className="link" href={mail}>{b.email}</a> : <span>{b.email}</span>}</div></li>}
                {show.instagram && <li><IconInstagram size="sm" /><div><span className="label">Instagram</span><a className="link" href={ig} target="_blank" rel="noreferrer">@{tenant.instagram}</a></div></li>}
                {show.address && <li><IconPin size="sm" /><div><span className="label">Dirección</span><span>{b.address}</span></div></li>}
                {locales.length > 0 && <li><IconPin size="sm" /><div><span className="label">{localesOf(tenant).label}</span><Link className="link" href={LOCALES_ROUTE}>{locales.length === 1 ? `Visítanos en ${locales[0].name}` : `Ver nuestros ${locales.length} locales`}</Link></div></li>}
                {show.hours && <li><IconClock size="sm" /><div><span className="label">Horario de atención</span><span>{b.hours}</span></div></li>}
              </ul>
            </div>
          )}
        </div>
        {withForm && <ContactForm />}
      </div>
    </div>
  );
}
