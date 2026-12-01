import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTenantBundle } from "@/lib/tenant";
import { plainMetadata } from "@/lib/seo";
import { customPageByPath, enabledCustomPages } from "@/lib/customPages";
import { renderStorePage } from "@/custom-pages/store";

/** Páginas a medida de la marca (p. ej. /arma-tu-arreglo). Si no está prendida, 404. */
type Props = { params: Promise<{ pagina: string }> };

export async function generateStaticParams() {
  const pages = enabledCustomPages((await getTenantBundle()).tenant).map((p) => ({ pagina: p.path }));
  // Sin páginas a medida, Next exige al menos un parámetro (este responde 404).
  return pages.length ? pages : [{ pagina: "_" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { pagina } = await params;
  const bundle = await getTenantBundle();
  const page = customPageByPath(bundle.tenant, pagina);
  return page ? plainMetadata(bundle, { title: page.label, description: "" }, `/${page.path}`) : {};
}

export default async function CustomPage({ params }: Props) {
  const { pagina } = await params;
  const bundle = await getTenantBundle();
  const page = customPageByPath(bundle.tenant, pagina);
  const view = page ? renderStorePage(bundle, page) : null;
  if (!view) notFound();
  return view;
}
