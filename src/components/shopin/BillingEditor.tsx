"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { saveBilling, saveCulqiKeys, saveHubCurrencies } from "@/app/app/actions";

/** Shopin › Cobros: llaves de Culqi de la empresa + interruptor general, gracia y reintentos. */
export function BillingEditor({ enabled, graceDays, retryDays, keyMode, canEdit, hubUsd }: { enabled: boolean; graceDays: number; retryDays: number[]; keyMode: "test" | "live" | null; canEdit: boolean; hubUsd: boolean }) {
  const [on, setOn] = useState(enabled);
  const [usd, setUsd] = useState(hubUsd);
  const [grace, setGrace] = useState(String(graceDays));
  const [retry, setRetry] = useState(retryDays.join(", "));
  const [pk, setPk] = useState("");
  const [sk, setSk] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  const act = (fn: () => Promise<{ ok: true } | { ok: false; message: string }>, okText: string) => {
    setMsg(null);
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? { ok: true, text: okText } : { ok: false, text: r.message });
      if (r.ok) router.refresh();
    });
  };

  return (
    <div className="stack g3">
      <section className="a-card stack g3">
        <h2 className="a-label">Cuenta Culqi de la empresa</h2>
        <p className="a-sub">
          {keyMode ? `Llaves guardadas (${keyMode === "live" ? "producción" : "modo prueba"}).` : "Todavía no hay llaves."} Es la cuenta que cobra los planes a las marcas, aparte de las cuentas Culqi de cada marca. La llave secreta nunca se muestra.
        </p>
        {canEdit && (
          <form className="stack g2" onSubmit={(e) => { e.preventDefault(); act(() => saveCulqiKeys(pk, sk), "Llaves guardadas y probadas con Culqi."); setSk(""); }}>
            <div className="a-field">
              <label htmlFor="bk-pk">Llave pública</label>
              <input id="bk-pk" className="a-input" value={pk} onChange={(e) => setPk(e.target.value)} placeholder="pk_test_…" autoComplete="off" />
            </div>
            <div className="a-field">
              <label htmlFor="bk-sk">Llave secreta</label>
              <input id="bk-sk" className="a-input" type="password" value={sk} onChange={(e) => setSk(e.target.value)} placeholder="sk_test_…" autoComplete="off" />
            </div>
            <div><button className="a-btn" type="submit" disabled={pending || !pk || !sk}>{keyMode ? "Reemplazar llaves" : "Guardar llaves"}</button></div>
          </form>
        )}
      </section>

      <section className="a-card stack g3">
        <h2 className="a-label">Cobro automático</h2>
        <form className="stack g2" onSubmit={(e) => { e.preventDefault(); act(() => saveBilling({ enabled: on, graceDays: grace, retryDays: retry }), on ? "Cobro prendido: las marcas ya pueden cambiar de plan con tarjeta." : "Guardado."); }}>
          <label className="row g2">
            <input type="checkbox" checked={on} onChange={(e) => setOn(e.target.checked)} disabled={!canEdit} />
            <span><b>Prendido</b> · las marcas ven «Pasar a…» en Ajustes › Suscripción y la revisión diaria renueva los planes vencidos.</span>
          </label>
          <div className="row g2 wrap-row">
            <div className="a-field" style={{ flex: "1 1 160px" }}>
              <label htmlFor="bk-grace">Días de gracia si el cobro falla</label>
              <input id="bk-grace" className="a-input" inputMode="numeric" value={grace} onChange={(e) => setGrace(e.target.value)} disabled={!canEdit} />
            </div>
            <div className="a-field" style={{ flex: "1 1 220px" }}>
              <label htmlFor="bk-retry">Reintentar el cobro en los días</label>
              <input id="bk-retry" className="a-input" value={retry} onChange={(e) => setRetry(e.target.value)} disabled={!canEdit} />
            </div>
          </div>
          <p className="a-cap">Al terminar la gracia sin pago, la marca vuelve a las reglas de Free (la tienda y los pedidos nunca se cortan). Las marcas «gratis» nunca se cobran.</p>
          {canEdit && <div><button className="a-btn primary" type="submit" disabled={pending}>Guardar</button></div>}
        </form>
      </section>
      <section className="a-card stack g3">
        <h2 className="a-label">Hub de cobros (Qoti y otros productos)</h2>
        <form className="stack g2" onSubmit={(e) => { e.preventDefault(); act(() => saveHubCurrencies(usd), usd ? "Listo: el hub ya acepta cobros en dólares." : "Listo: el hub cobra solo en soles."); }}>
          <p className="a-sub">Los otros productos cobran con esta misma cuenta Culqi y sus comprobantes llegan a Comprobantes. En soles, siempre. Shopin cobra solo en soles.</p>
          <label className="row g2">
            <input type="checkbox" checked={usd} onChange={(e) => setUsd(e.target.checked)} disabled={!canEdit} />
            <span><b>También en dólares</b> · prende esto solo cuando Culqi haya habilitado dólares en la cuenta de la empresa. Si no, Culqi rechaza esos cobros.</span>
          </label>
          {canEdit && <div><button className="a-btn" type="submit" disabled={pending}>Guardar monedas</button></div>}
        </form>
      </section>
      {msg && <p className={msg.ok ? "a-note" : "shp-err"} role="status">{msg.text}</p>}
    </div>
  );
}
