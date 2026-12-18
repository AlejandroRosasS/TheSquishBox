"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { findBrandPlace, goLive, markDemoBrand, markLaunchStep, resetTestOrders, revealCronSecret, setAlertCron, setBaseDomain, setBrandReviewPlace } from "@/app/app/actions";
import type { PlaceHit } from "@/lib/shopin/places";

type Msg = { ok: boolean; text: string } | null;

function Status({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p className={msg.ok ? "a-cap" : "shp-err"} role="status">
      {msg.text}
    </p>
  );
}

/** Dominio base de la marca (marca.com). */
export function BaseDomainForm({ slug }: { slug: string }) {
  const [value, setValue] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <form
      className="shp-ga-form"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = await setBaseDomain(slug, value);
          setMsg(r.ok ? { ok: true, text: "Guardado." } : { ok: false, text: r.message });
          if (r.ok) router.refresh();
        });
      }}
    >
      <div className="a-field">
        <label htmlFor="ln-domain">Dominio de la marca</label>
        <input id="ln-domain" className="a-input" placeholder="marca.com" value={value} onChange={(e) => setValue(e.target.value)} disabled={pending} />
      </div>
      <button type="submit" className="a-btn primary" disabled={!value.trim() || pending}>
        {pending ? "Guardando…" : "Guardar dominio"}
      </button>
      <Status msg={msg} />
    </form>
  );
}

/** Marca la tienda como DEMO de Shopin: vive en una subcarpeta nuestra y se queda en piloto para siempre. */
export function DemoMarkForm({ slug }: { slug: string }) {
  const [url, setUrl] = useState("https://www.prep4sales.com/shopin/demo");
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <details className="shp-env-d">
      <summary>¿Es una tienda demo?</summary>
      <form
        className="shp-confirm"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await markDemoBrand(slug, url, confirm);
            setMsg(r.ok ? { ok: true, text: "Listo: es una marca demo." } : { ok: false, text: r.message });
            if (r.ok) router.refresh();
          });
        }}
      >
        <p className="a-cap">
          Una marca demo es una tienda real en la base de producción, con marca ficticia, para mostrar a clientes y probar cambios. Vive en una subcarpeta
          nuestra, se queda en piloto para siempre y no lleva dominio propio ni pase a producción. No se desmarca desde aquí.
        </p>
        <div className="a-field">
          <label htmlFor="dm-url">Dirección de la demo</label>
          <input id="dm-url" className="a-input" value={url} onChange={(e) => setUrl(e.target.value)} disabled={pending} />
        </div>
        <div className="a-field">
          <label htmlFor="dm-confirm">Escribe «{slug}» para confirmar</label>
          <input id="dm-confirm" className="a-input" value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={pending} autoComplete="off" />
        </div>
        <button type="submit" className="a-btn primary" disabled={pending || confirm.trim() !== slug || !url.trim()}>
          {pending ? "Guardando…" : "Marcar como demo"}
        </button>
        <Status msg={msg} />
      </form>
    </details>
  );
}

/** Crea el cron de avisos (con secreto nuevo) o lo vuelve a apuntar. */
export function CronButton({ slug, host, hasSecret, label }: { slug: string; host: string; hasSecret: boolean; label: string }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="shp-act">
      <button
        type="button"
        className="a-btn"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await setAlertCron(slug, host, !hasSecret);
            setMsg(
              r.ok
                ? { ok: true, text: hasSecret ? "Listo." : r.pushed ? "Listo. El secreto nuevo ya está en Vercel y se está volviendo a desplegar." : "Listo. Pega el CRON_SECRET nuevo en Vercel y haz Redeploy." }
                : { ok: false, text: r.message },
            );
            if (r.ok) router.refresh();
          })
        }
      >
        {pending ? "Creando…" : label}
      </button>
      <Status msg={msg} />
    </div>
  );
}

/** Variables para pegar en el proyecto de Vercel de la marca (Settings › Environment Variables › Import .env). */
export function EnvBlock({ slug, text, hasSecret }: { slug: string; text: string; hasSecret: boolean }) {
  const [shown, setShown] = useState(text);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  return (
    <div className="stack g2">
      <pre className="shp-env" aria-label="Variables para Vercel">
        {shown}
      </pre>
      <div className="shp-act">
        {hasSecret && shown === text && (
          <button
            type="button"
            className="a-btn"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const r = await revealCronSecret(slug);
                if (!r.ok) return setMsg({ ok: false, text: r.message });
                setShown(text.replace(/^CRON_SECRET=.*$/m, `CRON_SECRET=${r.secret}`));
              })
            }
          >
            Mostrar secreto
          </button>
        )}
        <button
          type="button"
          className="a-btn"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(shown);
              setMsg({ ok: true, text: "Copiado." });
            } catch {
              setMsg({ ok: false, text: "No se pudo copiar: selecciona el texto a mano." });
            }
          }}
        >
          Copiar
        </button>
        <Status msg={msg} />
      </div>
    </div>
  );
}

