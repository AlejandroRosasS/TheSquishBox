import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTenantBundle } from "@/lib/tenant";
import { plainMetadata } from "@/lib/seo";
import { localesLd } from "@/lib/structuredData";
import { LOCALES_ROUTE, fullAddress, localesOf, publicLocales } from "@/lib/locales";
import { JsonLd } from "@/components/JsonLd";
import { LocalesView } from "@/components/locales/LocalesView";

/** Locales (tiendas físicas) de la marca. Apagado o sin locales listos: 404. */
export async function generateMetadata(): Promise<Metadata> {
  const bundle = await getTenantBundle();
  const list = publicLocales(bundle.tenant);
  if (!list.length) return {};
  const c = localesOf(bundle.tenant);
  const one = list.length === 1 ? list[0] : null;
  const title = one ? `${one.name} · ${c.title}` : c.title;
  const description = c.lead || (one ? `Visítanos en ${fullAddress(one)}.` : `${list.length} locales: ${list.map((l) => l.district || l.name).join(", ")}.`);
  return plainMetadata(bundle, { title, description }, LOCALES_ROUTE, list.find((l) => l.photos[0])?.photos[0]);
}

export default async function LocalesPage() {
  const bundle = await getTenantBundle();
  if (!publicLocales(bundle.tenant).length) notFound();
  return (
    <>
      <JsonLd data={localesLd(bundle)} />
      <LocalesView bundle={bundle} />
    </>
  );
}
