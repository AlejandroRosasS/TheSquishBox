"use client";

import { useState } from "react";
import type { Storefront, Tenant } from "@/lib/types";
import type { Tokens } from "@/lib/publishedTheme";
import { lookFrom, renderMailHtml, type MailBody } from "@/lib/mail/layout";
import { useAdminMedia } from "./AdminMedia";

/** Ejemplos para la vista previa de Textos › Correos (mismo diseño que los correos reales). */
const SAMPLES: { id: string; label: string; body: (brand: string) => MailBody }[] = [
  {
    id: "cita",
    label: "Cita",
    body: (brand) => ({
      subject: "Tu cita está confirmada: martes 8 de diciembre, 11:30 a. m.",
      lines: [`Hola Ana, tu cita R-0004 con ${brand} está confirmada.`, "Cuándo: martes 8 de diciembre, 11:30 a. m. (hora de Lima)", "Cita · 30 min"],
      button: "Ver o cancelar mi cita",
      url: "#",
      foot: `Te escribimos porque reservaste una cita con ${brand}.`,
    }),
  },
  {
    id: "resena",
    label: "Reseña",
    body: (brand) => ({
      subject: `¿Qué te pareció tu compra en ${brand}?`,
      lines: ["Hola Ana, cuéntanos qué te pareció tu pedido. Te toma un minuto.", "• Producto de ejemplo"],
      button: "Dejar mi reseña",
      url: "#",
      foot: `Te escribimos porque compraste en ${brand}. Es el único correo que te mandaremos sobre este pedido.`,
    }),
  },
  {
    id: "plan",
    label: "Recibo del plan",
    body: () => ({
      subject: "Recibo: plan Pro · S/ 19.90",
      lines: ["Cobramos S/ 19.90 (IGV incluido) por el plan Pro.", "Cubre del 07/12/2026 al 07/01/2027."],
      button: "Ver mi suscripción",
      url: "#",
      foot: "Recibes este correo porque eres dueño de la tienda. Los planes y precios están en Ajustes › Suscripción.",
    }),
  },
];

export function EmailPreview({ tenant, sf, tokens, mode }: { tenant: Tenant; sf: Storefront; tokens?: Tokens; mode: "m" | "d" }) {
  const { resolve } = useAdminMedia();
  const [id, setId] = useState(SAMPLES[0].id);
  const sample = SAMPLES.find((s) => s.id === id) ?? SAMPLES[0];
  const origin = typeof window === "undefined" ? undefined : window.location.origin;
  const look = lookFrom(tenant, sf, tokens, origin, resolve);
  // En la vista previa los links no navegan.
  const html = renderMailHtml(look, sample.body(tenant.name), { shopin: true }).replace("<head>", '<head><base target="_blank">');
  return (
    <div className="stack g3">
      <div className="a-seg" role="group" aria-label="Correo de ejemplo" style={{ alignSelf: "flex-start" }}>
        {SAMPLES.map((s) => (
          <button key={s.id} type="button" className={s.id === id ? "on" : ""} aria-pressed={s.id === id} onClick={() => setId(s.id)}>{s.label}</button>
        ))}
      </div>
      <iframe title={`Vista previa del correo: ${sample.label}`} srcDoc={html} sandbox="" style={{ width: mode === "m" ? 390 : "100%", maxWidth: "100%", height: 600, border: "1px solid var(--a-border, #e5e5e5)", borderRadius: 12, background: "#F4F4F5", alignSelf: "center" }} />
    </div>
  );
}
