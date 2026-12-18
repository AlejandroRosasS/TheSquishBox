"use client";

/* eslint-disable @next/next/no-img-element */
import Link from "next/link";
import { useMemo, useRef, useState } from "react";
import { useStore } from "@/components/StoreContext";
import { IconAlert, IconCheck, IconClose, IconMinus, IconPlus, IconUpload } from "@/components/Icons";
import { asset } from "@/lib/assets";
import { formatPrice } from "@/lib/format";
import { track } from "@/lib/analytics";
import { kickAlerts, orderCode } from "@/lib/db/orders";
import { CONTACT_ROUTE } from "@/lib/legal";
import { bandRange, estimate, hue, type ArrangementPublic, type BandId, type PublicItem } from "./config";
import { withBase } from "@/lib/basePath";

const MAX_PHOTOS = 3;
const money = (n: number) => formatPrice(n);
const digits = (s: string) => s.replace(/\D/g, "");

/** Achica la foto en el celular (máx. 1600 px, JPG) para que suba rápido y no pase el límite. */
async function shrink(file: File): Promise<File> {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bmp.width * scale);
    canvas.height = Math.round(bmp.height * scale);
    canvas.getContext("2d")?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.8));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file;
  }
}

type Photo = { file: File; url: string };
type Sent = { code: string; name: string; phone: string; estimate: number };

function Stepper({ value, onChange, label }: { value: number; onChange: (n: number) => void; label: string }) {
  return (
    <div className="qty" role="group" aria-label={label}>
      <button type="button" aria-label={`Quitar uno: ${label}`} disabled={value <= 0} onClick={() => onChange(Math.max(0, value - 1))}><IconMinus /></button>
      <span aria-live="polite">{value}</span>
      <button type="button" aria-label={`Agregar uno: ${label}`} onClick={() => onChange(Math.min(99, value + 1))}><IconPlus /></button>
    </div>
  );
}

function Swatch({ item, slug }: { item: PublicItem; slug: string }) {
  if (item.photo) return <div className="ph am-ph"><img src={asset(slug, item.photo)} alt={item.name} loading="lazy" /></div>;
  return <div className="ph am-ph" style={{ background: item.color || "var(--surface-2)" }} aria-hidden="true" />;
}

