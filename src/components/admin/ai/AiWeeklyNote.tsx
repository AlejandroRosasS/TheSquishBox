"use client";

import Link from "next/link";

/**
 * Notificaciones › Asesor IA: qué gana la marca con «Tu semana con IA» y que se paga con sus créditos IA
 * (dicho en positivo, como pidió Shopin). Va arriba del interruptor.
 */
export function AiWeeklyNote({ active, on }: { active: boolean; on: boolean }) {
  return (
    <div className="ai-teaser stack g2" style={{ borderRadius: 10, padding: "10px 12px" }}>
      <b>✦ Empieza la semana sabiendo qué hacer</b>
      <ul className="ai-steps a-cap" style={{ margin: 0 }}>
        <li>Cómo te fue: ventas contra la semana anterior, tu mejor producto y lo que bajó.</li>
        <li>Google y reseñas en una línea cada uno, sin entrar al panel.</li>
        <li>Las 3 cosas que más te conviene hacer esta semana, con su porqué.</li>
      </ul>
      <p className="a-cap" style={{ margin: 0 }}>
        Lo prepara tu Asesor IA con tus créditos IA: unos 3 por semana, la mitad que una consulta normal porque se arma en lote mientras duermes. Llega por Telegram los lunes a las 8:00.
        {!active && <> Necesitas un pack del Asesor IA: <Link href="/admin/seo/asesor?modo=annual#ai-packs">ver packs</Link>.</>}
        {active && on && " Ya está prendido: el próximo lunes te llega."}
      </p>
    </div>
  );
}
