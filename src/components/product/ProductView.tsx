"use client";

import { customOrderHref, isContactForm } from "@/lib/customOrder";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { Product } from "@/lib/types";
import { useStore } from "@/components/StoreContext";
import { useCart } from "@/components/cart/CartProvider";
import { Rich } from "@/components/Rich";
import { Photo } from "@/components/Photo";
import { SLOTS } from "@/lib/media";
import { formatPrice } from "@/lib/format";
import { campaignDate, offerUnits, unitsTotal } from "@/lib/campaigns";
import { bookPath } from "@/lib/agendas";
import { canBook, canBuy, canQuote, hasOptions, isSoldOut, LOW_STOCK, MAX_BUY_ANSWER, minQty, missingAnswer, quotePriceLabel, unitsLeft, variantStockLabel } from "@/lib/catalog";
import { IconCalendar, IconInstagram, IconMinus, IconPlus, IconTruck } from "@/components/Icons";
import { Stars } from "@/components/reviews/Stars";
import { countText, ratingText } from "@/lib/reviews";
import { gaItem, track } from "@/lib/analytics";
import { videoFor } from "@/lib/video";
import { GalleryVideo, VideoMark } from "./GalleryVideo";
import { QuoteForm } from "./QuoteForm";
import { ProductSections } from "./ProductSections";