/** Configurador de arreglos (tienda): banda → paleta → flores → florero → extras → idea y fotos → datos. */
export function ArrangementBuilder({ data, title }: { data: ArrangementPublic; title: string }) {
  const { tenant, source } = useStore();
  const [band, setBand] = useState<BandId | null>(null);
  const [palette, setPalette] = useState<string>("");
  const [color, setColor] = useState<string>("");
  const [qty, setQty] = useState<Record<string, number>>({});
  const [vase, setVase] = useState<string>("");
  const [idea, setIdea] = useState("");
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [date, setDate] = useState("");
  const [district, setDistrict] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sent, setSent] = useState<Sent | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const pal = data.palettes.find((p) => p.id === palette);
  const inBand = useMemo(() => (band ? data.items.filter((i) => i.bands.includes(band)) : []), [data.items, band]);
  const flowers = inBand
    .filter((i) => i.kind === "flor")
    .filter((i) => !pal || pal.colors.includes(i.color.toUpperCase()))
    .sort((a, b) => hue(a.color) - hue(b.color) || a.name.localeCompare(b.name));
  const colorNames = [...new Map(flowers.filter((f) => f.colorName).map((f) => [f.colorName.toLowerCase(), f])).values()];
  const shown = color ? flowers.filter((f) => f.colorName.toLowerCase() === color) : flowers;
  const vases = inBand.filter((i) => i.kind === "florero");
  const extras = inBand.filter((i) => i.kind === "extra");

  const picks = band
    ? [
        ...inBand.filter((i) => i.kind !== "florero").map((i) => ({ id: i.id, qty: qty[i.id] ?? 0 })),
        ...(vase && vases.some((v) => v.id === vase) ? [{ id: vase, qty: 1 }] : []),
      ].filter((p) => p.qty > 0)
    : [];
  const est = band ? estimate(data, band, picks) : { lines: [], total: 0 };
  const bandObj = data.bands.find((b) => b.id === band);
  const nFlowers = est.lines.filter((l) => l.item.kind === "flor").reduce((n, l) => n + l.qty, 0);
  const fit = !bandObj || !est.total ? null : bandObj.max !== null && est.total > bandObj.max ? "above" : bandObj.min !== null && est.total < bandObj.min ? "below" : "ok";

  const setQ = (id: string, n: number) => setQty((q) => ({ ...q, [id]: n }));

  const addPhotos = async (list: FileList | null) => {
    if (!list) return;
    const room = MAX_PHOTOS - photos.length;
    const files = [...list].filter((f) => f.type.startsWith("image/")).slice(0, room);
    const ready = await Promise.all(files.map(shrink));
    setPhotos((p) => [...p, ...ready.map((file) => ({ file, url: URL.createObjectURL(file) }))].slice(0, MAX_PHOTOS));
    if (fileRef.current) fileRef.current.value = "";
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const er: Record<string, string> = {};
    if (!band) er.band = "Elige una banda.";
    else if (!nFlowers) er.flowers = "Elige al menos una flor.";
    if (name.trim().length < 3) er.name = "Escribe tu nombre.";
    if (digits(phone).length !== 9) er.phone = "Escribe un celular de 9 dígitos.";
    if (email && !/^\S+@\S+\.\S+$/.test(email)) er.email = "Revisa tu correo.";
    setErrors(er);
    if (Object.keys(er).length) {
      document.getElementById(`am-${Object.keys(er)[0]}`)?.focus();
      return;
    }
    setSendError(null);
    let code: string;
    if (source === "db") {
      setSending(true);
      const fd = new FormData();
      fd.set("data", JSON.stringify({ band, palette, picks, idea, name, phone, email, date, district }));
      for (const p of photos) fd.append("photos", p.file);
      try {
        const res = await fetch(withBase("/api/a-medida/configurador-arreglos"), { method: "POST", body: fd });
        const json = (await res.json().catch(() => ({}))) as { ok?: boolean; number?: number; message?: string };
        if (!res.ok || !json.ok || !json.number) throw new Error(json.message || "No pudimos enviar tu diseño. Inténtalo otra vez.");
        code = `A-${orderCode(json.number)}`;
        kickAlerts();
      } catch (err) {
        setSendError(err instanceof Error ? err.message : "No pudimos enviar tu diseño. Inténtalo otra vez.");
        setSending(false);
        return;
      }
      setSending(false);
    } else {
      const n = Number(localStorage.getItem(`arrangement:${tenant.slug}`) || "0") + 1;
      localStorage.setItem(`arrangement:${tenant.slug}`, String(n));
      code = `A-${orderCode(n)}`;
    }
    track("generate_lead", { lead_source: "configurador", value: est.total, currency: "PEN" });
    setSent({ code, name: name.trim().split(" ")[0], phone: phone.trim(), estimate: est.total });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const fieldCls = (k: string) => `field ${errors[k] ? "error" : ""}`;
  const err = (k: string) => (errors[k] ? <p className="err-msg">{errors[k]}</p> : null);

  if (sent) {
    return (
      <div className="am-card stack g4" style={{ alignItems: "center", textAlign: "center", maxWidth: 640, margin: "0 auto" }} role="status">
        <span className="am-ok"><IconCheck style={{ width: 28, height: 28 }} /></span>
        <p className="eyebrow">Diseño N.º {sent.code}</p>
        <h2 className="h2">¡Gracias, {sent.name}! Recibimos tu arreglo</h2>
        <p className="lead">Te escribimos al {sent.phone} por WhatsApp para confirmar el precio{sent.estimate ? ` (aprox. ${money(sent.estimate)})` : ""}, la fecha y la entrega.</p>
        <div className="row g3 wrap-row" style={{ justifyContent: "center" }}>
          <Link className="btn" href="/tienda">Ver la tienda</Link>
          <button className="btn ghost" type="button" onClick={() => { setSent(null); setQty({}); setVase(""); setIdea(""); setPhotos([]); }}>Armar otro</button>
        </div>
      </div>
    );
  }

  return (
    <form className="am-layout" onSubmit={submit} noValidate aria-label={title}>
      <div className="stack g6">
        <section className="am-card stack g4" aria-labelledby="am-s1">
          <h2 className="h3" id="am-s1">1. Elige tu banda</h2>
          <p className="small muted">Cada banda tiene su propia selección de flores.</p>
          <div className="am-bands" role="radiogroup" aria-labelledby="am-s1" id="am-band" tabIndex={-1}>
            {data.bands.map((b) => (
              <button key={b.id} type="button" role="radio" aria-checked={band === b.id} className={`opt ${band === b.id ? "on" : ""}`} onClick={() => { setBand(b.id); setColor(""); setErrors((e) => ({ ...e, band: "" })); }}>
                <span className="radio" aria-hidden="true" />
                <span className="stack"><b>{b.name}</b><span className="small muted">{bandRange(b, money)}</span></span>
              </button>
            ))}
          </div>
          {err("band")}
        </section>

        {band && (
          <>
            {data.palettes.length > 0 && (
              <section className="am-card stack g4" aria-labelledby="am-s2">
                <h2 className="h3" id="am-s2">2. ¿Te gusta alguna paleta?</h2>
                <p className="small muted">Elige una y te mostramos solo flores de esos colores, o escoge flor por flor.</p>
                <div className="chips wrap-chips" role="radiogroup" aria-labelledby="am-s2">
                  <button type="button" role="radio" aria-checked={!palette} className={`chip ${!palette ? "on" : ""}`} onClick={() => { setPalette(""); setColor(""); }}>Flor por flor</button>
                  {data.palettes.map((p) => (
                    <button key={p.id} type="button" role="radio" aria-checked={palette === p.id} className={`chip ${palette === p.id ? "on" : ""}`} onClick={() => { setPalette(p.id); setColor(""); }}>
                      <span className="am-dots" aria-hidden="true">{p.colors.map((c) => <span key={c} style={{ background: c }} />)}</span>
                      {p.name}
                    </button>
                  ))}
                </div>
              </section>
            )}

            <section className="am-card stack g4" aria-labelledby="am-s3">
              <h2 className="h3" id="am-s3">{data.palettes.length ? "3" : "2"}. Tus flores</h2>
              {colorNames.length > 1 && (
                <div className="chips wrap-chips" role="group" aria-label="Filtrar por color">
                  <button type="button" className={`chip ${!color ? "on" : ""}`} aria-pressed={!color} onClick={() => setColor("")}>Todos los colores</button>
                  {colorNames.map((f) => (
                    <button key={f.colorName} type="button" className={`chip ${color === f.colorName.toLowerCase() ? "on" : ""}`} aria-pressed={color === f.colorName.toLowerCase()} onClick={() => setColor(f.colorName.toLowerCase())}>
                      <span className="am-dots" aria-hidden="true"><span style={{ background: f.color }} /></span>{f.colorName}
                    </button>
                  ))}
                </div>
              )}
              {!shown.length ? (
                <p className="small muted">No hay flores para esta selección. Prueba otra paleta o banda.</p>
              ) : (
                <ul className="am-grid" id="am-flowers" tabIndex={-1}>
                  {shown.map((f) => (
                    <li key={f.id} className={`am-tile ${(qty[f.id] ?? 0) > 0 ? "on" : ""}`}>
                      <Swatch item={f} slug={tenant.slug} />
                      <div className="stack g1">
                        <b>{f.name}</b>
                        <span className="small muted">{[f.colorName, `${money(f.price)} c/${f.unit || "u"}`].filter(Boolean).join(" · ")}</span>
                      </div>
                      <Stepper value={qty[f.id] ?? 0} onChange={(n) => { setQ(f.id, n); setErrors((e) => ({ ...e, flowers: "" })); }} label={`${f.name}${f.colorName ? ` ${f.colorName}` : ""}`} />
                    </li>
                  ))}
                </ul>
              )}
              {err("flowers")}
            </section>

            {vases.length > 0 && (
              <section className="am-card stack g4" aria-labelledby="am-s4">
                <h2 className="h3" id="am-s4">¿Con florero?</h2>
                <div className="stack g2" role="radiogroup" aria-labelledby="am-s4">
                  <button type="button" role="radio" aria-checked={!vase} className={`opt ${!vase ? "on" : ""}`} onClick={() => setVase("")}>
                    <span className="radio" aria-hidden="true" /><b>Sin florero</b>
                  </button>
                  {vases.map((v) => (
                    <button key={v.id} type="button" role="radio" aria-checked={vase === v.id} className={`opt ${vase === v.id ? "on" : ""}`} onClick={() => setVase(v.id)}>
                      <span className="radio" aria-hidden="true" />
                      {v.photo ? <img src={asset(tenant.slug, v.photo)} alt="" width={44} height={44} style={{ borderRadius: 10, objectFit: "cover" }} /> : null}
                      <span className="stack grow"><b>{v.name}</b>{v.colorName && <span className="small muted">{v.colorName}</span>}</span>
                      <span className="small">+ {money(v.price)}</span>
                    </button>
                  ))}
                </div>
              </section>
            )}

            {extras.length > 0 && (
              <section className="am-card stack g4" aria-labelledby="am-s5">
                <h2 className="h3" id="am-s5">Extras</h2>
                <ul className="stack g3" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {extras.sort((a, b) => hue(a.color) - hue(b.color)).map((x) => (
                    <li key={x.id} className="row between g3">
                      <span className="stack"><b>{x.name}</b><span className="small muted">{[x.colorName, `${money(x.price)} c/${x.unit || "u"}`].filter(Boolean).join(" · ")}</span></span>
                      <Stepper value={qty[x.id] ?? 0} onChange={(n) => setQ(x.id, n)} label={x.name} />
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}

        <section className="am-card stack g4" aria-labelledby="am-s6">
          <h2 className="h3" id="am-s6">Tu idea y fotos de referencia</h2>
          <div className="field">
            <label htmlFor="am-idea">Cuéntanos tu idea <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label>
            <textarea id="am-idea" className="textarea" maxLength={1500} placeholder="Para qué es, dónde irá, colores que no quieres…" value={idea} onChange={(e) => setIdea(e.target.value)} />
          </div>
          <div className="stack g2">
            <span className="small" id="am-ph-l"><b>Fotos de referencia</b> <span className="muted">(opcional, hasta {MAX_PHOTOS})</span></span>
            {photos.length > 0 && (
              <ul className="am-photos" aria-labelledby="am-ph-l">
                {photos.map((p, i) => (
                  <li key={p.url}>
                    <img src={p.url} alt={`Foto ${i + 1}`} />
                    <button type="button" className="icon-btn" aria-label={`Quitar foto ${i + 1}`} onClick={() => { URL.revokeObjectURL(p.url); setPhotos((l) => l.filter((x) => x !== p)); }}><IconClose /></button>
                  </li>
                ))}
              </ul>
            )}
            {photos.length < MAX_PHOTOS && (
              <label className="btn ghost" style={{ alignSelf: "flex-start" }}>
                <IconUpload /> Subir fotos
                <input ref={fileRef} type="file" accept="image/*" multiple className="sr-only" onChange={(e) => void addPhotos(e.target.files)} />
              </label>
            )}
            <p className="small muted">Solo las usamos para preparar tu arreglo y se borran a los pocos días.</p>
          </div>
        </section>

        <section className="am-card stack g4" aria-labelledby="am-s7">
          <h2 className="h3" id="am-s7">Tus datos</h2>
          <div className={fieldCls("name")}><label htmlFor="am-name">Nombre</label><input id="am-name" className="input" autoComplete="name" placeholder="Nombre y apellido" value={name} onChange={(e) => setName(e.target.value)} aria-invalid={!!errors.name || undefined} />{err("name")}</div>
          <div className="grid2">
            <div className={fieldCls("phone")}><label htmlFor="am-phone">Celular (WhatsApp)</label><input id="am-phone" className="input" type="tel" inputMode="numeric" autoComplete="tel" placeholder="9XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)} aria-invalid={!!errors.phone || undefined} />{err("phone")}</div>
            <div className={fieldCls("email")}><label htmlFor="am-email">Correo <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label><input id="am-email" className="input" type="email" autoComplete="email" placeholder="tucorreo@ejemplo.com" value={email} onChange={(e) => setEmail(e.target.value)} aria-invalid={!!errors.email || undefined} />{err("email")}</div>
          </div>
          <div className="grid2">
            <div className="field"><label htmlFor="am-date">Fecha deseada <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label><input id="am-date" className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></div>
            <div className="field"><label htmlFor="am-district">Distrito de entrega <span className="muted" style={{ fontWeight: 500 }}>(opcional)</span></label><input id="am-district" className="input" autoComplete="address-level2" placeholder="Ej.: Miraflores" value={district} onChange={(e) => setDistrict(e.target.value)} /></div>
          </div>
          <p className="small muted">La fecha y la entrega se confirman por WhatsApp.</p>
        </section>
      </div>

      <aside className="am-sum am-card stack g4" aria-labelledby="am-sum-t">
        <h2 className="h3" id="am-sum-t">Tu arreglo</h2>
        {!band ? (
          <p className="small muted">Empieza eligiendo una banda.</p>
        ) : (
          <>
            <p className="small muted">{bandObj?.name} · {bandObj ? bandRange(bandObj, money) : ""}</p>
            {est.lines.length ? (
              <ul className="stack g2" style={{ listStyle: "none", margin: 0, padding: 0 }}>
                {est.lines.map((l) => (
                  <li key={l.item.id} className="row between g3 small">
                    <span>{l.qty} × {l.item.name}{l.item.colorName ? ` · ${l.item.colorName}` : ""}</span>
                    <span>{money(l.amount)}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="small muted">Aún no elegiste flores.</p>
            )}
            <div className="row between g3" style={{ borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <b>Precio estimado</b>
              <b style={{ fontSize: 20 }} aria-live="polite">{money(est.total)}</b>
            </div>
            {fit === "above" && <p className="small" role="status">Tu diseño se pasa del rango de la banda. Puedes enviarlo igual o probar con otra banda.</p>}
            {fit === "below" && <p className="small muted" role="status">Aún estás por debajo del rango de esta banda: puedes sumar flores.</p>}
          </>
        )}
        {sendError && <div className="alert" role="alert"><IconAlert /><span className="small">{sendError}</span></div>}
        <button className="btn block" type="submit" disabled={sending}>{sending ? "Enviando…" : "Enviar mi diseño"}</button>
        <p className="small muted">Es un precio referencial: te confirmamos el precio final por WhatsApp. ¿Dudas? <Link href={CONTACT_ROUTE}>Escríbenos</Link>.</p>
      </aside>
      {band && (
        <div className="am-bar">
          <span className="stack"><span className="small muted">{nFlowers === 1 ? "1 flor" : `${nFlowers} flores`} · estimado</span><b>{money(est.total)}</b></span>
          <a className="btn sm" href="#am-sum-t">Revisar y enviar</a>
        </div>
      )}
    </form>
  );
}
