import type { Metadata } from "next";
import { notFound, permanentRedirect } from "next/navigation";
import { getTenantBundle } from "@/lib/tenant";
import { productMetadata, productPath } from "@/lib/seo";
import { visibleProducts } from "@/lib/catalog";
import { ProductPageView } from "@/components/product/ProductPageView";
import { JsonLd } from "@/components/JsonLd";
import { productLd } from "@/lib/structuredData";

type Props = { params: Promise<{ slug: string }> };

export async function generateStaticParams() {
  // También las direcciones anteriores: se generan como redirección permanente a la actual.
  const slugs = visibleProducts((await getTenantBundle()).catalog).flatMap((p) => [p.id, ...(p.oldSlugs ?? [])].map((slug) => ({ slug })));
  // Una marca nueva puede no tener productos aún: Next exige al menos un parámetro (este responde 404).
  return slugs.length ? slugs : [{ slug: "_" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params;
  const bundle = await getTenantBundle();
  const p = bundle.catalog.products.find((x) => x.id === slug);
  return p ? productMetadata(bundle, p) : {};
}

export default async function ProductPage({ params }: Props) {
  const { slug } = await params;
  const bundle = await getTenantBundle();
  const visible = visibleProducts(bundle.catalog);
  const product = visible.find((p) => p.id === slug);
  if (!product) {
    // Dirección anterior del producto (se cambió en el admin): redirige a la actual.
    const moved = visible.find((p) => p.oldSlugs?.includes(slug));
    if (moved) permanentRedirect(productPath(moved));
    notFound();
  }
  return (
    <>
      <JsonLd data={productLd(bundle, product)} />
      <ProductPageView bundle={bundle} product={product} />
    </>
  );
}