export function ProductView({ product: p, lineLabel }: { product: Product; lineLabel: string }) {
  const { tenant, catalog, storefront: sf, agendas } = useStore();
  // Texto de los tips: el de Textos manda; si una marca no lo tiene, se usan los del catálogo.
  const tipsText = (sf.product.tipsText ?? (catalog.tips ?? []).join(" ")).trim();
  const cart = useCart();
  const cur = tenant.currency;
  const min = minQty(p);
  // Cómo se vende: carrito, cotización o ambos. Lo que solo se cotiza no tiene precio fijo ni stock.
  const buy = canBuy(p);
  const quote = canQuote(p);
  // Reservar una cita: solo si la agenda elegida está activa.
  const agenda = canBook(p) ? (agendas ?? []).find((a) => a.id === p.bookAgenda) : undefined;
  const bookHref = agenda ? `${bookPath(agenda)}?producto=${encodeURIComponent(p.id)}` : null;
  const [quoting, setQuoting] = useState(false);
  // Con pedido mínimo, una opción con menos unidades que el mínimo no se puede pedir.
  const allOut = buy && (isSoldOut(p) || p.variants.every((v) => unitsLeft(p, v) < min));
  const firstAvailable = p.variants.find((v) => unitsLeft(p, v) >= min) ?? p.variants[0];
  const [vid, setVid] = useState(firstAvailable.id);
  const [img, setImg] = useState(0);
  const [qty, setQty] = useState(min);
  const [notify, setNotify] = useState<"idle" | "error" | "done">("idle");
  const [email, setEmail] = useState("");
  // Datos que pide el producto al comprar (p. ej. «¿Para niño o niña?»): {id de la pregunta: respuesta}.
  const asks = p.buyQuestions ?? [];
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [askError, setAskError] = useState<string | null>(null);
  const answer = (id: string, a: string) => {
    setAnswers((x) => ({ ...x, [id]: a }));
    if (askError === id) setAskError(null);
  };
  const slider = useRef<HTMLDivElement>(null);

  const v = p.variants.find((x) => x.id === vid) ?? firstAvailable;

  // Google Analytics: una vista por producto abierto (con la opción que se muestra primero).
  useEffect(() => {
    track("view_item", { currency: tenant.currency, value: buy ? firstAvailable.price : p.priceFrom ?? 0, items: [gaItem(p, firstAvailable, 1, catalog.lines)] });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al abrir otro producto
  }, [p.id]);
  const left = unitsLeft(p, v);
  const curOut = allOut || left < min;
  const stockBadge = curOut ? "Agotado" : left <= LOW_STOCK ? `Últimas ${left}` : "";
  const images = p.images;
  const ig = `https://www.instagram.com/${tenant.instagram}/`;

  const options = hasOptions(p);

  const goTo = (i: number) => {
    setImg(i);
    const el = slider.current;
    if (el) el.scrollTo({ left: el.clientWidth * i, behavior: "smooth" });
  };

  const pickVariant = (id: string) => {
    setVid(id);
    setQty(min);
    // Si la opción tiene su propia foto, la galería salta a ella.
    const next = p.variants.find((x) => x.id === id);
    const i = next?.image ? p.images.indexOf(next.image) : -1;
    if (i >= 0) goTo(i);
  };

  // Link con una opción elegida (`?opcion=<id>`, el que Google usa para cada opción): se abre con esa opción marcada.
  useEffect(() => {
    const want = new URLSearchParams(window.location.search).get("opcion");
    const pick = want ? p.variants.find((x) => x.id === want) : undefined;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- la URL solo se conoce en el navegador (página estática)
    if (pick && pick.id !== vid) pickVariant(pick.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- solo al abrir el producto
  }, [p.id]);

  const add = () => {
    const miss = missingAnswer(p, answers);
    if (miss) {
      setAskError(miss.id);
      const el = document.getElementById(`ask-${miss.id}`);
      el?.scrollIntoView({ behavior: "smooth", block: "center" });
      (el?.querySelector("button, input") as HTMLElement | null)?.focus({ preventScroll: true });
      return;
    }
    setAskError(null);
    cart.add(p.id, v.id, qty, answers);
  };
  const openQuote = () => {
    setQuoting(true);
    requestAnimationFrame(() => document.getElementById("cotizar")?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const submitNotify = (e: React.FormEvent) => {
    e.preventDefault();
    setNotify(/^\S+@\S+\.\S+$/.test(email) ? "done" : "error");
  };

  return (
    <>
      <div className="pdp" style={{ paddingBottom: 80 }}>
        <div className="stack g3">
          <div className="gallery only-d">
            <div className="gthumbs">
              {images.map((src, i) => (
                <button key={src} className={`gthumb ${img === i ? "on" : ""}`} type="button" aria-label={videoFor(p, src) ? `Ver video ${i + 1}` : `Ver foto ${i + 1}`} aria-pressed={img === i} onClick={() => setImg(i)}>
                  <Photo src={src} alt="" slot={SLOTS.product} sizes="84px" loading="lazy" />
                  {videoFor(p, src) && <VideoMark />}
                </button>
              ))}
            </div>
            <div className={`ph r45 ${allOut ? "dim" : ""}`} style={{ borderRadius: 24 }}>
              <Photo src={images[img]} alt={`${p.name}, foto ${img + 1}`} slot={SLOTS.product} sizes="(max-width: 760px) 320px, 490px" />
              {videoFor(p, images[img]) && <GalleryVideo key={images[img]} video={videoFor(p, images[img])!} label={`${p.name}, video ${img + 1}`} />}
              {allOut && <span className="tag badge sold">Agotado</span>}
            </div>
          </div>

          <div className="only-m">
            <div
              className="gmain-m"
              ref={slider}
              onScroll={(e) => {
                const el = e.currentTarget;
                const i = Math.round(el.scrollLeft / el.clientWidth);
                if (i !== img) setImg(i);
              }}
            >
              {images.map((src, i) => (
                <div key={src} className={`ph r45 ${allOut ? "dim" : ""}`}>
                  <Photo src={src} alt={`${p.name}, foto ${i + 1}`} slot={SLOTS.product} sizes="320px" loading={i === 0 ? "eager" : "lazy"} />
                  {videoFor(p, src) && <GalleryVideo video={videoFor(p, src)!} label={`${p.name}, video ${i + 1}`} active={img === i} />}
                  {allOut && i === 0 && <span className="tag badge sold">Agotado</span>}
                </div>
              ))}
            </div>
            {images.length > 1 && (
              <div className="dots-hit" style={{ marginTop: 12 }}>
                {images.map((src, i) => (
                  <span className="dots" key={src}>
                    <button type="button" className={img === i ? "on" : ""} aria-label={`Ver foto ${i + 1}`} onClick={() => goTo(i)} />
                  </span>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="stack g5">
          <div className="stack g2">
            <p className="eyebrow">Línea {lineLabel}</p>
            <h1 className="h1">{p.name}</h1>
            {p.rating && (
              <a className="pdp-rate" href="#resenas">
                <Stars value={p.rating.avg} />
                <span><b>{ratingText(p.rating.avg)}</b> · {countText(p.rating.count)}</span>
              </a>
            )}
            {!buy ? (
              <div className="row g3" style={{ marginTop: 6 }}><span className="price-lg">{quotePriceLabel(p, cur)}</span></div>
            ) : (
            <div className="row g3" style={{ marginTop: 6 }}>
              <span className="price-lg">{formatPrice(v.price, cur)}</span>
              {v.listPrice !== undefined && v.listPrice > v.price && (
                <s className="was"><span className="visually-hidden">Precio regular </span>{formatPrice(v.listPrice, cur)}</s>
              )}
              {stockBadge && (
                <span className={`badge ${curOut ? "sold" : "low"}`}>
                  <span className="dot" />
                  {stockBadge}
                </span>
              )}
            </div>
            )}
            {buy && v.campaign && v.listPrice !== undefined && (
              <p className="small muted">
                {v.campaign.name} · precio de oferta hasta el {campaignDate(v.campaign.endsAt)}
                {v.campaign.left !== undefined && <> · {v.campaign.left === 1 ? "queda 1 unidad" : `quedan ${v.campaign.left} unidades`} a este precio</>}
              </p>
            )}
            {buy && offerUnits(v, qty) !== null && v.listPrice !== undefined && (
              <p className="small" aria-live="polite">
                {offerUnits(v, qty)} a {formatPrice(v.price, cur)} y {qty - (offerUnits(v, qty) ?? 0)} a precio regular ({formatPrice(v.listPrice, cur)}).
              </p>
            )}
          </div>

          {buy && options && (
            <div className="stack g3">
              <span className="label" id="variant-q">{p.optionsLabel || sf.product.variantQuestion}</span>
              <div className="seg" role="radiogroup" aria-labelledby="variant-q">
                {p.variants.map((x) => {
                  const out = unitsLeft(p, x) < min;
                  const s = variantStockLabel(x, p);
                  return (
                    <button
                      key={x.id}
                      className={`seg-opt ${x.id === v.id ? "on" : ""} ${out ? "off" : ""}`}
                      type="button"
                      role="radio"
                      aria-checked={x.id === v.id}
                      onClick={() => pickVariant(x.id)}
                    >
                      <span className="t">{x.label}</span>
                      <span className="p">{formatPrice(x.price, cur)}{x.listPrice !== undefined && x.listPrice > x.price && <> <s className="was">{formatPrice(x.listPrice, cur)}</s></>}{s ? ` · ${s}` : ""}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {buy && !curOut && asks.map((q) => {
            const err = askError === q.id;
            const errId = `ask-${q.id}-err`;
            return q.options.length ? (
              <div className="stack g3" key={q.id} id={`ask-${q.id}`} style={{ scrollMarginTop: 90 }}>
                <span className="label" id={`ask-${q.id}-l`}>{q.label}{!q.required && <span className="muted"> (opcional)</span>}</span>
                <div className="seg" role="radiogroup" aria-labelledby={`ask-${q.id}-l`} aria-required={q.required} aria-invalid={err} aria-describedby={err ? errId : undefined}>
                  {q.options.map((o) => (
                    <button key={o} className={`seg-opt ${answers[q.id] === o ? "on" : ""}`} type="button" role="radio" aria-checked={answers[q.id] === o} onClick={() => answer(q.id, answers[q.id] === o && !q.required ? "" : o)}>
                      <span className="t">{o}</span>
                    </button>
                  ))}
                </div>
                {err && <p className="err-msg" id={errId} role="alert">Elige una opción para continuar.</p>}
              </div>
            ) : (
              <div className={`field ${err ? "error" : ""}`} key={q.id} id={`ask-${q.id}`} style={{ scrollMarginTop: 90 }}>
                <label htmlFor={`ask-${q.id}-i`}>{q.label}{!q.required && <span className="muted"> (opcional)</span>}</label>
                <input id={`ask-${q.id}-i`} className="input" maxLength={MAX_BUY_ANSWER} value={answers[q.id] ?? ""} onChange={(e) => answer(q.id, e.target.value)} aria-required={q.required} aria-invalid={err} aria-describedby={err ? errId : undefined} />
                {err && <p className="err-msg" id={errId} role="alert">Completa este dato para continuar.</p>}
              </div>
            );
          })}

          {!buy ? null : !curOut ? (
            <div className="stack g3">
              <div className="row g3">
                <div className="qty">
                  <button type="button" aria-label="Quitar uno" onClick={() => setQty(Math.max(min, qty - 1))} disabled={qty <= min}>
                    <IconMinus size="sm" />
                  </button>
                  <span aria-live="polite">{qty}</span>
                  <button type="button" aria-label="Agregar uno" onClick={() => setQty(Math.min(left, qty + 1))} disabled={qty >= left}>
                    <IconPlus size="sm" />
                  </button>
                </div>
                <button className="btn grow" type="button" onClick={add}>
                  Agregar al carrito · {formatPrice(unitsTotal(v, qty), cur)}
                </button>
              </div>
              {min > 1 && (
                <p className="small muted">Pedido mínimo: {min} unidades{options ? " por opción" : ""}.</p>
              )}
              {tenant.customOrder.enabled && (
                <p className="small muted"><Rich text={sf.product.partyHint} /></p>
              )}
            </div>
          ) : (
            <form className="stack g3" onSubmit={submitNotify} style={{ padding: 20, border: "1px solid var(--border)", borderRadius: 24, background: "var(--surface)" }}>
              <p className="h4">{allOut ? `${p.name} está agotado` : `${v.label} está agotado`}</p>
              <p className="small muted">{allOut ? sf.product.soldOutAllText : sf.product.soldOutVariantText}</p>
              {notify === "done" ? (
                <p className="note" role="status">Listo. Te escribiremos a <b>{email}</b> cuando vuelva.</p>
              ) : (
                <>
                  <div className={`field ${notify === "error" ? "error" : ""}`}>
                    <label htmlFor="notify-mail">Correo</label>
                    <input id="notify-mail" className="input" type="email" placeholder="tucorreo@ejemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={notify === "error"} />
                    {notify === "error" && <p className="err-msg">Escribe un correo válido.</p>}
                  </div>
                  <div className="row g3 wrap-row">
                    <button className="btn ghost grow" type="submit">Avísame cuando vuelva</button>
                    {allOut && tenant.customOrder.enabled && (
                      <Link className="btn grow" href={customOrderHref(tenant)}>{isContactForm(tenant) ? tenant.customOrder.label : `Pídela ${tenant.customOrder.label.toLowerCase()}`}</Link>
                    )}
                  </div>
                </>
              )}
            </form>
          )}

          {bookHref && (
            <div className="stack g3">
              <Link className={`btn ${buy ? "ghost" : ""} block`} href={bookHref}><IconCalendar size="sm" /> Reservar una cita</Link>
              <p className="small muted">{agenda!.modality === "presencial" ? "Elige el día y la hora que te acomoden y te esperamos." : agenda!.modality === "video" ? "Elige el día y la hora: conversamos por videollamada." : "Elige el día y la hora: te llamamos."}</p>
            </div>
          )}

          {quote && (
            <div className="stack g3" id="cotizar" style={{ scrollMarginTop: 90 }}>
              {quoting ? (
                <QuoteForm product={p} onClose={() => setQuoting(false)} />
              ) : (
                <>
                  <button className={`btn ${buy ? "ghost" : ""} block`} type="button" onClick={() => setQuoting(true)}>Pedir cotización</button>
                  <p className="small muted">{buy ? "¿Lo quieres a tu medida o en cantidad? Pide una cotización." : "Cuéntanos qué necesitas y te enviamos una propuesta con su precio."}</p>
                </>
              )}
            </div>
          )}

          {buy && (
          <div className="note">
            <IconTruck size="sm" />
            <span><Rich text={sf.product.deliveryNote} /></span>
          </div>
          )}

          <div className="info-list">
            <div className="info-item">
              <h3>Descripción</h3>
              <p className="body muted">{p.description}</p>
            </div>
            {p.sections?.length ? <ProductSections sections={p.sections} /> : null}
            {tipsText && (
              <div className="info-item">
                <h3>{sf.product.tipsTitle}</h3>
                <p className="body muted"><Rich text={tipsText} /></p>
              </div>
            )}
          </div>
          {tenant.instagram && (
            <a className="textlink" href={ig} target="_blank" rel="noreferrer">
              <IconInstagram size="sm" />
              Ver en Instagram
            </a>
          )}
        </div>
      </div>

      {!buy && !quoting && (quote || bookHref) && (
        <div className="sticky-buy only-m flex">
          <div className="stack" style={{ lineHeight: 1.2 }}>
            <span className="price">{quotePriceLabel(p, cur)}</span>
          </div>
          {quote || !bookHref ? <button className="btn grow" type="button" onClick={openQuote}>Pedir cotización</button> : <Link className="btn grow" href={bookHref}>Reservar una cita</Link>}
        </div>
      )}
      {!buy && !quoting && (quote || bookHref) && <div className="sticky-spacer" aria-hidden="true" />}
      {buy && !curOut && (
        <div className="sticky-buy only-m flex">
          <div className="stack" style={{ lineHeight: 1.2 }}>
            {options && <span className="small muted">{v.label}</span>}
            <span className="price">{formatPrice(unitsTotal(v, qty), cur)}</span>
          </div>
          <button className="btn grow" type="button" onClick={add}>Agregar al carrito</button>
        </div>
      )}
      {buy && !curOut && <div className="sticky-spacer" aria-hidden="true" />}
    </>
  );
}
