import type { Metadata } from "next";
import Link from "next/link";
import { permanentRedirect } from "next/navigation";
import { getTenantBundle } from "@/lib/tenant";
import { lineMetadata, lineSeo, publicLines } from "@/lib/seo";
import { Rich } from "@/components/Rich";
import { CatalogView } from "@/components/catalog/CatalogView";
import { JsonLd } from "@/components/JsonLd";
import { lineLd } from "@/lib/structuredData";

type Props = { params: Promise<{ linea: string }> };

/** Una página indexable por línea con productos publicados: /tienda/<id de la línea>. */
export async function generateStaticParams() {
  const lines = publicLines((await getTenantBundle()).catalog).map((l) => ({ linea: l.id }));
  // Next exige al menos un parámetro (este responde 404).
  return lines.length ? lines : [{ linea: "_" }];
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { linea } = await params;
  const bundle = await getTenantBundle();
  const line = publicLines(bundle.catalog).find((l) => l.id === linea);
  return line ? lineMetadata(bundle, line) : {};
}

export default async function LinePage({ params }: Props) {
  const { linea } = await params;
  const bundle = await getTenantBundle();
  const line = publicLines(bundle.catalog).find((l) => l.id === linea);
  // Línea inexistente o sin productos publicados (link viejo, línea renombrada): a toda la tienda.
  if (!line) permanentRedirect("/tienda");
  const seo = lineSeo(bundle, line);
  return (
    <div className="wrap">
      <JsonLd data={lineLd(bundle, line)} />
      <nav className="crumbs" aria-label="Ruta">
        <Link href="/">Inicio</Link>
        <span aria-hidden="true">/</span>
        <Link href="/tienda">Tienda</Link>
        <span aria-hidden="true">/</span>
        <span>{line.name}</span>
      </nav>
      <div className="stack g3" style={{ paddingBottom: 32 }}>
        <h1 className="h1"><Rich text={line.name} /></h1>
        <p className="lead" style={{ maxWidth: 640 }}>{seo.intro}</p>
      </div>
      <CatalogView key={line.id} initialLine={line.id} />
    </div>
  );
}
