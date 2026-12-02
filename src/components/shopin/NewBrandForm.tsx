"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createBrand } from "@/app/shopin/actions";

const slugify = (s: string) =>
  s
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/^the\s+/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 31);

/** Formulario de «Nueva marca». Al crearla, lleva a su ficha. */
export function NewBrandForm() {
  const [f, setF] = useState({ name: "", slug: "", baseDomain: "", instagram: "", whatsapp: "", tagline: "", primary: "#2F3A33", accent: "#B08A4E" });
  const [slugTouched, setSlugTouched] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => {
    const v = e.target.value;
    setF((p) => ({ ...p, [k]: v, ...(k === "name" && !slugTouched ? { slug: slugify(v) } : {}) }));
  };

  return (
    <form
      className="shp-new"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await createBrand(f);
          if (!r.ok) return setError(r.message);
          const q = r.cron ? "?creada=1" : r.cronError ? `?creada=1&cron=${encodeURIComponent(r.cronError)}` : "?creada=1";
          router.push(`/shopin/m/${r.slug}${q}`);
        });
      }}
    >
      <div className="a-field">
        <label htmlFor="nb-name">Nombre de la marca</label>
        <input id="nb-name" className="a-input" required maxLength={60} value={f.name} onChange={set("name")} placeholder="Ej.: The Bloom Studio" />
      </div>
      <div className="a-field">
        <label htmlFor="nb-slug">Identificador</label>
        <input
          id="nb-slug"
          className="a-input"
          required
          pattern="[a-z][a-z0-9\-]{1,30}"
          value={f.slug}
          onChange={(e) => {
            setSlugTouched(true);
            set("slug")(e);
          }}
          aria-describedby="nb-slug-help"
        />
        <span id="nb-slug-help" className="a-cap">
          Va en la variable <code>TENANT</code> de Vercel. Minúsculas, sin espacios. No se puede cambiar después.
        </span>
      </div>
      <div className="a-field">
        <label htmlFor="nb-domain">Dominio</label>
        <input id="nb-domain" className="a-input" inputMode="url" autoComplete="off" value={f.baseDomain} onChange={set("baseDomain")} placeholder="marca.com" aria-describedby="nb-domain-help" />
        <span id="nb-domain-help" className="a-cap">Sin www. La demo será demo.marca.com y la tienda www.marca.com. Si aún no lo tiene, déjalo vacío.</span>
      </div>
      <div className="a-field">
        <label htmlFor="nb-ig">Usuario de Instagram</label>
        <input id="nb-ig" className="a-input" autoComplete="off" value={f.instagram} onChange={set("instagram")} placeholder="marca.pe" />
      </div>
      <div className="a-field">
        <label htmlFor="nb-wa">WhatsApp de contacto</label>
        <input id="nb-wa" className="a-input" inputMode="tel" value={f.whatsapp} onChange={set("whatsapp")} placeholder="967 746 145" />
      </div>
      <div className="a-field">
        <label htmlFor="nb-tag">Lema</label>
        <input id="nb-tag" className="a-input" maxLength={80} value={f.tagline} onChange={set("tagline")} placeholder="Ej.: Arreglos florales permanentes" />
      </div>
      <div className="shp-new-colors">
        <div className="a-field">
          <label htmlFor="nb-primary">Color principal</label>
          <input id="nb-primary" type="color" className="shp-color" value={f.primary} onChange={set("primary")} />
        </div>
        <div className="a-field">
          <label htmlFor="nb-accent">Color de acento</label>
          <input id="nb-accent" type="color" className="shp-color" value={f.accent} onChange={set("accent")} />
        </div>
        <p className="a-cap">Logo, fotos, tipografías y el resto de colores se cambian en Admin › Apariencia de la marca.</p>
      </div>
      {error && (
        <p className="shp-err" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="a-btn primary" disabled={pending}>
        {pending ? "Creando…" : "Crear marca"}
      </button>
    </form>
  );
}
