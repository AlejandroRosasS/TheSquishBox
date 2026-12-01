"use client";

import { useCallback, useEffect, useState } from "react";
import { useDb } from "./DbContext";
import { useAdmin } from "./AdminContext";
import { HelpLink } from "./HelpLink";

/**
 * «API secret» de Measurement Protocol de Google Analytics (Admin › SEO › Avanzado). Con él, el servidor manda la
 * compra a Analytics cuando el pago queda confirmado. Se guarda al toque (no espera «Publicar») y nunca se vuelve a mostrar.
 */
export function GaSecretSettings({ hasMeasurementId }: { hasMeasurementId: boolean }) {
  const db = useDb();
  const { bundle, toast } = useAdmin();
  const ready = db?.state.phase === "ready";
  const [savedAt, setSavedAt] = useState<string | null | undefined>(undefined);
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!db || db.state.phase !== "ready") return;
    const { data, error: e } = await db.client.rpc("ga_api_secret_set", { tenant_slug: bundle.tenant.slug });
    if (e) {
      setError(/ga_api_secret_set/.test(e.message) ? "Falta aplicar la migración 0021_ga_purchase.sql en la base." : e.message);
      setSavedAt(null);
      return;
    }
    setSavedAt((data as string | null) ?? null);
  }, [db, bundle.tenant.slug]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- leer de la base si el secreto ya está puesto
    void load();
  }, [load]);

  const save = async (secret: string) => {
    if (!db) return;
    setError(null);
    setBusy(true);
    const { error: e } = await db.client.rpc("save_ga_api_secret", { tenant_slug: bundle.tenant.slug, p_secret: secret });
    setBusy(false);
    if (e) return setError(e.message);
    setValue("");
    await load();
    toast(secret ? "Secreto de Analytics guardado" : "Secreto de Analytics borrado");
  };

  return (
    <div className="a-field">
      <div className="a-label-row">
        <label htmlFor="seo-ga-secret">Secreto para contar ventas confirmadas (API secret de Analytics)</label>
        <HelpLink title="Ventas confirmadas en Google Analytics" href="https://analytics.google.com/" hrefLabel="Abrir Google Analytics">
          <p>Con Yape, el pago se confirma después, cuando tu equipo ve la captura y marca «Pago recibido» en Pedidos. Por eso la venta no la puede contar el navegador del cliente: la cuenta la tienda desde el servidor, en el momento en que el pago queda confirmado. Para eso Google pide una clave.</p>
          <ol>
            <li>Entra a Google Analytics › Administrar › Flujos de datos y abre el de tu web.</li>
            <li>Busca «Secretos de la API de Measurement Protocol» y toca «Crear». Ponle un nombre (ej.: «Tienda») y acepta.</li>
            <li>Copia el «Valor del secreto» y pégalo aquí.</li>
          </ol>
          <p>Necesita también el ID de medición (<code>G-…</code>) de arriba, aunque uses Tag Manager. Las ventas aparecen como evento <code>purchase</code> a más tardar un minuto después de confirmar el pago, una sola vez por pedido.</p>
        </HelpLink>
      </div>
      {!db ? (
        <span className="a-cap">Se configura cuando la tienda está conectada a la base.</span>
      ) : !ready || savedAt === undefined ? (
        <span className="a-cap">Cargando…</span>
      ) : (
        <>
          <div className="row g2">
            <input id="seo-ga-secret" className="a-input" type="password" autoComplete="new-password" spellCheck={false} aria-describedby="seo-ga-secret-h" placeholder={savedAt ? "Guardado · escribe uno nuevo solo para cambiarlo" : "Pega aquí el valor del secreto"} value={value} onChange={(e) => setValue(e.target.value.trim())} />
            <button className="a-btn sm" type="button" disabled={busy || !value} onClick={() => void save(value)}>{busy ? "Guardando…" : "Guardar"}</button>
            {savedAt && <button className="a-btn sm ghost" type="button" disabled={busy} onClick={() => void save("")}>Quitar</button>}
          </div>
          {error && <span className="a-err" role="alert">{error}</span>}
          {savedAt && !hasMeasurementId && <span className="a-err">Falta el ID de medición (G-…) de arriba: sin él no se mandan las ventas.</span>}
          <span className="a-cap" id="seo-ga-secret-h">{savedAt ? "Puesto: las ventas con pago confirmado se cuentan en Analytics." : "Vacío = Analytics no cuenta ventas (sí visitas, productos vistos y carritos)."} Se guarda al tocar «Guardar», sin publicar. No se vuelve a mostrar.</span>
        </>
      )}
    </div>
  );
}
