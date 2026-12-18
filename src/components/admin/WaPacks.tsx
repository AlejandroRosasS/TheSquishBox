"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { soles } from "@/lib/plans";
import { exitFee } from "@/lib/ai/config";
import { WA_MODE_LABEL, waLeft, waPackPrice, type WaMode, type WaPackId } from "@/lib/whatsapp/config";
import type { WaState } from "@/lib/whatsapp/server";
import type { Role } from "@/lib/team/roles";
import { waBuyAction, waCancelAction, waChangePackAction, waExitAction, waOverageAction, waStateAction } from "@/app/admin/wa-actions";

const fmt = (ymd: string | null) => (ymd ? ymd.split("-").reverse().join("/") : "");
type RunFn = (key: string, fn: () => Promise<{ ok: boolean; message: string }>) => Promise<void>;

/**
 * Admin › Notificaciones › WhatsApp: paquete de avisos. WhatsApp nunca viene incluido en un plan: se compra aparte,
 * con la tarjeta guardada, en cualquier plan. Avisa al padre si la marca puede usar WhatsApp (paquete activo).
 */
export function WaPacks({ onUsable }: { onUsable: (usable: boolean, reason: string) => void }) {
  const [state, setState] = useState<WaState | null>(null);
  const [role, setRole] = useState<Role>("staff");
  const [err, setErr] = useState<string | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [mode, setMode] = useState<WaMode>("annual");

  const load = useCallback(async () => {
    const r = await waStateAction().catch(() => null);
    if (!r) return setErr("No se pudo leer tu paquete de WhatsApp.");
    if (!r.ok) return setErr(r.message);
    setState(r.state);
    setRole(r.role);
    setErr(null);
    const s = r.state.status;
    onUsable(
      r.state.ready && s.active,
      !r.state.ready || (!r.state.config.enabled && !s.orderId)
        ? "Los avisos por WhatsApp estarán disponibles pronto."
        : s.paused
          ? "Tu paquete de WhatsApp está en pausa por falta de pago."
          : "Para avisar por WhatsApp primero elige un paquete.",
    );
  }, [onUsable]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- leer el paquete desde el servidor al abrir
    void load();
  }, [load]);

  const run: RunFn = async (key, fn) => {
    setBusy(key);
    setMsg(null);
    try {
      const r = await fn();
      setMsg({ ok: r.ok, text: r.message });
      if (r.ok) await load();
    } catch {
      setMsg({ ok: false, text: "No pudimos completar la acción. Inténtalo de nuevo." });
    } finally {
      setBusy(null);
    }
  };

  if (err) return <p className="a-cap" role="alert">{err}</p>;
  if (!state) return <p className="a-cap" role="status">Revisando tu paquete de WhatsApp…</p>;
  const owner = role === "owner";
  const { config, status: s } = state;
  const note = msg && <p className={msg.ok ? "a-banner info" : "a-banner err"} role="status">{msg.text}</p>;

  if (!state.ready || (!config.enabled && !s.orderId)) {
    return <p className="a-cap">Los avisos por WhatsApp se venden aparte, en cualquier plan, y estarán disponibles pronto. Mientras tanto, Telegram y correo avisan sin costo extra.</p>;
  }

  if (!s.orderId) {
    return (
      <div className="stack g3" id="whatsapp-packs">
        {note}
        <div className="a-card-h wrap-row">
          <b>Elige tu paquete de avisos</b>
          <div className="a-seg" role="group" aria-label="Modalidad">
            {(["annual", "monthly"] as const).map((m) => (
              <button key={m} type="button" className={mode === m ? "on" : ""} aria-pressed={mode === m} onClick={() => setMode(m)}>{WA_MODE_LABEL[m]}</button>
            ))}
          </div>
        </div>
        <p className="a-cap">
          WhatsApp no viene incluido en ningún plan: se paga aparte porque cada mensaje tiene costo. Un aviso es un mensaje a un celular (si avisas a 2 personas, son 2 avisos). Telegram y correo siguen avisando igual.
          {mode === "annual"
            ? ` Anual: pagas cada mes durante ${config.commitmentMonths} meses y se renueva solo. Si sales antes, se cobran ${config.exitMonths} cuotas.`
            : " Mes a mes: se renueva solo cada mes y lo cancelas cuando quieras."}
        </p>
        <ul className="plan-cards">
          {config.packs.map((p) => {
            const price = waPackPrice(p, mode);
            return (
              <li key={p.id} className="plan-card">
                <b>Paquete {p.name}</b>
                <span className="a-h2">{soles(price)} <span className="a-cap">al mes</span></span>
                <span className="a-cap">{p.messages.toLocaleString("es-PE")} avisos al mes · {soles(price / p.messages)} por aviso</span>
                {mode === "annual" && <span className="a-cap">Mes a mes costaría {soles(p.monthly)}.</span>}
                {owner ? (
                  state.hasCard ? (
                    <button type="button" className="a-btn primary" disabled={busy !== null} onClick={() => run(`buy-${p.id}`, () => waBuyAction(p.id, mode))}>
                      {busy === `buy-${p.id}` ? "Cobrando…" : `Contratar por ${soles(price)}`}
                    </button>
                  ) : (
                    <Link className="a-btn" href="/admin/ajustes">Agrega una tarjeta para contratar</Link>
                  )
                ) : null}
              </li>
            );
          })}
        </ul>
        <p className="a-cap">
          Si se acaban tus avisos, eliges si WhatsApp para hasta el próximo mes o sigue con exceso: {soles(config.overagePrice)} por cada {config.overageBlock} avisos, con un tope que tú pones. Precios con IGV.
          {!owner && " Solo el Dueño de la tienda puede contratarlo."}
        </p>
      </div>
    );
  }

  return (
    <div className="stack g3" id="whatsapp-packs">
      {note}
      <Subscription state={state} owner={owner} busy={busy} run={run} />
    </div>
  );
}

