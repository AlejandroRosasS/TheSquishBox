"use client";

import { useState } from "react";
import { AiTip } from "./AiTip";
import { useAiVisible } from "./useAiCall";

const GROUPS = [
  { id: "inactive", label: "No compran hace más de 60 días" },
  { id: "loyal", label: "Fieles (2 compras o más)" },
  { id: "new", label: "Nuevos (primera compra este mes)" },
] as const;

/** Clientes: «Mensaje para un grupo». A Claude solo le llega el resumen del grupo (cuántos y qué compraron). */
export function AiGroupMessage() {
  const [g, setG] = useState<(typeof GROUPS)[number]["id"]>("inactive");
  const vis = useAiVisible();
  if (!vis?.show) return null;
  return (
    <section className="a-card stack g3" aria-labelledby="grp-h">
      <div className="stack g1">
        <h2 className="a-h2" id="grp-h">Mensaje para un grupo</h2>
        <p className="a-cap">Elige un grupo de clientes con permiso y tu Asesor IA escribe 2 mensajes de WhatsApp para ellos, con {"{nombre}"} donde va el nombre de cada uno.</p>
      </div>
      <div className="a-field" style={{ maxWidth: 360 }}>
        <label htmlFor="grp-s">Grupo</label>
        <select id="grp-s" className="a-select" value={g} onChange={(e) => setG(e.target.value as typeof g)}>{GROUPS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select>
      </div>
      <AiTip key={g} kind="group" label="Escribir el mensaje" busyLabel="Escribiendo…" input={{ ref: g }} what="Tu Asesor IA escribe mensajes de WhatsApp para un grupo de tus clientes (los que no vuelven, los fieles o los nuevos), según lo que compraron." />
    </section>
  );
}
