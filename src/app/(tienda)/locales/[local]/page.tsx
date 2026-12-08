import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getTenantBundle } from "@/lib/tenant";
import { plainMetadata } from "@/lib/seo";
import { localesLd } from "@/lib/structuredData";
import { LOCALES_ROUTE, fullAddress, localPath, localesOf, publicLocales } from "@/lib/locales";
import { JsonLd } from "@/components/JsonLd";
import { LocalDetail } from "@/components/locales/LocalesView";

/** Ficha de un local. Con un solo local la ficha vive en /locales (esta dirección redirige ahí). */
type Props = { params: Promise<{ local: string }> };

export async function generateStaticParams() {
  const list = publicLocales((await getTenantBundle()).tenant);
  // Sin locales, Next exige al menos un parámetro (este responde 404).
  return list.length > 1 ? list.map((l) => ({ local: l.id })) : [{ local: "_" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { local } = await params;
  const bundle = await getTenantBundle();
  const list = publicLocales(bundle.tenant);
  const l = list.find((x) => x.id === local);
  if (!l || list.length < 2) return {};
  return plainMetadata(bundle, { title: `${l.name} · ${localesOf(bundle.tenant).title}`, description: `Visítanos en ${fullAddress(l)}.` }, localPath(l, list.length), l.photos[0]);
}

export default async function LocalPage({ params }: Props) {
  const { local } = await params;
  const bundle = await getTenantBundle();
  const list = publicLocales(bundle.tenant);
  const l = list.find((x) => x.id === local);
  if (!l) notFound();
  if (list.length === 1) permanentRedirect(LOCALES_ROUTE);
  const c = localesOf(bundle.tenant);
  return (
    <>
      <JsonLd data={localesLd(bundle, l)} />
      <LocalDetail bundle={bundle} local={l} eyebrow={c.eyebrow || c.title} back />
    </>
  );
}
