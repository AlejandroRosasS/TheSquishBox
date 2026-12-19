import { notFound } from "next/navigation";
import "../../admin/admin.css";
import "../../app/shopin.css";
import { shopinMode } from "@/lib/shopin/mode";

const FONTS = "https://fonts.googleapis.com/css2?family=Fredoka:wght@500;600&family=Nunito:wght@400;500;600;700;800&display=swap";

/**
 * Página de pago del plan. Vive en /shopin/pagar (y no en /app) porque se sirve como
 * www.prep4sales.com/shopin/pagar: la web corporativa la reenvía a este despliegue con la misma ruta,
 * y esa es la URL afiliada a Culqi. Solo existe en el despliegue de Shopin.
 */
export default function PayLayout({ children }: { children: React.ReactNode }) {
  if (!shopinMode()) notFound();
  return (
    <>
      <link rel="stylesheet" href={FONTS} precedence="default" />
      <div className="adm shp">{children}</div>
    </>
  );
}
