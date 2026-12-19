"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { useStore } from "@/components/StoreContext";
import { useCart } from "@/components/cart/CartProvider";
import { LineDetails, OfferSplitNote } from "@/components/cart/CartLineControls";
import { Rich } from "@/components/Rich";
import { asset } from "@/lib/assets";
import { hasOptions, missingAnswer, variantImage } from "@/lib/catalog";
import { formatPrice, plural } from "@/lib/format";
import { saveOrder } from "@/lib/orders";
import { kickAlerts, orderCode, placeOrder } from "@/lib/db/orders";
import { gaItem, gaValue, track } from "@/lib/analytics";
import { useBlocked } from "@/lib/useClosedToday";
import { DEFAULT_SCHEDULE, scheduleOf, slotLabel, timeLabel, WEEKDAYS, weekdayOf, type ShipMode } from "@/lib/schedule";
import { countFrom, dayOption, dayOptions, firstOpenDay, type DayOption } from "@/lib/blockedDays";
import { addDaysIso, longDay, policiesOf } from "@/lib/policies";
import { closedOn, directionsUrl, fullAddress, groupedHours, pickupLocales, pickupSnapshot } from "@/lib/locales";
import { authenticate3DS, chargeOrder, deviceFingerprint, openCulqiCheckout, preloadCulqi } from "@/lib/culqi/client";
import { IconAlert, IconBag, IconChevronLeft, IconLock, IconPin, IconTruck } from "@/components/Icons";
import { withBase } from "@/lib/basePath";

/* eslint-disable @next/next/no-img-element */

type Ship = "delivery" | "pickup";
type Doc = "boleta" | "factura";
type Pay = "yape" | "tarjeta";

const digits = (s: string) => s.replace(/\D/g, "");


