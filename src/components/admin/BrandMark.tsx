import type { CSSProperties } from "react";
import type { Tenant } from "@/lib/types";
import { asset } from "@/lib/assets";
import { Logo } from "@/components/Logo";

type Props = { tenant: Tenant; resolve?: (src: string) => string | undefined };

/**
 * Marca en el menú del panel: SIEMPRE un cuadrado de 48 px, sea cual sea el logo de la marca.
 * Un logo de imagen está pensado para la cabecera de la tienda (suele ser alargado o claro), así que aquí no se usa tal cual:
 * 1. Con ícono cuadrado (favicon): el ícono.
 * 2. Logo de imagen sin ícono: el logo encajado dentro del cuadrado, sobre el fondo de la franja de la cabecera
 *    (el mismo que en la tienda, así un logo blanco nunca queda sobre blanco).
 * 3. Logo de letras: el círculo de siempre (ya mide 48 px).
 */
export function BrandMark({ tenant, resolve }: Props) {
  const src = (p: string) => resolve?.(p) ?? asset(tenant.slug, p);
  if (tenant.favicon) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img className="a-brand-mark" src={src(tenant.favicon)} alt="" width={48} height={48} />;
  }
  if (tenant.logo.type === "image" && tenant.logo.image) {
    const pal = tenant.palettes?.[tenant.defaultPalette];
    const style = { background: tenant.headerBg || pal?.bg || "#fff" } as CSSProperties;
    return (
      <span className="a-brand-mark fit" style={style}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={src(tenant.logo.image)} alt="" />
      </span>
    );
  }
  return <Logo tenant={tenant} size="sm" resolve={resolve} />;
}
