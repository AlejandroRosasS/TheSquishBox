/* eslint-disable @next/next/no-img-element -- PNG chico y fijo de public/, no necesita next/image */
import { SHOPIN_LOGOS, SHOPIN_LOGO_RATIO } from "@/lib/shopin/brand";
import { SHOPIN_NAME } from "@/lib/shopin/mode";

/** Logo oficial de Shopin. `on`: color del fondo donde va (claro = letras negras, oscuro = letras blancas). */
export function ShopinLogo({ height = 28, on = "light", decorative = false }: { height?: number; on?: "light" | "dark"; decorative?: boolean }) {
  return (
    <img
      className="shp-logo-img"
      src={on === "dark" ? SHOPIN_LOGOS.logoOnDark : SHOPIN_LOGOS.logoOnLight}
      alt={decorative ? "" : SHOPIN_NAME}
      width={Math.round(height * SHOPIN_LOGO_RATIO)}
      height={height}
    />
  );
}
