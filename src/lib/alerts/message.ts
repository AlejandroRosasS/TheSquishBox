import { formatPrice } from "@/lib/format";
import { detailLabel } from "@/lib/catalog";
import { fmtWhen, MODALITY_LABEL, type Modality } from "@/lib/agendas";
import { dayLabel, isAppointmentParty, isArrangementParty, isContactParty, isQuoteParty, itemDetails, orderCode, partyCode, pickupLocalOf, type OrderRow } from "@/lib/db/orders";

export type AlertMessage = {
  /** Primera línea, también asunto del correo. */
  title: string;
  /** Detalle en varias líneas (Telegram y correo). */
  lines: string[];
  /** Resumen en una sola línea (las variables de las plantillas de WhatsApp no aceptan saltos de línea). */
  oneLine: string;
  /** Fotos para adjuntar (links temporales). Solo Telegram y correo; WhatsApp no las manda. */
  photos?: string[];
  /** Link al pedido en el panel. */
  url: string;
};

const str = (v: unknown) => (typeof v === "string" ? v.trim() : v == null ? "" : String(v));
const PAY: Record<string, string> = { yape: "Yape", plin: "Plin", tarjeta: "tarjeta" };

/** Títulos de los avisos de cambios (el evento dice a qué estado pasó, aunque luego haya cambiado otra vez). */
const CHANGE_TITLE: Record<string, string> = {
  order_paid: "Pago confirmado",
  order_preparing: "En preparación",
  order_ready: "Listo",
  order_awaiting_courier: "Esperando delivery",
  order_in_transit: "En tránsito",
  order_delivered: "Entregado",
  order_cancelled: "Cancelado",
};

/** Aviso de un cambio en un pedido de la tienda: pago confirmado o nuevo estado. Más corto que el de pedido nuevo. */
function changeMessage(o: OrderRow, origin: string, event: string): AlertMessage {
  const c = (o.customer ?? {}) as Record<string, unknown>;
  const d = (o.delivery ?? {}) as Record<string, unknown>;
  const code = orderCode(o.number);
  const total = formatPrice(Number(o.total));
  const what = CHANGE_TITLE[event] ?? event;
  const who = [str(c.name), str(c.phone)].filter(Boolean).join(" · ");
  const where = d.mode === "pickup" ? `Recojo${pickupLocalOf(d)?.name ? ` en ${pickupLocalOf(d)?.name}` : ""}` : [str(d.district), str(d.address)].filter(Boolean).join(" · ");
  const method = PAY[o.payment_method ?? ""] ?? o.payment_method ?? "";
  const pay = event === "order_paid" ? `${total} con ${method}` : o.payment_status === "paid" ? `Pagado · ${total}` : `Pago por confirmar · ${total}`;
  return {
    title: event === "order_paid" ? `Pago confirmado · pedido #${code}` : `Pedido #${code} · ${what}`,
    lines: [who, where, pay].filter(Boolean),
    oneLine: [`#${code}`, what, str(c.name), total].filter(Boolean).join(" · "),
    url: `${origin}/admin/pedidos/${code}`,
  };
}

/**
 * Arma el aviso de un pedido con lo que se guardó en la base. Sin textos de marca: el nombre viene de la base.
 * `event`: order_new / party_new (pedido o mensaje nuevo) o un cambio (order_paid, order_preparing, …).
 */
