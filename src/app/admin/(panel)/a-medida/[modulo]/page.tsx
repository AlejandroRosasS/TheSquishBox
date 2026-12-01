import type { Metadata } from "next";
import { CUSTOM_PAGE_MODULES, moduleByKey } from "@/lib/customPages";
import { CustomPageAdminView } from "@/components/admin/screens/CustomPageAdminView";

type Props = { params: Promise<{ modulo: string }> };

export function generateStaticParams() {
  return CUSTOM_PAGE_MODULES.map((m) => ({ modulo: m.key }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { modulo } = await params;
  return { title: moduleByKey(modulo)?.title ?? "A medida" };
}

export default async function Page({ params }: Props) {
  const { modulo } = await params;
  return <CustomPageAdminView moduleKey={modulo} />;
}
