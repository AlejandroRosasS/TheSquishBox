import type { Brand } from "./data";
import type { GaInsights } from "./ga";

/**
 * Oportunidades por marca: reglas simples sobre sus datos que sugieren qué servicio ofrecerle («venta»)
 * o qué falta configurar para medir bien («ajuste»). No inventan montos: solo dicen qué mirar y por qué.
 */

/** key: identifica la regla (los servicios de Shopin › Servicios se enlazan por esta clave). */
export type Opportunity = { key: string; kind: "venta" | "ajuste"; title: string; why: string; weight: number };

const pct = (n: number) => `${Math.round(n * 100)} %`;

export function opportunities(b: Brand, ins: GaInsights | null): Opportunity[] {
  const out: Opportunity[] = [];

  // Medición: sin datos no hay argumento de venta.
  if (!b.ga) out.push({ key: "ga", kind: "ajuste", title: "Conectar Google Analytics", why: "Sin el ID de propiedad no se ven visitas, embudo ni fuentes de esta marca.", weight: 90 });
  else if (ins && !ins.ok) out.push({ key: "ga_error", kind: "ajuste", title: "Revisar Google Analytics", why: ins.error, weight: 90 });
  if (b.failedAlerts > 0) out.push({ key: "alerts", kind: "ajuste", title: "Revisar avisos de pedidos", why: `${b.failedAlerts} avisos fallaron en 7 días: puede estar perdiendo pedidos.`, weight: 95 });
  if (!b.ig || b.ig.status !== "ok") out.push({ key: "ig", kind: "ajuste", title: "Conectar Instagram", why: "Sin Instagram conectado el catálogo no se actualiza solo.", weight: 40 });

  // Cobro con tarjeta.
  if (b.culqi === "off" && b.d30.orders >= 3)
    out.push({ key: "culqi", kind: "venta", title: "Activar pago con tarjeta (Culqi)", why: `Tiene ${b.d30.orders} pedidos en 30 días y solo cobra con Yape: con tarjeta se cierran ventas que hoy se caen.`, weight: 60 });

  // Crecimiento de ventas → campañas pagadas.
  if (b.d30.orders >= 5 && b.p30.orders > 0 && b.d30.orders >= b.p30.orders * 1.2)
    out.push({
      key: "ads",
      kind: "venta",
      title: "Campañas pagadas (Meta o Google Ads)",
      why: `Los pedidos crecieron de ${b.p30.orders} a ${b.d30.orders} frente a los 30 días anteriores: la tienda convierte y vale la pena traer más gente.`,
      weight: 55,
    });

  if (!ins?.ok) return out.sort((x, y) => y.weight - x.weight);

  const e = ins.events;
  const visitors = ins.visitors;

  // Mucha visita, poca compra → fotos y fichas.
  const conv = ins.sessions > 0 ? b.d30.orders / ins.sessions : 0;
  if (ins.sessions >= 100 && conv < 0.01)
    out.push({
      key: "photos",
      kind: "venta",
      title: "Mejorar fotos y fichas de producto",
      why: `${ins.sessions} visitas en 30 días pero solo ${pct(conv)} termina en pedido.`,
      weight: 70,
    });
  else if (visitors >= 50 && e.view_item.users / visitors < 0.3)
    out.push({
      key: "home",
      kind: "venta",
      title: "Ordenar la portada y el catálogo",
      why: `Solo ${pct(e.view_item.users / visitors)} de los visitantes abre un producto: la portada no los lleva al catálogo.`,
      weight: 50,
    });

  // Carritos abandonados → recuperación por WhatsApp.
  const carts = e.add_to_cart.users;
  const placed = e.add_payment_info.users;
  if (carts >= 5 && placed / carts < 0.4)
    out.push({
      key: "carts",
      kind: "venta",
      title: "Recuperar carritos abandonados por WhatsApp",
      why: `${carts} personas agregaron al carrito y solo ${placed} registraron el pedido (${pct(placed / Math.max(1, carts))}).`,
      weight: 75,
    });

  // Casi nada desde Google → SEO y Google Business.
  const search = ins.channels.filter((c) => c.channel === "Organic Search" || c.channel === "Organic Shopping").reduce((t, c) => t + c.sessions, 0);
  if (ins.sessions >= 50 && search / ins.sessions < 0.1)
    out.push({
      key: "seo",
      kind: "venta",
      title: "SEO y perfil de Google Business",
      why: `Solo ${pct(search / ins.sessions)} de las visitas llega desde Google: depende casi todo de Instagram.`,
      weight: 65,
    });

  // Mucho WhatsApp frente a pedidos web → la venta se va al chat.
  if (e.whatsapp_click.count >= 10 && e.whatsapp_click.count > placed * 2)
    out.push({
      key: "whatsapp",
      kind: "venta",
      title: "Respuestas rápidas y catálogo en WhatsApp Business",
      why: `${e.whatsapp_click.count} clics a WhatsApp contra ${placed} pedidos web: buena parte de la venta pasa por el chat.`,
      weight: 45,
    });

  if (e.purchase.count === 0 && b.d30.orders > 0)
    out.push({
      key: "purchase",
      kind: "ajuste",
      title: "Medir pagos confirmados en GA",
      why: "Hay pedidos pero GA no recibe «purchase»: falta el secreto de Measurement Protocol en Admin › SEO de la marca.",
      weight: 35,
    });

  return out.sort((x, y) => y.weight - x.weight);
}
