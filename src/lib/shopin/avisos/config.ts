/**
 * Avisos de Shopin: qué puede avisar el bot y las preferencias de cada usuario.
 * Las preferencias viven en platform_alert_prefs (migración 0031), una fila por usuario de Shopin.
 * Este archivo lo usan el navegador y el servidor: no importa nada del servidor.
 */

export const AVISO_CHANNELS = ["telegram", "email"] as const;
export type AvisoChannel = (typeof AVISO_CHANNELS)[number];

export const AVISO_KINDS = [
  "store_down", "alerts_failing", "cron_down", "instagram",
  "plan_notice", "usage_near",
  "brand_new", "first_order", "no_orders",
  "service_request",
  "complaint_late",
  "security",
  "digest",
] as const;
export type AvisoKind = (typeof AVISO_KINDS)[number];

/** Técnicos: lo que recibe por defecto un usuario de soporte. */
export const TECH_KINDS: AvisoKind[] = ["store_down", "alerts_failing", "cron_down", "instagram"];

export const AVISO_GROUPS: { title: string; kinds: { key: AvisoKind; label: string; desc: string; when: "al momento" | "en el resumen" | "al momento y en el resumen" }[] }[] = [
  {
    title: "Urgente",
    kinds: [
      { key: "store_down", label: "Tienda sin responder", desc: "La tienda de una marca no responde en 2 revisiones seguidas (unos 30 minutos). También avisa cuando vuelve.", when: "al momento" },
      { key: "alerts_failing", label: "Avisos de pedidos fallando", desc: "A una marca no le llegan los avisos de pedidos (Telegram, correo o WhatsApp), o se quedaron en cola.", when: "al momento" },
      { key: "cron_down", label: "Cron de alertas caído", desc: "El cron que manda los avisos de una marca está apagado, no corre o da error.", when: "al momento" },
      { key: "instagram", label: "Instagram", desc: "Instagram desconectado, permiso vencido o sincronización atrasada (más de 36 horas).", when: "al momento y en el resumen" },
    ],
  },
  {
    title: "Planes",
    kinds: [
      { key: "plan_notice", label: "Avisos de plan", desc: "Una marca pasó el tope, tiene un cambio de plan programado o ya aplicado, o no le llegó un correo de plan.", when: "al momento" },
      { key: "usage_near", label: "Espacio casi lleno", desc: "Una marca llega al 80 % de su espacio de fotos o de videos.", when: "al momento y en el resumen" },
    ],
  },
  {
    title: "Marcas",
    kinds: [
      { key: "brand_new", label: "Marca nueva", desc: "Alguien creó una marca en Shopin.", when: "al momento" },
      { key: "first_order", label: "Primer pedido", desc: "Una marca lanzada recibió su primer pedido web.", when: "al momento" },
      { key: "no_orders", label: "Sin pedidos en 14 días", desc: "Una marca lanzada lleva 14 días sin pedidos web: oportunidad de ayudarla.", when: "en el resumen" },
    ],
  },
  {
    title: "Servicios adicionales",
    kinds: [
      { key: "service_request", label: "Pedido de servicio", desc: "Una marca pidió un servicio adicional desde su admin (Ajustes › Suscripción).", when: "al momento" },
    ],
  },
  {
    title: "Libro de reclamaciones",
    kinds: [
      { key: "complaint_late", label: "Reclamo sin responder", desc: "Un reclamo lleva 7 días sin respuesta (el plazo legal es de 30 días).", when: "al momento y en el resumen" },
    ],
  },
  {
    title: "Seguridad",
    kinds: [
      { key: "security", label: "Accesos y cambios", desc: "Otro usuario entra a Shopin o cambia algo de una marca (plan, dominio, cron, pedidos de prueba...). Lo tuyo no te lo avisa.", when: "al momento" },
    ],
  },
  {
    title: "Resumen",
    kinds: [
      { key: "digest", label: "Resumen diario, 9:00 a. m.", desc: "Lo que sigue abierto, los pasos pendientes de la lista de lanzamiento de cada marca y los que te tocan a ti.", when: "en el resumen" },
    ],
  },
];

export const AVISO_LABEL = Object.fromEntries(AVISO_GROUPS.flatMap((g) => g.kinds.map((k) => [k.key, k.label]))) as Record<AvisoKind, string>;

export const CHANNEL_LABEL: Record<AvisoChannel, string> = { telegram: "Telegram", email: "Correo" };

export type Recipient = { to: string; label: string };
export type AvisoChannelConfig = { on: boolean; recipients: Recipient[]; kinds: Record<AvisoKind, boolean> };
export type AvisoPrefs = { channels: Record<AvisoChannel, AvisoChannelConfig>; kinds: Record<AvisoKind, boolean> };

const allKinds = (v: boolean) => Object.fromEntries(AVISO_KINDS.map((k) => [k, v])) as Record<AvisoKind, boolean>;

/** Lo que recibe alguien que todavía no tocó nada: el dueño, todo; soporte, solo lo técnico. Correo apagado. */
export function defaultPrefs(role: "owner" | "support", email: string): AvisoPrefs {
  const kinds = role === "owner" ? allKinds(true) : (Object.fromEntries(AVISO_KINDS.map((k) => [k, TECH_KINDS.includes(k)])) as Record<AvisoKind, boolean>);
  return {
    channels: {
      telegram: { on: false, recipients: [], kinds: allKinds(true) },
      email: { on: false, recipients: email ? [{ to: email.toLowerCase(), label: email.toLowerCase() }] : [], kinds: allKinds(true) },
    },
    kinds,
  };
}

/** Completa lo que falte (filas viejas o vacías). Sin fila, valen los valores por defecto del rol. */
export function normalizePrefs(raw: unknown, role: "owner" | "support", email: string): AvisoPrefs {
  const d = defaultPrefs(role, email);
  if (!raw || typeof raw !== "object" || !Object.keys(raw as object).length) return d;
  const r = raw as Partial<AvisoPrefs>;
  const channels = { ...d.channels };
  for (const k of AVISO_CHANNELS) {
    const c = r.channels?.[k];
    if (!c) continue;
    channels[k] = {
      on: Boolean(c.on),
      recipients: Array.isArray(c.recipients) ? c.recipients.filter((x) => x && typeof x.to === "string" && x.to).map((x) => ({ to: x.to, label: x.label || x.to })) : [],
      kinds: { ...allKinds(true), ...(c.kinds ?? {}) },
    };
  }
  return { channels, kinds: { ...d.kinds, ...(r.kinds ?? {}) } };
}

/** ¿A este usuario le llega este tipo por este canal? */
export const wants = (p: AvisoPrefs, ch: AvisoChannel, kind: AvisoKind) => p.kinds[kind] && p.channels[ch].on && p.channels[ch].kinds[kind] && p.channels[ch].recipients.length > 0;