export function orderMessage(o: OrderRow, origin: string, event = "order_new"): AlertMessage {
  if (event in CHANGE_TITLE && o.kind === "store") return changeMessage(o, origin, event);
  const c = (o.customer ?? {}) as Record<string, unknown>;
  const d = (o.delivery ?? {}) as Record<string, unknown>;
  const who = [str(c.name), str(c.phone)].filter(Boolean).join(" · ");
  const date = [dayLabel(d.date), str(d.time)].filter(Boolean).join(", ");

  if (o.kind === "party") {
    const p = (o.party ?? {}) as Record<string, unknown>;
    const code = partyCode(o.number, p);
    if (isContactParty(p)) {
      const reason = str(p.reason);
      return {
        title: `Nuevo mensaje de contacto ${code}`,
        lines: [who, reason ? `Motivo: ${reason}` : "", str(c.email), str(p.idea)].filter(Boolean),
        oneLine: [code, str(c.name), reason, str(p.idea).replace(/\s+/g, " ").slice(0, 120)].filter(Boolean).join(" · "),
        url: `${origin}/admin/pedidos/${code}`,
      };
    }
    if (isAppointmentParty(p)) {
      const ag = (p.agenda ?? {}) as Record<string, unknown>;
      const ty = (p.type ?? {}) as Record<string, unknown>;
      const prod = (p.product ?? {}) as Record<string, unknown>;
      const when = str(p.startsAt) ? fmtWhen(str(p.startsAt)) : "";
      const pending = str(p.status) === "pending";
      return {
        title: `Nueva cita ${code} · ${when}${pending ? " (por confirmar)" : ""}`,
        lines: [
          who,
          str(c.email),
          [str(ty.name), str(ag.name), MODALITY_LABEL[str(ag.modality) as Modality] ?? ""].filter(Boolean).join(" · "),
          str(prod.name) ? `Producto: ${str(prod.name)}` : "",
          pending ? "Confírmala en Admin › Citas (o en Telegram con /citas)." : "",
          str(p.idea),
        ].filter(Boolean),
        oneLine: [code, str(c.name), when, str(ty.name)].filter(Boolean).join(" · "),
        url: `${origin}/admin/pedidos/${code}`,
      };
    }
    if (isQuoteParty(p)) {
      const prod = (p.product ?? {}) as Record<string, unknown>;
      const answers = (Array.isArray(p.answers) ? p.answers : []) as Record<string, unknown>[];
      return {
        title: `Nueva cotización ${code} · ${str(prod.name)}`,
        lines: [
          who,
          str(c.email),
          ...answers.map((a) => `${str(a.q)}: ${str(a.a)}`).filter((t) => !t.endsWith(": ")),
          str(p.budget) ? `Presupuesto: ${str(p.budget)}` : "",
          date ? `Para el ${date} (por confirmar)` : "",
          str(p.idea),
        ].filter(Boolean),
        oneLine: [code, str(c.name), str(prod.name), str(p.budget)].filter(Boolean).join(" · "),
        url: `${origin}/admin/pedidos/${code}`,
      };
    }
    if (isArrangementParty(p)) {
      const band = (p.band ?? {}) as Record<string, unknown>;
      const lines = (Array.isArray(p.lines) ? p.lines : []) as Record<string, unknown>[];
      const items = lines.map((l) => `• ${str(l.qty)} × ${str(l.name)}${str(l.colorName) ? ` (${str(l.colorName)})` : ""}`);
      const nPhotos = Array.isArray(p.photos) ? p.photos.length : 0;
      const est = Number(p.estimate);
      const where = [str(d.district), date ? `para el ${date} (por confirmar)` : ""].filter(Boolean).join(" · ");
      return {
        title: `Nuevo arreglo a medida ${code}${est > 0 ? ` · aprox. ${formatPrice(est)}` : ""}`,
        lines: [
          who,
          str(c.email),
          `Banda: ${[str(band.name), str(band.range)].filter(Boolean).join(" · ")}`,
          str(p.palette) ? `Paleta: ${str(p.palette)}` : "",
          ...items,
          where,
          str(p.idea),
          nPhotos ? `${nPhotos === 1 ? "1 foto" : `${nPhotos} fotos`} de referencia (abajo)` : "",
        ].filter(Boolean),
        oneLine: [code, str(c.name), str(band.name), est > 0 ? `aprox. ${formatPrice(est)}` : "", `${lines.length} ${lines.length === 1 ? "insumo" : "insumos"}`].filter(Boolean).join(" · "),
        url: `${origin}/admin/pedidos/${code}`,
      };
    }
    const what = [str(p.qty), str(p.box), str(p.size)].filter(Boolean).join(" · ");
    const where = [str(d.district), date].filter(Boolean).join(" · ");
    const lines = [who, where, what, str(p.extras), str(p.idea)].filter(Boolean);
    return {
      title: `Nuevo pedido especial ${code}`,
      lines,
      oneLine: [code, str(c.name), where, what].filter(Boolean).join(" · "),
      url: `${origin}/admin/pedidos/${code}`,
    };
  }

  const code = orderCode(o.number);
  const pickup = d.mode === "pickup";
  const local = pickup ? pickupLocalOf(d) : null;
  const where = pickup ? `Recojo${local ? ` en ${local.name}` : ""}${date ? ` · ${date}` : ""}` : [`Delivery a ${str(d.district)}`, date].filter(Boolean).join(" · ");
  // Respuestas a las preguntas al comprar («Para: Niña») en la misma línea del producto.
  const items = (o.items ?? []).map((it) => `• ${it.qty ?? 1} × ${str(it.name)}${it.variant ? ` (${str(it.variant)})` : ""}${itemDetails(it).map((x) => ` · ${detailLabel(x.q)} ${x.a}`).join("")}`);
  const pay = o.payment_status === "paid" ? `Pagado con ${PAY[o.payment_method ?? ""] ?? o.payment_method}` : `Pago por confirmar · ${PAY[o.payment_method ?? ""] ?? o.payment_method ?? ""}`;
  // Delivery con previa coordinación: el total va sin delivery y el costo se acuerda por WhatsApp.
  const coordinate = !pickup && o.delivery_fee == null;
  const total = formatPrice(Number(o.total)) + (coordinate ? " + delivery" : "");
  const lines = [who, where, coordinate ? `Delivery A COORDINAR${str(d.courier) ? ` (${str(d.courier)})` : ""}: acuerda el costo por WhatsApp` : "", ...items, o.gift_message ? `Mensaje de regalo: ${o.gift_message}` : "", pay].filter(Boolean);
  const units = (o.items ?? []).reduce((n, it) => n + Number(it.qty ?? 1), 0);
  // WhatsApp (una sola línea): las respuestas en corto, p. ej. «Niño, Niña».
  const answers = [...new Set((o.items ?? []).flatMap((it) => itemDetails(it).map((x) => x.a)))].join(", ").slice(0, 80);
  return {
    title: `Nuevo pedido #${code} · ${total}`,
    lines,
    oneLine: [`#${code}`, total, str(c.name), where, coordinate ? `delivery a coordinar${str(d.courier) ? ` (${str(d.courier)})` : ""}` : "", `${units} ${units === 1 ? "producto" : "productos"}`, answers].filter(Boolean).join(" · "),
    url: `${origin}/admin/pedidos/${code}`,
  };
}

