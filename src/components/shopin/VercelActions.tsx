"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  googleAnalyticsSetup,
  merchantSetup,
  bingSetup,
  searchConsoleSetup,
  searchConsoleSitemap,
  setBrandTelegramToken,
  vercelAction,
  vercelCreateProject,
  vercelLinkProject,
  vercelUnlinkProject,
} from "@/app/app/actions";

type Msg = { ok: boolean; text: string } | null;

function Status({ msg }: { msg: Msg }) {
  if (!msg) return null;
  return (
    <p className={msg.ok ? "a-cap" : "shp-err"} role="status">
      {msg.text}
    </p>
  );
}

const warn = (w: string[]) => (w.length ? ` Ojo: ${w.join(" · ")}` : "");

/** Crear el proyecto de la marca o vincular uno que ya existe. */
export function VercelConnect({ slug }: { slug: string }) {
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const [creating, setCreating] = useState(false);
  const router = useRouter();
  return (
    <div className="stack g3">
      <div className="shp-act">
        <button
          type="button"
          className="a-btn primary"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setCreating(true);
              const r = await vercelCreateProject(slug);
              setCreating(false);
              setMsg(r.ok ? { ok: true, text: `Proyecto «${slug}» creado y desplegando.${warn(r.warnings)}` } : { ok: false, text: r.message });
              if (r.ok) router.refresh();
            })
          }
        >
          {pending && creating ? "Creando…" : `Crear proyecto «${slug}» en Vercel`}
        </button>
      </div>
      <form
        className="shp-ga-form"
        onSubmit={(e) => {
          e.preventDefault();
          start(async () => {
            const r = await vercelLinkProject(slug, name);
            setMsg(r.ok ? { ok: true, text: `Vinculado.${warn(r.warnings)}` } : { ok: false, text: r.message });
            if (r.ok) router.refresh();
          });
        }}
      >
        <div className="a-field">
          <label htmlFor={`vc-name-${slug}`}>O vincula un proyecto que ya existe</label>
          <input id={`vc-name-${slug}`} className="a-input" placeholder="nombre del proyecto en Vercel" value={name} onChange={(e) => setName(e.target.value)} disabled={pending} />
        </div>
        <button type="submit" className="a-btn" disabled={!name.trim() || pending}>
          Vincular
        </button>
      </form>
      <Status msg={msg} />
    </div>
  );
}

const LABEL = { shared: "Enlazar compartidas", domains: "Agregar dominios", env: "Poner variables de la marca", redeploy: "Redeploy" } as const;

/** Botones del proyecto ya vinculado. */
export function VercelButtons({ slug, kinds }: { slug: string; kinds: (keyof typeof LABEL)[] }) {
  const [msg, setMsg] = useState<Msg>(null);
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const router = useRouter();
  return (
    <div className="shp-act">
      {kinds.map((k) => (
        <button
          key={k}
          type="button"
          className="a-btn"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setBusy(k);
              const r = await vercelAction(slug, k);
              setMsg(r.ok ? { ok: true, text: r.text } : { ok: false, text: r.message });
              setBusy(null);
              router.refresh();
            })
          }
        >
          {busy === k ? "Un momento…" : LABEL[k]}
        </button>
      ))}
      <button
        type="button"
        className="a-btn ghost"
        disabled={pending}
        onClick={() =>
          start(async () => {
            const r = await vercelUnlinkProject(slug);
            if (r.ok) router.refresh();
            else setMsg({ ok: false, text: r.message });
          })
        }
      >
        Desvincular
      </button>
      <Status msg={msg} />
    </div>
  );
}

/** Token del bot de Telegram de la marca (se guarda en Vercel, no en Shopin). */
export function TelegramTokenForm({ slug, hasToken }: { slug: string; hasToken: boolean }) {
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
          const r = await setBrandTelegramToken(slug, value);
          setMsg(r.ok ? { ok: true, text: `Listo: @${r.bot}. Se está volviendo a desplegar; luego vincula el grupo en su Admin › Notificaciones.` } : { ok: false, text: r.message });
          if (r.ok) {
            setValue("");
            router.refresh();
          }
        });
      }}
    >
      <div className="a-field">
        <label htmlFor={`tg-${slug}`}>{hasToken ? "Cambiar el token del bot de Telegram" : "Token del bot de Telegram de la marca"}</label>
        <input
          id={`tg-${slug}`}
          className="a-input"
          type="password"
          autoComplete="off"
          placeholder="123456789:AAE… (de @BotFather)"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          disabled={pending}
        />
      </div>
      <button type="submit" className="a-btn" disabled={!value.trim() || pending}>
        {pending ? "Guardando…" : "Guardar en Vercel"}
      </button>
      <Status msg={msg} />
    </form>
  );
}

const G = { ga: googleAnalyticsSetup, gsc: searchConsoleSetup, sitemap: searchConsoleSitemap, merchant: merchantSetup, bing: bingSetup } as const;
const G_LABEL = {
  ga: "Crear Analytics automáticamente",
  gsc: "Verificar Search Console automáticamente",
  sitemap: "Enviar sitemap a Search Console",
  merchant: "Crear Merchant Center automáticamente",
  bing: "Configurar Bing automáticamente",
} as const;

/** Botones de Google que hace Shopin con su cuenta de servicio. */
export function GoogleButton({ slug, kind, label }: { slug: string; kind: keyof typeof G; label?: string }) {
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
            const r = await G[kind](slug);
            setMsg(r.ok ? { ok: true, text: r.text } : { ok: false, text: r.message });
            if (r.ok) router.refresh();
          })
        }
      >
        {pending ? "Un momento…" : (label ?? G_LABEL[kind])}
      </button>
      <Status msg={msg} />
    </div>
  );
}
