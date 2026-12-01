import type { Metadata } from "next";
import { notFound } from "next/navigation";
import "../admin/admin.css";
import "./shopin.css";
import { SHOPIN_NAME, shopinMode } from "@/lib/shopin/mode";

const FONTS = "https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600&family=Nunito:wght@400;500;600;700;800&display=swap";

export const metadata: Metadata = {
  title: { default: SHOPIN_NAME, template: `%s · ${SHOPIN_NAME}` },
  robots: { index: false, follow: false },
};

/** Shopin solo existe en su propio despliegue (SHOPIN=1). En las tiendas, /shopin es un 404. */
export default function ShopinLayout({ children }: { children: React.ReactNode }) {
  if (!shopinMode()) notFound();
  return (
    <>
      <link rel="stylesheet" href={FONTS} precedence="default" />
      <div className="adm shp">{children}</div>
    </>
  );
}
