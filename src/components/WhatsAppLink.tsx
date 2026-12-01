"use client";

import type { AnchorHTMLAttributes } from "react";
import { trackWhatsApp } from "@/lib/analytics";

type Props = Omit<AnchorHTMLAttributes<HTMLAnchorElement>, "href"> & {
  href: string;
  /** Dónde está el botón: «pie», «contacto», «confirmacion»… */
  location: string;
  /** Tipo de consulta: «general», «pago_yape», «pedido»… */
  inquiry: string;
  /** Producto relacionado, cuando el botón está en una ficha de producto. */
  product?: { item_id: string; item_name: string };
};

/** Link de WhatsApp que avisa a Google Analytics del clic (`whatsapp_click`). Se abre en otra pestaña. */
export function WhatsAppLink({ href, location, inquiry, product, onClick, children, ...rest }: Props) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      {...rest}
      onClick={(e) => {
        trackWhatsApp(location, inquiry, product);
        onClick?.(e);
      }}
    >
      {children}
    </a>
  );
}
