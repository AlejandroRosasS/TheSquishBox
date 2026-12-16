import { serviceClient } from "@/lib/db/service";
import { FoldCard } from "./FoldCard";
import { PresenceForm } from "./PresenceForm";
import { coverageText, deliveryDistricts, hasVenue, MODE_LABEL, presenceOf } from "@/lib/presence";
import { publicLocales } from "@/lib/locales";
import type { Tenant } from "@/lib/types";

type Body = Partial<Pick<Tenant, "presence" | "locales" | "city" | "locale">>;
type Sf = { business?: { address?: string }; checkout?: { deliveryRates?: Record<string, number | null> } };

/**
 * Ficha › Presencia comercial: cómo opera la marca (online, física, showroom, a domicilio, online y física) y sus zonas.
 * Muestra por separado la dirección fiscal, la dirección pública de atención y las zonas de cobertura.
 */
export async function PresenceCard({ slug }: { slug: string }) {
  const db = serviceClient();
  const { data: t } = await db.from("tenants").select("id").eq("slug", slug).maybeSingle();
  if (!t) return null;
  const { data: docs } = await db.from("site_docs").select("kind, body").eq("tenant_id", t.id).eq("stage", "published").in("kind", ["tenant", "storefront"]);
  const tenant = (docs?.find((d) => d.kind === "tenant")?.body ?? null) as Body | null;
  const sf = (docs?.find((d) => d.kind === "storefront")?.body ?? {}) as Sf;
  if (!tenant) return <FoldCard id="presencia-comercial" title="Presencia comercial"><p className="a-cap">La marca no tiene sus datos en la base todavía.</p></FoldCard>;
  const p = presenceOf({ presence: tenant.presence, locales: tenant.locales, city: tenant.city ?? "", locale: tenant.locale ?? "es-PE" });
  const districts = deliveryDistricts(sf.checkout?.deliveryRates);
  const locales = publicLocales({ locales: tenant.locales });
  const fiscal = sf.business?.address?.trim();
  return (
    <FoldCard id="presencia-comercial" title="Presencia comercial" meta={<span className="a-cap">{MODE_LABEL[p.mode]}{p.set ? "" : " (deducido)"}</span>}>
      <p className="a-cap">Decide qué datos estructurados genera la tienda para Google, qué pasos pide la lista de lanzamiento y qué revisa el puntaje SEO. Ninguna marca necesita tener un local.</p>
      <dl className="shp-dl">
        <dt>Dirección fiscal</dt>
        <dd>{fiscal && !fiscal.startsWith("[") ? fiscal : "Sin poner"} <span className="a-cap">· la edita la marca en Ajustes › Datos de la empresa; va en los textos legales</span></dd>
        <dt>Dirección pública de atención</dt>
        <dd>
          {locales.length ? locales.map((l) => `${l.name}: ${l.address}${l.district ? `, ${l.district}` : ""}`).join(" · ") : "Ninguna (sin locales publicados)"}
          {hasVenue(p.mode) && !locales.length ? <span className="shp-err"> · Falta: la marca debe publicar su local en Admin › Tiendas físicas</span> : <span className="a-cap"> · Admin › Tiendas físicas</span>}
        </dd>
        <dt>Zonas de cobertura</dt>
        <dd>{coverageText(p, districts)} <span className="a-cap">· distritos en Admin › Ajustes › Tarifas de delivery</span></dd>
      </dl>
      <PresenceForm slug={slug} initial={{ mode: p.mode, country: p.country, city: p.city, coverage: p.coverage, areas: p.areas.join(", ") }} />
    </FoldCard>
  );
}