export function CheckoutView() {
  const { tenant, catalog, storefront: sf, source, culqiKey } = useStore();
  const cart = useCart();
  const router = useRouter();
  const cur = tenant.currency;
  const rates = sf.checkout.deliveryRates;
  const couriers = sf.checkout.deliveryCouriers ?? {};
  // Con la base, la tarjeta solo aparece si la marca activó su cuenta de Culqi en Admin › Ajustes.
  const cardLive = source === "db" && !!culqiKey;
  const methods = (["yape", "tarjeta"] as Pay[]).filter(
    (m) =>
      tenant.payments.methods.includes(m) &&
      (m !== "tarjeta" || source !== "db" || cardLive) &&
      (m !== "yape" || !!tenant.payments.yape?.phone),
  );

  const [f, setF] = useState({
    name: "", phone: "", email: "",
    address: "", district: sf.checkout.defaultDistrict in rates ? sf.checkout.defaultDistrict : (Object.keys(rates)[0] ?? ""), reference: "", date: "", recipient: "", gift: "",
    pickupDate: "", time: "", pickupTime: "",
    dni: "", ruc: "", razon: "",
    cardNumber: "", cardExp: "", cardCvv: "",
  });
  // Días, franjas y hora de corte de la marca (Ajustes › Entregas y cambios).
  const sched = scheduleOf(sf);
  const [ship, setShip] = useState<Ship>(sched.delivery.on ? "delivery" : "pickup");
  /** Cuántas tandas extra de fechas mostró el cliente con «Ver más fechas». */
  const [moreDays, setMoreDays] = useState(0);
  // Locales con recojo (Admin › Tiendas físicas). Sin ninguno, el recojo es el «punto acordado» de siempre.
  const pickups = useMemo(() => pickupLocales(tenant), [tenant]);
  const [pickupId, setPickupId] = useState<string>(pickups.length === 1 ? pickups[0].id : "");
  const pickupAt = pickups.find((l) => l.id === pickupId) ?? null;
  const [doc, setDoc] = useState<Doc>("boleta");
  // Permiso para promociones (Ley 29733): sin marcar por defecto, lo decide el cliente.
  const [promo, setPromo] = useState(false);
  const promoLabel = (sf.checkout.marketingLabel ?? "").trim();
  const [pay, setPay] = useState<Pay>(methods[0] ?? "yape");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [payError, setPayError] = useState(false);
  /** Mensaje del banco cuando la tarjeta no pasa. */
  const [cardMsg, setCardMsg] = useState<string>("");
  const [copied, setCopied] = useState(false);
  const yape = tenant.payments.yape;
  /** Pedido ya creado que espera el pago con tarjeta: al reintentar se cobra el mismo, no se crea otro. */
  const [pending, setPending] = useState<{ id: string; number: number; total: number } | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  /** Compra terminada: mientras navega a la confirmación no se muestra «carrito vacío». */
  const [done, setDone] = useState(false);
  // Días libres, hoy y la hora actual (hora de Lima).
  const blocked = useBlocked();
  const today = blocked.today;
  // Anticipación: la general (Ajustes › Entregas y cambios) o la de la zona (Editar tarifas › Días de entrega).
  // Se cuenta desde hoy o, pasada la hora de corte, desde mañana. La fecha más cercana salta los días sin entregas.
  const pol = policiesOf(sf);
  const zoneDays = (sf.checkout.deliveryDays ?? {})[f.district];
  const base = today ? countFrom(today, blocked.now, sched.cutoff) : undefined;
  const cutoffPassed = !!today && base !== today;
  // Con Tiendas físicas, los días de recojo salen de cada local (su horario y sus cierres).
  const pickSched = pickups.length ? { ...sched, pickup: { ...sched.pickup, days: DEFAULT_SCHEDULE.pickup.days } } : sched;
  const pickupExtra = (d: string) => (pickupAt ? closedOn(pickupAt, d) : null);
  const startDelivery = base ? addDaysIso(base, zoneDays ? zoneDays.min : pol.deliveryLeadDays) : undefined;
  const startPickup = base ? addDaysIso(base, pol.pickupLeadDays) : undefined;
  const minDelivery = startDelivery ? firstOpenDay(startDelivery, "delivery", sched, blocked.list) : null;
  const minPickup = startPickup ? firstOpenDay(startPickup, "pickup", pickSched, blocked.list, pickupExtra) : null;
  const dayCount = 8 * (1 + moreDays);
  const deliveryOptions = startDelivery ? dayOptions(startDelivery, dayCount, "delivery", sched, blocked.list) : [];
  const pickupOptions = startPickup ? dayOptions(startPickup, dayCount, "pickup", pickSched, blocked.list, pickupExtra) : [];
  const slots = ship === "delivery" ? sched.delivery.slots : pickups.length ? [] : sched.pickup.slots;
  const leadHint = (mode: ShipMode) => {
    const parts: string[] = [];
    if (mode === "delivery" && zoneDays) parts.push(`A ${f.district} llega en ${zoneDays.min === zoneDays.max ? plural(zoneDays.min, "día", "días") : `${zoneDays.min} a ${zoneDays.max} días`} desde tu compra.`);
    else {
      const lead = mode === "delivery" ? pol.deliveryLeadDays : pol.pickupLeadDays;
      if (lead > 0) parts.push(`Necesitamos ${plural(lead, "día", "días")} para preparar tu pedido.`);
    }
    if (cutoffPassed) parts.push(`Los pedidos después de las ${timeLabel(sched.cutoff)} cuentan desde mañana.`);
    return parts.length ? `${parts.join(" ")} ` : "";
  };
  /** Mensaje cuando la fecha elegida ya no sirve (ej. cambió el distrito). */
  const dateError = (day: string, mode: ShipMode): string => {
    const min = mode === "delivery" ? minDelivery : minPickup;
    if (min && day < min) return `La fecha más cercana es el ${longDay(min)}.`;
    const o = dayOption(day, mode, mode === "delivery" ? sched : pickSched, blocked.list, mode === "pickup" ? pickupExtra : undefined);
    if (o.ok) return "";
    if (mode === "pickup" && pickupAt && pickupExtra(day)) return `${pickupAt.name} ${pickupExtra(day)}. Elige otra fecha.`;
    const what = mode === "delivery" ? "delivery" : "recojo";
    return `El ${longDay(day)} no hay ${what}${o.why ? ` (${o.why})` : ` (no ${what === "delivery" ? "entregamos" : "atendemos"} los ${WEEKDAYS[weekdayOf(day)].name.toLowerCase()})`}. Elige otra fecha.`;
  };
  const pickDay = (k: "date" | "pickupDate") => (day: string) => {
    setF((prev) => ({ ...prev, [k]: day }));
    setErrors((x) => ({ ...x, [k]: "" }));
  };
  const pickSlot = (k: "time" | "pickupTime") => (label: string) => {
    setF((prev) => ({ ...prev, [k]: label }));
    setErrors((x) => ({ ...x, [k]: "" }));
  };

  useEffect(() => {
    if (cardLive && pay === "tarjeta") preloadCulqi();
  }, [cardLive, pay]);

  // Google Analytics: «inició el checkout», una vez por visita a esta página y con carrito lleno.
  const checkoutTracked = useRef(false);
  useEffect(() => {
    if (!cart.ready || cart.lines.length === 0 || checkoutTracked.current) return;
    checkoutTracked.current = true;
    track("begin_checkout", { currency: tenant.currency, value: gaValue(cart.subtotal), items: cart.lines.map((l, i) => gaItem(l.product, l.variant, l.qty, catalog.lines, i)) });
  }, [cart.ready, cart.lines, cart.subtotal, tenant.currency, catalog.lines]);

  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) =>
    setF((prev) => ({ ...prev, [k]: e.target.value }));

  if (!cart.ready) return <div style={{ minHeight: "60vh" }} />;

  if (done) return <div style={{ minHeight: "60vh" }} aria-busy="true" />;

  if (cart.lines.length === 0) {
    return (
      <>
        <CheckoutHeader />
        <div className="wrap" style={{ paddingBlock: "72px 96px" }}>
          <div className="stack g4" style={{ alignItems: "center", textAlign: "center", maxWidth: 520, margin: "0 auto" }}>
            <h1 className="h2"><Rich text={sf.cart.emptyTitle} /></h1>
            <p className="lead">Agrega algo a tu carrito para finalizar la compra.</p>
            <Link className="btn" href={sf.cart.emptyPrimary.href}>{sf.cart.emptyPrimary.label}</Link>
          </div>
        </div>
      </>
    );
  }

  // Hoy la marca no atiende: no se puede finalizar la compra; el carrito queda guardado.
  if (blocked.closed && blocked.reopen) {
    return (
      <>
        <CheckoutHeader />
        <div className="wrap" style={{ paddingBlock: "72px 96px" }}>
          <div className="stack g4" style={{ alignItems: "center", textAlign: "center", maxWidth: 520, margin: "0 auto" }}>
            <h1 className="h2">Hoy no estamos recibiendo <em>pedidos</em></h1>
            <p className="lead">{blocked.closed.note ? `${blocked.closed.note}. ` : ""}Volvemos el {longDay(blocked.reopen)}. Tu carrito queda guardado para que termines tu compra ese día.</p>
            <Link className="btn" href="/tienda">Seguir viendo la tienda</Link>
          </div>
        </div>
      </>
    );
  }

  const isDelivery = ship === "delivery";
  const rate = isDelivery ? rates[f.district] ?? null : 0;
  const coordinate = isDelivery && rate == null;
  const courier = isDelivery ? (couriers[f.district] ?? "") : "";
  const total = cart.subtotal + (rate || 0);
  const estLabel = !isDelivery ? "Gratis" : coordinate ? "A coordinar" : formatPrice(rate as number, cur);
  const totalLabel = formatPrice(total, cur) + (coordinate ? " + delivery" : "");
  const payLabel = pay === "yape" ? "Confirmar pedido" : "Pagar con tarjeta";

  const validate = () => {
    const e: Record<string, string> = {};
    if (f.name.trim().length < 3) e.name = "Escribe tu nombre y apellido.";
    if (digits(f.phone).length !== 9) e.phone = "Escribe un celular de 9 dígitos.";
    if (!/^\S+@\S+\.\S+$/.test(f.email)) e.email = "Escribe un correo válido.";
    if (isDelivery) {
      if (f.address.trim().length < 5) e.address = "Escribe tu dirección.";
      if (!f.date) e.date = "Elige una fecha.";
      else if (dateError(f.date, "delivery")) e.date = dateError(f.date, "delivery");
      if (slots.length && !f.time) e.time = "Elige un horario.";
      if (f.gift.length > 120) e.gift = "Máximo 120 caracteres.";
    } else {
      if (pickups.length && !pickupAt) e.pickupLocal = "Elige dónde recoges tu pedido.";
      if (!f.pickupDate) e.pickupDate = "Elige una fecha.";
      else if (dateError(f.pickupDate, "pickup")) e.pickupDate = dateError(f.pickupDate, "pickup");
      if (slots.length && !f.pickupTime) e.pickupTime = "Elige un horario.";
    }
    if (doc === "boleta" && digits(f.dni).length !== 8) e.dni = "El DNI tiene 8 dígitos.";
    if (doc === "factura") {
      if (digits(f.ruc).length !== 11) e.ruc = "El RUC tiene 11 dígitos.";
      if (!f.razon.trim()) e.razon = "Escribe la razón social.";
    }
    if (pay === "tarjeta" && !cardLive) {
      if (digits(f.cardNumber).length < 15) e.cardNumber = "Revisa el número de tarjeta.";
      if (!/^(0[1-9]|1[0-2])\/\d{2}$/.test(f.cardExp.trim())) e.cardExp = "Usa el formato MM/AA.";
      if (!/^\d{3,4}$/.test(f.cardCvv.trim())) e.cardCvv = "3 o 4 dígitos.";
    }
    return e;
  };

  const customerInfo = () => ({ name: f.name.trim(), phone: f.phone.trim(), email: f.email.trim(), ...(promoLabel ? { marketing: promo } : {}) });
  const shippingInfo = () =>
    isDelivery
      ? { type: "delivery" as const, address: f.address.trim(), district: f.district, reference: f.reference.trim(), date: f.date, ...(slots.length && f.time ? { time: f.time } : {}), recipient: f.recipient.trim(), gift: f.gift.trim(), ...(courier ? { courier } : {}) }
      : { type: "pickup" as const, date: f.pickupDate, ...(slots.length && f.pickupTime ? { time: f.pickupTime } : {}), ...(pickupAt ? { local: pickupSnapshot(pickupAt) } : {}) };
  const docData = () => (doc === "boleta" ? { type: "boleta" as const, dni: digits(f.dni) } : { type: "factura" as const, ruc: digits(f.ruc), razon: f.razon.trim() });

  const orderErrorText = (msg: string) =>
    /responder|respuesta/i.test(msg)
      ? `${msg}. Quita ese producto del carrito y agrégalo otra vez desde su página respondiendo la pregunta.`
      : /stock|disponible|mínimo/i.test(msg)
      ? `${msg}. Revisa tu carrito: puede que alguien se haya llevado las últimas unidades.`
      : "No pudimos registrar tu pedido. Revisa tu conexión e inténtalo otra vez. No se realizó ningún cobro.";

  /** Copia local para la página de confirmación y vuelta a empezar. */
  const finish = (id: string | undefined, finalTotal: number) => {
    const shipping = shippingInfo();
    // Google Analytics: pedido registrado con su forma de pago. La compra (`purchase`) NO se manda desde aquí:
    // la manda el servidor cuando el pago queda confirmado (Yape: el equipo lo marca; tarjeta: Culqi lo cobra).
    track("add_shipping_info", {
      currency: tenant.currency,
      value: gaValue(cart.subtotal),
      shipping_tier: shipping.type === "delivery" ? `Delivery · ${shipping.district}` : shipping.local ? `Recojo · ${shipping.local.name}` : "Recojo",
      items: cart.lines.map((l, i) => gaItem(l.product, l.variant, l.qty, catalog.lines, i)),
    });
    track("add_payment_info", {
      currency: tenant.currency,
      value: gaValue(cart.subtotal),
      payment_type: pay,
      items: cart.lines.map((l, i) => gaItem(l.product, l.variant, l.qty, catalog.lines, i)),
    });
    const order = saveOrder(tenant.slug, {
      customer: customerInfo(),
      shipping,
      doc: docData(),
      payment: { method: pay },
      lines: cart.lines.map((l) => ({
        productId: l.productId,
        name: l.product.name,
        variantLabel: hasOptions(l.product) ? l.variant.label : "",
        ...(l.details.length ? { details: l.details } : {}),
        qty: l.qty,
        // Con tope de oferta la línea mezcla precios: se guarda el promedio para que el total cuadre.
        price: l.lineTotal / l.qty,
        image: variantImage(l.product, l.variant),
      })),
      subtotal: cart.subtotal,
      deliveryFee: isDelivery ? rate : 0,
      total: finalTotal,
    }, id);
    setDone(true);
    router.push(`/pedido/${order.id}`);
    cart.clear();
  };

  const showCardError = (msg: string) => {
    setPayError(true);
    setCardMsg(msg);
    setSending(false);
    document.getElementById("co-4")?.scrollIntoView({ behavior: "smooth", block: "start" });
  };

  /** Tarjeta con Culqi: 1) el pedido se crea en la base (precio y stock los calcula la base), 2) Culqi tokeniza la tarjeta, 3) el servidor cobra. */
  const payWithCard = async () => {
    let order = pending;
    if (!order) {
      const items = cart.lines.map((l) => ({ variant_id: l.variant.dbId ?? "", qty: l.qty, ...(l.answers ? { answers: l.answers } : {}) }));
      const shipping = shippingInfo();
      try {
        if (items.some((i) => !i.variant_id)) throw new Error("Producto no disponible");
        order = await placeOrder(tenant.slug, {
          items,
          customer: { ...customerInfo(), doc: docData() },
          delivery: shipping.type === "delivery"
            ? { mode: "delivery", address: shipping.address, district: shipping.district, reference: shipping.reference, date: shipping.date, ...(shipping.time ? { time: shipping.time } : {}), recipient: shipping.recipient, ...(shipping.courier ? { courier: shipping.courier } : {}) }
            : { mode: "pickup", date: shipping.date, ...(shipping.time ? { time: shipping.time } : {}), ...(shipping.local ? { local: shipping.local } : {}) },
          payment_method: "tarjeta",
          gift_message: shipping.type === "delivery" ? shipping.gift : "",
        });
        setPending(order);
      } catch (e) {
        setOrderError(orderErrorText(e instanceof Error ? e.message : ""));
        setSending(false);
        return;
      }
    }
    const amountCents = Math.round(order.total * 100);
    const [firstName, ...rest] = f.name.trim().split(/\s+/);
    let token: string;
    try {
      // Si el cliente cierra la ventana de Culqi no llega respuesta: el botón vuelve a quedar activo.
      setSending(false);
      token = await openCulqiCheckout({
        publicKey: culqiKey as string,
        title: tenant.name,
        amountCents,
        email: f.email.trim(),
        firstName: firstName ?? "",
        lastName: rest.join(" "),
        color: cssToken("--primary"),
        textColor: cssToken("--on-primary"),
      });
    } catch (e) {
      showCardError(e instanceof Error ? e.message : "No pudimos validar tu tarjeta.");
      return;
    }
    setSending(true);
    try {
      const deviceId = await deviceFingerprint(culqiKey as string);
      let res = await chargeOrder(order.id, token, deviceId);
      if (!res.ok && res.review) {
        const auth = await authenticate3DS({ publicKey: culqiKey as string, tokenId: token, amountCents, email: f.email.trim() });
        res = await chargeOrder(order.id, token, deviceId, auth);
      }
      if (!res.ok) {
        showCardError(res.message || "Tu banco no aprobó el pago.");
        return;
      }
      kickAlerts(); // el aviso al equipo se programa al aprobarse el pago
      finish(orderCode(res.number), order.total);
    } catch (e) {
      showCardError(e instanceof Error ? e.message : "No pudimos procesar tu pago.");
    }
  };

  const submit = (ev: React.FormEvent) => {
    ev.preventDefault();
    const e = validate();
    setErrors(e);
    if (Object.keys(e).length) {
      const first = document.getElementById(`c-${Object.keys(e)[0]}`);
      first?.focus();
      return;
    }
    // Una línea guardada antes de que el producto pidiera un dato (p. ej. «¿Para niño o niña?») no se puede enviar.
    const unanswered = cart.lines.find((l) => missingAnswer(l.product, l.answers ?? {}));
    if (unanswered) {
      const q = missingAnswer(unanswered.product, unanswered.answers ?? {});
      setOrderError(orderErrorText(`Falta responder «${q?.label}» en ${unanswered.product.name}`));
      return;
    }
    setSending(true);
    setOrderError(null);
    if (cardLive && pay === "tarjeta") {
      void payWithCard();
      return;
    }
    // Yape es manual: el pedido se guarda «por confirmar» y el cliente manda la captura por WhatsApp.
    // La tarjeta con la base va por Culqi (payWithCard); sin base, el pago es simulado.
    setTimeout(async () => {
      let id: string | undefined;
      let finalTotal = total;
      // Con la base: el pedido se guarda allá (precio, stock y delivery los calcula la base).
      if (source === "db") {
        const items = cart.lines.map((l) => ({ variant_id: l.variant.dbId ?? "", qty: l.qty, ...(l.answers ? { answers: l.answers } : {}) }));
        const shipping = shippingInfo();
        try {
          if (items.some((i) => !i.variant_id)) throw new Error("Producto no disponible");
          const res = await placeOrder(tenant.slug, {
            items,
            customer: { ...customerInfo(), doc: docData() },
            delivery: shipping.type === "delivery"
              ? { mode: "delivery", address: shipping.address, district: shipping.district, reference: shipping.reference, date: shipping.date, ...(shipping.time ? { time: shipping.time } : {}), recipient: shipping.recipient, ...(shipping.courier ? { courier: shipping.courier } : {}) }
              : { mode: "pickup", date: shipping.date, ...(shipping.time ? { time: shipping.time } : {}), ...(shipping.local ? { local: shipping.local } : {}) },
            payment_method: pay,
            gift_message: shipping.type === "delivery" ? shipping.gift : "",
          });
          id = orderCode(res.number);
          finalTotal = res.total;
        } catch (e) {
          setOrderError(orderErrorText(e instanceof Error ? e.message : ""));
          setSending(false);
          return;
        }
      }
      finish(id, finalTotal);
    }, 700);
  };

  const err = (k: string) => (errors[k] ? <p className="err-msg" id={`c-${k}-err`}>{errors[k]}</p> : null);
  const fieldCls = (k: string) => `field ${errors[k] ? "error" : ""}`;
  const aria = (k: string) => ({ id: `c-${k}`, "aria-invalid": !!errors[k] || undefined, "aria-describedby": errors[k] ? `c-${k}-err` : undefined });

  return (
    <>
      <CheckoutHeader />
      <div className="sum-bar only-m flex">
        <span className="row g2"><IconBag size="sm" />Resumen · {plural(cart.count, "producto", "productos")}</span>
        <b>{totalLabel}</b>
      </div>

      <form className="wrap" style={{ paddingBlock: "40px 96px" }} onSubmit={submit} noValidate>
        <h1 className="h2" style={{ marginBottom: 28 }}>Finalizar <em>compra</em></h1>
        <div className="co-layout">
          <div className="stack g6">
            <section className="co-block" aria-labelledby="co-1">
              <div className="co-step"><span className="n">1</span><h2 id="co-1" className="h4">Contacto</h2></div>
              <div className={fieldCls("name")}><label htmlFor="c-name">Nombre y apellido</label><input className="input" autoComplete="name" value={f.name} onChange={set("name")} {...aria("name")} />{err("name")}</div>
              <div className="grid2">
                <div className={fieldCls("phone")}><label htmlFor="c-phone">Celular</label><input className="input" type="tel" inputMode="numeric" autoComplete="tel-national" placeholder="9XX XXX XXX" value={f.phone} onChange={set("phone")} {...aria("phone")} /><span className="hint">Te escribiremos por WhatsApp a este número.</span>{err("phone")}</div>
                <div className={fieldCls("email")}><label htmlFor="c-email">Correo</label><input className="input" type="email" autoComplete="email" placeholder="tucorreo@ejemplo.com" value={f.email} onChange={set("email")} {...aria("email")} />{err("email")}</div>
              </div>
              {promoLabel && (
                <label className="quote-check co-promo">
                  <input type="checkbox" checked={promo} onChange={(e) => setPromo(e.target.checked)} />
                  <span className="small">{promoLabel} <a href={withBase("/privacidad")} target="_blank" rel="noopener">Privacidad</a></span>
                </label>
              )}
            </section>

            <section className="co-block" aria-labelledby="co-2">
              <div className="co-step"><span className="n">2</span><h2 id="co-2" className="h4">Entrega</h2></div>
              <div className="grid2" role="radiogroup" aria-label="Tipo de entrega">
                {sched.delivery.on && (
                  <button className={`opt ${isDelivery ? "on" : ""}`} type="button" role="radio" aria-checked={isDelivery} onClick={() => setShip("delivery")}>
                    <span className="radio" /><IconTruck /><span className="grow"><b>Delivery</b><br /><span className="small muted">{sf.checkout.deliveryLabel}</span></span>
                  </button>
                )}
                {sched.pickup.on && (
                  <button className={`opt ${!isDelivery ? "on" : ""}`} type="button" role="radio" aria-checked={!isDelivery} onClick={() => setShip("pickup")}>
                    <span className="radio" /><IconPin /><span className="grow"><b>Recojo</b><br /><span className="small muted">{pickups.length === 1 ? `En ${pickups[0].name} · Gratis` : pickups.length > 1 ? `En ${pickups.length} locales · Gratis` : sf.checkout.pickupLabel}</span></span>
                  </button>
                )}
              </div>

              {isDelivery ? (
                <div className="stack g4">
                  <div className={fieldCls("address")}><label htmlFor="c-address">Dirección</label><input className="input" autoComplete="street-address" placeholder="Calle, número, dpto." value={f.address} onChange={set("address")} {...aria("address")} />{err("address")}</div>
                  <div className="grid2">
                    <div className="field"><label htmlFor="c-district">Distrito de Lima</label>
                      <select id="c-district" className="select" value={f.district} onChange={set("district")}>
                        {Object.entries(rates).map(([d, r]) => <option key={d} value={d}>{r == null ? `${d} · ${couriers[d] ? `por ${couriers[d]}, ` : ""}delivery a coordinar` : d}</option>)}
                      </select>
                    </div>
                    <div className="field"><label htmlFor="c-reference">Referencia</label><input id="c-reference" className="input" placeholder="Ej.: frente al parque" value={f.reference} onChange={set("reference")} /></div>
                  </div>
                  <div className="est" aria-live="polite">
                    <span className="row g3"><IconPin size="sm" style={{ color: "var(--primary)" }} /><span><b>{coordinate ? `Delivery a ${f.district}${courier ? ` por ${courier}` : ""}` : `Delivery estimado a ${f.district}`}</b><br /><span className="small muted">{coordinate ? "Te escribimos por WhatsApp para acordar el costo antes de enviar. No se suma ahora." : "El costo final se confirma al coordinar tu entrega."}</span></span></span>
                    <b style={{ whiteSpace: "nowrap" }}>{estLabel}</b>
                  </div>
                  <DayPicker id="date" label="¿Qué día te lo llevamos?" options={deliveryOptions} value={f.date} today={today} onPick={pickDay("date")} error={errors.date} canMore={dayCount < 48} onMore={() => setMoreDays((n) => n + 1)}
                    hint={`${leadHint("delivery")}${slots.length ? "Es una fecha tentativa: te la confirmamos por WhatsApp." : "Es una fecha tentativa: te la confirmamos por WhatsApp, junto con la hora."}`} />
                  {slots.length > 0 && <SlotPicker id="time" label="¿En qué horario?" slots={slots.map(slotLabel)} value={f.time} onPick={pickSlot("time")} error={errors.time} />}
                  <div className="field"><label htmlFor="c-recipient">¿Quién recibe? <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label><input id="c-recipient" className="input" placeholder="Si no eres tú" value={f.recipient} onChange={set("recipient")} /></div>
                  <div className={fieldCls("gift")}><label htmlFor="c-gift">¿Es un regalo? Déjale un mensaje <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label><textarea className="textarea" style={{ minHeight: 88 }} maxLength={120} value={f.gift} onChange={set("gift")} {...aria("gift")} /><span className="hint">{sf.checkout.giftHint} ({f.gift.length}/120)</span>{err("gift")}</div>
                </div>
              ) : (
                <div className="stack g4">
                  {pickups.length ? (
                    <div className={fieldCls("pickupLocal")}>
                      <span className="label" id="c-pickupLocal">{pickups.length > 1 ? "¿Dónde recoges?" : "Recoges en"}</span>
                      <div className="stack g2" role="radiogroup" aria-labelledby="c-pickupLocal" aria-describedby={errors.pickupLocal ? "c-pickupLocal-err" : undefined}>
                        {pickups.map((l) => {
                          const on = pickupAt?.id === l.id;
                          const hours = groupedHours(l.hours).filter((g) => g.hours !== "Cerrado");
                          return (
                            <div key={l.id} className={`opt pick-loc ${on ? "on" : ""}`}>
                              <button type="button" className="pick-hit" role="radio" aria-checked={on} onClick={() => { setPickupId(l.id); setErrors((x) => ({ ...x, pickupLocal: "" })); }}>
                                <span className="radio" />
                                <span className="grow">
                                  <b>{l.name}</b><br />
                                  <span className="small muted">{fullAddress(l)}</span>
                                  {hours.map((g) => <span key={g.days} className="small muted pick-h">{g.days}: {g.hours}</span>)}
                                </span>
                              </button>
                              <a className="small pick-map" href={directionsUrl(l)} target="_blank" rel="noopener noreferrer">Cómo llegar</a>
                            </div>
                          );
                        })}
                      </div>
                      {errors.pickupLocal ? <p className="err-msg" id="c-pickupLocal-err">{errors.pickupLocal}</p> : null}
                    </div>
                  ) : (
                    <div className="note"><IconPin size="sm" /><span><Rich text={sf.checkout.pickupNote} /></span></div>
                  )}
                  <DayPicker id="pickupDate" label="¿Qué día recoges?" options={pickupOptions} value={f.pickupDate} today={today} onPick={pickDay("pickupDate")} error={errors.pickupDate} canMore={dayCount < 48} onMore={() => setMoreDays((n) => n + 1)}
                    hint={`${leadHint("pickup")}${pickups.length ? "Es una fecha tentativa: te confirmamos el día y la hora por WhatsApp." : "Es una fecha tentativa: te confirmamos el día y el lugar por WhatsApp."}`} />
                  {slots.length > 0 && <SlotPicker id="pickupTime" label="¿En qué horario?" slots={slots.map(slotLabel)} value={f.pickupTime} onPick={pickSlot("pickupTime")} error={errors.pickupTime} />}
                </div>
              )}
            </section>

            <section className="co-block" aria-labelledby="co-3">
              <div className="co-step"><span className="n">3</span><h2 id="co-3" className="h4">Comprobante</h2></div>
              <div className="grid2" role="radiogroup" aria-label="Tipo de comprobante">
                <button className={`opt ${doc === "boleta" ? "on" : ""}`} type="button" role="radio" aria-checked={doc === "boleta"} onClick={() => setDoc("boleta")}><span className="radio" /><span className="grow"><b>Boleta</b><br /><span className="small muted">Con DNI</span></span></button>
                <button className={`opt ${doc === "factura" ? "on" : ""}`} type="button" role="radio" aria-checked={doc === "factura"} onClick={() => setDoc("factura")}><span className="radio" /><span className="grow"><b>Factura</b><br /><span className="small muted">Con RUC</span></span></button>
              </div>
              {doc === "boleta" ? (
                <div className={fieldCls("dni")}><label htmlFor="c-dni">DNI</label><input className="input" inputMode="numeric" placeholder="8 dígitos" value={f.dni} onChange={set("dni")} {...aria("dni")} />{err("dni")}</div>
              ) : (
                <div className="grid2">
                  <div className={fieldCls("ruc")}><label htmlFor="c-ruc">RUC</label><input className="input" inputMode="numeric" placeholder="11 dígitos" value={f.ruc} onChange={set("ruc")} {...aria("ruc")} />{err("ruc")}</div>
                  <div className={fieldCls("razon")}><label htmlFor="c-razon">Razón social</label><input className="input" value={f.razon} onChange={set("razon")} {...aria("razon")} />{err("razon")}</div>
                </div>
              )}
            </section>

            <section className="co-block" aria-labelledby="co-4" style={{ borderBottom: 0 }}>
              <div className="co-step"><span className="n">4</span><h2 id="co-4" className="h4">Pago</h2></div>
              {payError && (
                <div className="alert" role="alert">
                  <IconAlert />
                  <div className="stack g1">
                    <b>No pudimos procesar tu pago con tarjeta</b>
                    <span className="small">{cardMsg} <b>No se realizó ningún cobro.</b> Revisa los datos e inténtalo otra vez{methods.includes("yape") ? ", usa otra tarjeta o paga con Yape" : " o usa otra tarjeta"}.</span>
                  </div>
                </div>
              )}
              <div className="stack g3" role="radiogroup" aria-label="Medio de pago">
                {methods.includes("yape") && (
                  <>
                    <button className={`opt ${pay === "yape" ? "on" : ""}`} type="button" role="radio" aria-checked={pay === "yape"} onClick={() => setPay("yape")}>
                      <span className="radio" /><span className="grow"><b>Yape</b><br /><span className="small muted">Yapeas al número de la tienda y nos mandas la captura</span></span><span className="pay-logo">YAPE</span>
                    </button>
                    {pay === "yape" && yape && (
                      <div className="stack g3" style={{ padding: "4px 0 8px" }}>
                        <div className="row g4" style={{ alignItems: "center", flexWrap: "wrap" }}>
                          {yape.qr && <img src={asset(tenant.slug, yape.qr)} alt={`QR de Yape de ${tenant.name}`} width={132} height={132} style={{ borderRadius: 12, background: "#fff", border: "1px solid var(--border)" }} />}
                          <div className="stack g1">
                            <span className="small muted">Yapea {formatPrice(total, cur)} al</span>
                            <b style={{ fontSize: 22, letterSpacing: ".02em" }}>{yape.phone}</b>
                            {yape.holder && <span className="small muted">A nombre de {yape.holder}</span>}
                            <button className="btn ghost sm" type="button" style={{ alignSelf: "flex-start" }} onClick={() => void navigator.clipboard?.writeText(digits(yape.phone).replace(/^51(?=\d{9}$)/, "")).then(() => setCopied(true))}>{copied ? "Número copiado" : "Copiar número"}</button>
                          </div>
                        </div>
                        <ol className="small" style={{ margin: 0, paddingLeft: 20, display: "grid", gap: 4 }}>
                          <li>Yapea el total {coordinate ? "(sin el delivery, que coordinamos aparte)" : ""} desde tu app.</li>
                          <li>Toca <b>Confirmar pedido</b>.</li>
                          <li>Envíanos la captura del Yape por WhatsApp. Confirmamos tu pago y empezamos a preparar tu pedido.</li>
                        </ol>
                      </div>
                    )}
                  </>
                )}
                {methods.includes("tarjeta") && (
                  <>
                    <button className={`opt ${pay === "tarjeta" ? "on" : ""}`} type="button" role="radio" aria-checked={pay === "tarjeta"} onClick={() => setPay("tarjeta")}>
                      <span className="radio" /><span className="grow"><b>Tarjeta de crédito o débito</b><br /><span className="small muted">Visa, Mastercard, Amex, Diners</span></span><span className="pay-logos"><span className="pay-logo">VISA</span><span className="pay-logo">MC</span></span>
                    </button>
                    {pay === "tarjeta" && cardLive && (
                      <div className="note"><IconLock size="sm" /><span>Al pagar se abre la ventana segura de Culqi para que escribas los datos de tu tarjeta.</span></div>
                    )}
                    {pay === "tarjeta" && !cardLive && (
                      <div className="stack g3" style={{ padding: "4px 0 8px" }}>
                        <div className={fieldCls("cardNumber")}><label htmlFor="c-cardNumber">Número de tarjeta</label><input className="input" inputMode="numeric" autoComplete="cc-number" placeholder="0000 0000 0000 0000" value={f.cardNumber} onChange={set("cardNumber")} {...aria("cardNumber")} />{err("cardNumber")}</div>
                        <div className="grid2" style={{ gridTemplateColumns: "repeat(2, minmax(0, 1fr))" }}>
                          <div className={fieldCls("cardExp")}><label htmlFor="c-cardExp">Vence</label><input className="input" autoComplete="cc-exp" placeholder="MM/AA" value={f.cardExp} onChange={set("cardExp")} {...aria("cardExp")} />{err("cardExp")}</div>
                          <div className={fieldCls("cardCvv")}><label htmlFor="c-cardCvv">CVV</label><input className="input" inputMode="numeric" autoComplete="cc-csc" placeholder="123" value={f.cardCvv} onChange={set("cardCvv")} {...aria("cardCvv")} />{err("cardCvv")}</div>
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
              {pay === "tarjeta" && <p className="small muted">Procesado por Culqi. No guardamos los datos de tu tarjeta.</p>}
              {cardLive && pay === "tarjeta" ? (
                culqiKey?.startsWith("pk_test_") && (
                  <p className="demo-note">Modo prueba de Culqi: no se cobra dinero real. Usa la tarjeta 4111 1111 1111 1111, vence 09/30, CVV 123.</p>
                )
              ) : (
                pay === "tarjeta" && <p className="demo-note">Demo: el pago con tarjeta es simulado y no se cobra nada.</p>
              )}
            </section>
          </div>

          <aside className="summary" aria-label="Resumen del pedido" style={{ position: "sticky", top: 24 }}>
            <p className="h4">Tu pedido</p>
            {cart.lines.map((l) => (
              <div className="row g3" key={l.key}>
                <div className="ph r45" style={{ width: 56, flex: "none", borderRadius: 10 }}><img src={asset(tenant.slug, variantImage(l.product, l.variant))} alt={l.product.name} /></div>
                <div className="grow"><b style={{ fontSize: 14 }}>{l.product.name}</b><p className="small muted">{hasOptions(l.product) ? `${l.variant.label} · ` : ""}x{l.qty}</p><LineDetails line={l} /><OfferSplitNote line={l} currency={cur} /></div>
                <span className="small strong">{formatPrice(l.lineTotal, cur)}</span>
              </div>
            ))}
            <hr className="hr" />
            <div className="sum-row"><span className="muted">Subtotal</span><span>{formatPrice(cart.subtotal, cur)}</span></div>
            <div className="sum-row"><span className="muted">{isDelivery ? "Delivery estimado" : "Recojo acordado"}</span><span>{estLabel}</span></div>
            <div className="sum-row total"><span>Total</span><span>{totalLabel}</span></div>
            <p className="small muted">
              {coordinate
                ? `El delivery a ${f.district}${courier ? ` (por ${courier})` : ""} se coordina por WhatsApp: te escribimos para acordar el costo antes de enviar. No está incluido en este total.`
                : isDelivery
                  ? "El costo final del delivery se confirma al coordinar tu entrega."
                  : "Te escribimos por WhatsApp para coordinar dónde y cuándo recoges."}
            </p>
            {orderError && <div className="alert" role="alert"><IconAlert /><span className="small">{orderError}</span></div>}
            <button className="btn block" type="submit" disabled={sending}>
              {sending ? "Procesando…" : `${payError ? "Reintentar" : payLabel} · ${formatPrice(total, cur)}`}
            </button>
            <p className="secure"><IconLock size="xs" />Pago encriptado · Libro de reclamaciones</p>
          </aside>
        </div>
      </form>
    </>
  );
}

/** Color de la marca (token CSS de la tienda) para pintar la ventana de Culqi. */
function cssToken(name: string): string | undefined {
  const el = document.querySelector(".store") ?? document.documentElement;
  const v = getComputedStyle(el).getPropertyValue(name).trim();
  return /^#[0-9a-f]{3,8}$/i.test(v) ? v : undefined;
}

function CheckoutHeader() {
  return (
    <header className="header">
      <div className="wrap row between" style={{ minHeight: 76 }}>
        <Link className="textlink" href="/carrito" aria-label="Volver al carrito"><IconChevronLeft size="sm" /><span className="only-d">Volver al carrito</span></Link>
        <span className="secure"><IconLock size="sm" /><span className="only-d">Pago seguro</span></span>
      </div>
    </header>
  );
}

/** Días que puede elegir el cliente, como botones (los que no se pueden van tachados con el motivo). */
function DayPicker({ id, label, options, value, today, onPick, error, hint, canMore, onMore }: {
  id: string; label: string; options: DayOption[]; value: string; today: string | undefined; onPick: (day: string) => void;
  error?: string; hint: string; canMore: boolean; onMore: () => void;
}) {
  const tomorrow = today ? addDaysIso(today, 1) : "";
  return (
    <div className={`field ${error ? "error" : ""}`}>
      <span className="label" id={`c-${id}`}>{label}</span>
      {options.length === 0 ? (
        <div className="day-grid" aria-hidden="true" style={{ minHeight: 64 }} />
      ) : (
        <div className="day-grid" role="radiogroup" aria-labelledby={`c-${id}`} aria-describedby={error ? `c-${id}-err` : `c-${id}-hint`}>
          {options.map((o) => {
            const on = o.ok && value === o.day;
            const wd = WEEKDAYS[weekdayOf(o.day)];
            const tag = !o.ok ? o.reason : o.day === today ? "Hoy" : o.day === tomorrow ? "Mañana" : "";
            const n = Number(o.day.slice(8, 10));
            return (
              <button key={o.day} type="button" role="radio" aria-checked={on} disabled={!o.ok} className={`day-opt${on ? " on" : ""}${o.ok ? "" : " off"}`}
                aria-label={`${longDay(o.day)}${o.ok ? "" : `, no disponible${o.why ? `: ${o.why}` : ""}`}`} onClick={() => onPick(o.day)}>
                <span className="d-w">{wd.abbr}</span><span className="d-n">{n}</span><span className="d-t">{tag}</span>
              </button>
            );
          })}
        </div>
      )}
      {canMore && options.length > 0 && <button type="button" className="link-btn small" style={{ alignSelf: "flex-start", minHeight: 44 }} onClick={onMore}>Ver más fechas</button>}
      <span className="hint" id={`c-${id}-hint`}>{hint}</span>
      {error ? <p className="err-msg" id={`c-${id}-err`}>{error}</p> : null}
    </div>
  );
}

/** Franjas horarias de la marca (opcional: sin franjas no se muestra). */
function SlotPicker({ id, label, slots, value, onPick, error }: { id: string; label: string; slots: string[]; value: string; onPick: (s: string) => void; error?: string }) {
  return (
    <div className={`field ${error ? "error" : ""}`}>
      <span className="label" id={`c-${id}`}>{label}</span>
      <div className="slot-grid" role="radiogroup" aria-labelledby={`c-${id}`} aria-describedby={error ? `c-${id}-err` : undefined}>
        {slots.map((sl) => (
          <button key={sl} type="button" role="radio" aria-checked={value === sl} className={`opt slot-opt ${value === sl ? "on" : ""}`} onClick={() => onPick(sl)}>{sl}</button>
        ))}
      </div>
      {error ? <p className="err-msg" id={`c-${id}-err`}>{error}</p> : null}
    </div>
  );
}