function Subscription({ state, owner, busy, run }: { state: WaState; owner: boolean; busy: string | null; run: RunFn }) {
  const { config, status: s } = state;
  const pack = config.packs.find((p) => p.id === s.pack);
  const left = waLeft(s);
  const pct = s.messages ? Math.min(100, Math.round((s.used / s.messages) * 100)) : 0;
  const [packTo, setPackTo] = useState<WaPackId>(s.pack ?? "s");
  const [ovMode, setOvMode] = useState(s.overageMode);
  const [cap, setCap] = useState(String(s.overageCap || config.defaultOverageCap));
  const inCommitment = s.mode === "annual" && Boolean(s.commitmentEnd) && (s.paidUntil ?? "") < (s.commitmentEnd ?? "");
  const fee = exitFee({ price: s.price, exitMonths: config.exitMonths, paidUntil: s.paidUntil, commitmentEnd: s.commitmentEnd });
  return (
    <>
      <div className="row g2 wrap-row" style={{ justifyContent: "space-between" }}>
        <b>Paquete {pack?.name ?? ""}</b>
        <span className={`st ${s.paused ? "pend" : s.cancelAtEnd ? "cancelado" : "listo"}`}>{s.paused ? "En pausa" : s.cancelAtEnd ? "No se renovará" : "Activo"}</span>
      </div>
      <ul className="plan-meters">
        <li className={`plan-meter ${s.used >= s.messages ? "over" : pct >= 80 ? "near" : ""}`}>
          <span className="plan-meter-l">Avisos de este mes</span>
          <span className="plan-bar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
          <span className="a-cap">Usaste {s.used} de {s.messages}{s.overageMessages ? ` (+${s.overageMessages} de exceso permitido)` : ""}. Te quedan {left}. Se renuevan el {fmt(s.paidUntil) || "próximo mes"}.</span>
        </li>
      </ul>
      {left === 0 && <p className="a-banner warn" role="status">Se acabaron tus avisos de este mes: WhatsApp está en pausa hasta que se renueve. Telegram y correo siguen avisando.</p>}
      <p className="a-cap">
        {s.included
          ? "Lo tienes sin costo (piloto de Shopin)."
          : `${WA_MODE_LABEL[s.mode ?? "monthly"]} · ${soles(s.price)} al mes. ${s.cancelAtEnd ? `Sigue activo hasta el ${fmt(s.paidUntil)} y no se vuelve a cobrar.` : `Próximo cobro: ${fmt(s.paidUntil)}.`}${s.mode === "annual" && s.commitmentEnd ? ` Compromiso hasta el ${fmt(s.commitmentEnd)}; luego se renueva solo.` : ""}`}
      </p>
      {owner && !s.included && (
        <details>
          <summary className="a-cap" style={{ cursor: "pointer", minHeight: 44, display: "flex", alignItems: "center" }}>Cambiar paquete, exceso o cancelar</summary>
          <div className="stack g3" style={{ marginTop: 12 }}>
            <div className="a-field">
              <label htmlFor="wa-pack">Paquete</label>
              <div className="row g2 wrap-row">
                <select id="wa-pack" className="a-select" style={{ maxWidth: 320 }} value={packTo} onChange={(e) => setPackTo(e.target.value as WaPackId)}>
                  {config.packs.map((p) => <option key={p.id} value={p.id}>{p.name}: {p.messages} avisos, {soles(waPackPrice(p, s.mode ?? "monthly"))} al mes</option>)}
                </select>
                <button type="button" className="a-btn" disabled={busy !== null || packTo === s.pack} onClick={() => run("pack", () => waChangePackAction(packTo))}>Cambiar</button>
              </div>
              <span className="a-cap">Subir cobra hoy la diferencia por los días que faltan. Bajar aplica desde el próximo cobro{s.mode === "annual" ? " (en el anual, al terminar el compromiso)" : ""}.</span>
            </div>
            <fieldset className="a-field" style={{ border: 0, padding: 0 }}>
              <legend className="a-field-legend">Cuando se acaben los avisos</legend>
              <label className="row g2" style={{ minHeight: 44 }}><input type="radio" name="wa-ov" checked={ovMode === "pause"} onChange={() => setOvMode("pause")} /> Parar WhatsApp hasta el próximo mes</label>
              <label className="row g2" style={{ minHeight: 44 }}><input type="radio" name="wa-ov" checked={ovMode === "continue"} onChange={() => setOvMode("continue")} /> Seguir con exceso ({soles(config.overagePrice)} por {config.overageBlock} avisos)</label>
              {ovMode === "continue" && (
                <label className="a-field" style={{ maxWidth: 240 }}>
                  <span>Tope al mes (S/)</span>
                  <input className="a-input" inputMode="decimal" value={cap} onChange={(e) => setCap(e.target.value)} />
                </label>
              )}
              <div><button type="button" className="a-btn" disabled={busy !== null} onClick={() => run("ov", () => waOverageAction(ovMode, Number(cap.replace(",", "."))))}>Guardar</button></div>
              <span className="a-cap">El exceso se suma a tu próximo cobro y nunca pasa de tu tope.</span>
            </fieldset>
            <div className="stack g2">
              {s.cancelAtEnd ? (
                <div><button type="button" className="a-btn" disabled={busy !== null} onClick={() => run("cancel", () => waCancelAction(false))}>Seguir renovando</button></div>
              ) : inCommitment ? (
                <>
                  <span className="a-cap">Tu plan anual va hasta el {fmt(s.commitmentEnd)}. Para salir antes se cobran {fee.months} cuotas ({soles(fee.amount)}) y sigues con WhatsApp hasta el {fmt(s.paidUntil)}.</span>
                  <div><button type="button" className="a-btn ghost" disabled={busy !== null} onClick={() => { if (window.confirm(`¿Salir del plan anual de WhatsApp? Se cobran ${soles(fee.amount)} hoy.`)) void run("exit", waExitAction); }}>Salir del plan anual</button></div>
                </>
              ) : (
                <div><button type="button" className="a-btn ghost" disabled={busy !== null} onClick={() => run("cancel", () => waCancelAction(true))}>Cancelar la renovación</button></div>
              )}
            </div>
          </div>
        </details>
      )}
    </>
  );
}
