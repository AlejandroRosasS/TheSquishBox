"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveLinksSecrets, saveLinksSettings } from "@/app/app/actions";
import type { LinksSettings } from "@/lib/seo/links";

const FIELDS: { key: keyof LinksSettings; label: string; help: string }[] = [
  { key: "includedPerMonth", label: "Mediciones incluidas al mes", help: "La automática mensual cuenta como una." },
  { key: "overagePen", label: "Tarifa por medición extra (S/, IGV incluido)", help: "Se suma al próximo cobro del plan. En marcas con plan gratis no se cobra." },
  { key: "capUsd", label: "Tope de gasto por marca al mes (US$)", help: "Al llegar, no se mide más ese mes, ni con tarifa." },
  { key: "usdPerCheck", label: "Costo estimado de una medición (US$)", help: "Solo para el tope; el costo real sale de DataForSEO (~US$ 0.05)." },
];

/**
 * Shopin › Planes › Enlaces: llaves de Bing Webmaster y DataForSEO, y reglas de cobro de DataForSEO
 * (incluidas, exceso, tope). Las llaves se guardan en platform_secrets: solo el servidor las lee.
 */
export function LinksSettingsEditor({ settings, has, canEdit }: { settings: LinksSettings; has: { bing: boolean; dataforseo: boolean }; canEdit: boolean }) {
  const [f, setF] = useState(() => Object.fromEntries(FIELDS.map((x) => [x.key, String(settings[x.key])])) as Record<string, string>);
  const [keys, setKeys] = useState({ bingKey: "", dfsLogin: "", dfsPassword: "" });
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const dis = !canEdit || pending;
  const save = () =>
    start(async () => {
      setMsg(null);
      const a = await saveLinksSettings(f);
      const b = keys.bingKey || keys.dfsLogin || keys.dfsPassword ? await saveLinksSecrets(keys) : { ok: true as const };
      const err = !a.ok ? a.message : !b.ok ? b.message : null;
      setMsg(err ? { ok: false, text: err } : { ok: true, text: "Guardado." });
      if (!err) setKeys({ bingKey: "", dfsLogin: "", dfsPassword: "" });
      router.refresh();
    });
  return (
    <section className="a-card stack g3" aria-labelledby="links-h">
      <h2 className="a-label" id="links-h">Inteligencia SEO · Enlaces (autoridad)</h2>
      <p className="a-cap">
        Free ve el checklist «Fuera de tu web». Pro ve la referencia gratis de Bing. Deluxe ve DataForSEO si lo activas en la Ficha de la marca:
        una medición automática al mes y las que pida la marca. Qué plan ve qué se elige arriba, en «Enlaces hacia la tienda».
      </p>
      <div className="row g3 wrap-row">
        {FIELDS.map((x) => (
          <div key={x.key} className="a-field" style={{ flex: "1 1 220px" }}>
            <label htmlFor={`links-${x.key}`}>{x.label}</label>
            <input id={`links-${x.key}`} className="a-input" inputMode="decimal" value={f[x.key]} disabled={dis} onChange={(e) => setF((v) => ({ ...v, [x.key]: e.target.value }))} />
            <span className="a-cap">{x.help}</span>
          </div>
        ))}
      </div>
      <div className="row g3 wrap-row">
        <div className="a-field" style={{ flex: "1 1 260px" }}>
          <label htmlFor="links-bing">Llave de API de Bing Webmaster {has.bing ? "(puesta)" : "(falta)"}</label>
          <input id="links-bing" className="a-input" type="password" autoComplete="off" placeholder={has.bing ? "Escribe solo para cambiarla" : "bing.com/webmasters › Configuración › Acceso a la API"} value={keys.bingKey} disabled={dis} onChange={(e) => setKeys((v) => ({ ...v, bingKey: e.target.value }))} />
        </div>
        <div className="a-field" style={{ flex: "1 1 220px" }}>
          <label htmlFor="links-dfs-login">Login de DataForSEO {has.dataforseo ? "(puesto)" : "(falta)"}</label>
          <input id="links-dfs-login" className="a-input" autoComplete="off" placeholder="Correo de la API" value={keys.dfsLogin} disabled={dis} onChange={(e) => setKeys((v) => ({ ...v, dfsLogin: e.target.value }))} />
        </div>
        <div className="a-field" style={{ flex: "1 1 220px" }}>
          <label htmlFor="links-dfs-pass">Password de la API de DataForSEO</label>
          <input id="links-dfs-pass" className="a-input" type="password" autoComplete="off" placeholder="app.dataforseo.com › API Access" value={keys.dfsPassword} disabled={dis} onChange={(e) => setKeys((v) => ({ ...v, dfsPassword: e.target.value }))} />
        </div>
      </div>
      {canEdit && (
        <div className="row g2 wrap-row">
          <button type="button" className="a-btn primary" disabled={dis} onClick={save}>{pending ? "Guardando…" : "Guardar enlaces"}</button>
          {msg && <span className={msg.ok ? "a-cap" : "shp-err"} role="status">{msg.text}</span>}
        </div>
      )}
    </section>
  );
}