/** Mensaje de prueba desde Admin › Notificaciones. */
export function testMessage(brand: string, origin: string): AlertMessage {
  return {
    title: `Prueba de alertas · ${brand}`,
    lines: ["Si ves este mensaje, aquí llegarán los pedidos nuevos de la tienda."],
    oneLine: "Mensaje de prueba: aquí llegarán los pedidos nuevos",
    url: `${origin}/admin/pedidos`,
  };
}

export type ReviewAlertRow = { rating: number; body: string | null; author_name: string; products: { name: string } | null };

/** Aviso de reseña nueva (una por link: puede traer varios productos). */
export function reviewMessage(reviews: ReviewAlertRow[], origin: string): AlertMessage {
  const stars = (n: number) => "★".repeat(n) + "☆".repeat(5 - n);
  const who = reviews[0]?.author_name ?? "";
  const lines = reviews.flatMap((r) => [`${stars(r.rating)} ${r.products?.name ?? ""}`.trim(), r.body ? `“${str(r.body).replace(/\s+/g, " ").slice(0, 300)}”` : ""]).filter(Boolean);
  const first = reviews[0];
  return {
    title: `Nueva reseña de ${who}${reviews.length > 1 ? ` (${reviews.length} productos)` : ""}`,
    lines: [...lines, "Revísala y publícala en el panel."],
    oneLine: [who, ...reviews.map((r) => `${r.rating}/5 ${r.products?.name ?? ""}`.trim()), first?.body ? str(first.body).replace(/\s+/g, " ").slice(0, 120) : ""].filter(Boolean).join(" · "),
    url: `${origin}/admin/resenas`,
  };
}