/** Botón que pide escribir el identificador de la marca antes de correr algo que no se deshace. */
export function ConfirmAction({ slug, kind, label, warning }: { slug: string; kind: "reset" | "golive"; label: string; warning: string }) {
  const [open, setOpen] = useState(false);
  const [confirm, setConfirm] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  if (!open)
    return (
      <div className="shp-act">
        <button type="button" className="a-btn" onClick={() => setOpen(true)}>
          {label}
        </button>
        <Status msg={msg} />
      </div>
    );
  const id = `cf-${kind}`;
  return (
    <form
      className="shp-confirm"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          const r = kind === "reset" ? await resetTestOrders(slug, confirm) : await goLive(slug, confirm);
          if (!r.ok) return setMsg({ ok: false, text: r.message });
          setMsg({
            ok: true,
            text:
              "deleted" in r
                ? `Listo: ${r.deleted} pedidos borrados.`
                : r.vercel
                  ? `Listo: la marca usa ${r.host}. Vercel ya tiene STORE_LIVE=1 y se está volviendo a desplegar (2 a 4 minutos).`
                  : `Listo: la marca usa ${r.host}. ${r.vercelError ? `${r.vercelError}. ` : ""}Ahora cambia las variables en Vercel y haz Redeploy.`,
          });
          setOpen(false);
          setConfirm("");
          router.refresh();
        });
      }}
    >
      <p className="a-cap">{warning}</p>
      <div className="a-field">
        <label htmlFor={id}>
          Escribe <strong>{slug}</strong> para confirmar
        </label>
        <input id={id} className="a-input" autoComplete="off" value={confirm} onChange={(e) => setConfirm(e.target.value)} disabled={pending} />
      </div>
      <div className="shp-act">
        <button type="submit" className="a-btn primary" disabled={confirm.trim() !== slug || pending}>
          {pending ? "Un momento…" : label}
        </button>
        <button type="button" className="a-btn" onClick={() => setOpen(false)} disabled={pending}>
          Cancelar
        </button>
      </div>
      <Status msg={msg} />
    </form>
  );
}

/** Vuelve a mirar la base, las páginas y el DNS sin recargar la página. */
export function RecheckButton({ checkedAt }: { checkedAt: string }) {
  const [pending, start] = useTransition();
  const router = useRouter();
  const time = new Date(checkedAt).toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit", timeZone: "America/Lima" });
  return (
    <div className="row g2">
      <span className="a-cap" aria-live="polite">{pending ? "Revisando…" : `Revisado a las ${time}`}</span>
      <button type="button" className="a-btn sm" disabled={pending} onClick={() => start(() => router.refresh())}>
        Volver a revisar
      </button>
    </div>
  );
}

/** «Ya lo hice» para los pasos que Shopin no puede comprobar solo. */
export function MarkStep({ slug, step, done }: { slug: string; step: string; done: boolean }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <span className="shp-mark">
      <button
        type="button"
        className={`a-btn sm ${done ? "ghost" : ""}`}
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await markLaunchStep(slug, step, !done);
            if (r.ok) router.refresh();
            else setMsg({ ok: false, text: r.message });
          })
        }
      >
        {pending ? "Guardando…" : done ? "Desmarcar" : "Ya lo hice"}
      </button>
      <Status msg={msg} />
    </span>
  );
}

/** Reseñas en Google: busca la ficha de la marca en Google Maps y guarda su link de reseñas en Textos › Reseñas. */
export function PlaceSearch({ slug, name, done }: { slug: string; name: string; done: boolean }) {
  const [query, setQuery] = useState(name);
  const [hits, setHits] = useState<PlaceHit[] | null>(null);
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  return (
    <div className="stack g2" style={{ flexBasis: "100%" }}>
      <form
        className="shp-ga-form"
        onSubmit={(e) => {
          e.preventDefault();
          setMsg(null);
          start(async () => {
            const r = await findBrandPlace(slug, query);
            if (r.ok) {
              setHits(r.hits);
              if (!r.hits.length) setMsg({ ok: false, text: "Google no encontró ese negocio. Prueba con el nombre exacto de la ficha y la ciudad, o revisa que el perfil ya esté verificado." });
            } else {
              setHits(null);
              setMsg({ ok: false, text: r.message });
            }
          });
        }}
      >
        <div className="a-field">
          <label htmlFor="ln-place">{done ? "Cambiar la ficha de Google para reseñas" : "Reseñas en Google: busca la ficha de la marca"}</label>
          <input id="ln-place" className="a-input" placeholder="Nombre como sale en Google Maps, ej. Marca Miraflores" value={query} onChange={(e) => setQuery(e.target.value)} disabled={pending} />
        </div>
        <button type="submit" className="a-btn" disabled={query.trim().length < 3 || pending}>
          {pending ? "Buscando…" : "Buscar en Google Maps"}
        </button>
      </form>
      {hits && hits.length > 0 && (
        <ul className="stack g2" style={{ listStyle: "none", margin: 0, padding: 0 }} aria-label="Fichas encontradas en Google Maps">
          {hits.map((h) => (
            <li key={h.id} className="row g3 wrap-row" style={{ alignItems: "center" }}>
              <span className="stack grow">
                <b>{h.name}</b>
                {h.address && <span className="a-cap">{h.address}</span>}
              </span>
              {h.mapsUrl && (
                <a className="a-btn sm ghost" href={h.mapsUrl} target="_blank" rel="noreferrer">
                  Ver en Maps<span className="sr-only"> {h.name} (se abre en otra pestaña)</span>
                </a>
              )}
              <button
                type="button"
                className="a-btn sm primary"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await setBrandReviewPlace(slug, h.id, h.name);
                    setMsg(r.ok ? { ok: true, text: r.text } : { ok: false, text: r.message });
                    if (r.ok) {
                      setHits(null);
                      router.refresh();
                    }
                  })
                }
              >
                Usar esta ficha<span className="sr-only">: {h.name}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <Status msg={msg} />
    </div>
  );
}
