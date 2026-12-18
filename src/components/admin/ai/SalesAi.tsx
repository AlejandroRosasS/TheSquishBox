"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { aiPushAction, aiSalesAction, businessNumbersAction } from "@/app/admin/ai-actions";
import { PUSH_DECISION, type PushAdvice, type SalesInsight } from "@/lib/ai/config";
import type { FreeNumbers, ProductStat } from "@/lib/ai/metrics";
import { money } from "@/lib/admin/format";
import { AiBuyDialog } from "../AiBuyDialog";
import { useAiCall, useAiVisible } from "./useAiCall";
import { openAsk } from "./AskPanel";
import { AiTip } from "./AiTip";

/**
 * Ventas y márgenes: números gratis por producto (sell-through, días de stock y margen, todos los planes) y los botones
 * «✦ Explícame mis ventas» y «✦ Qué empujar y qué reponer» del Asesor IA.
 */

const pctText = (n: number | null) => (n == null ? "—" : `${n.toLocaleString("es-PE", { maximumFractionDigits: 1 })}%`);
const change = (a: number, b: number) => (b > 0 ? Math.round(((a - b) / b) * 100) : null);

export function useFreeNumbers() {
  const [nums, setNums] = useState<FreeNumbers | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    let alive = true;
    businessNumbersAction()
      .then((r) => {
        if (!alive) return;
        if (r.ok) setNums(r.data);
        else setErr(r.message);
      })
      .catch(() => alive && setErr("No pudimos calcular los números ahora."));
    return () => { alive = false; };
  }, []);
  return { nums, err };
}

export function SalesAi() {
  const { nums, err } = useFreeNumbers();
  const [all, setAll] = useState(false);
  const { busy: sBusy, err: sErr, ref: sRef, call: sCall } = useAiCall();
  const { busy: pBusy, err: pErr, ref: pRef, call: pCall } = useAiCall();
  const [insight, setInsight] = useState<SalesInsight | null>(null);
  const [advice, setAdvice] = useState<PushAdvice | null>(null);
  const ai = useAiVisible()?.show ?? false;

  if (err) return <p className="a-cap" role="status">{err}</p>;
  if (!nums) return <section className="a-card"><p className="a-cap">Calculando tus números…</p></section>;
  const withSales = nums.products.filter((p) => p.units90 > 0 || (p.stock ?? 0) > 0);
  const shown = all ? withSales : withSales.slice(0, 8);
  const d = change(nums.month.revenue, nums.prevMonth.revenue);
  const pname = (id: string) => nums.products.find((p) => p.id === id)?.name ?? id;

  return (
    <section className="a-card stack g4" aria-labelledby="v-ai">
      <div className="a-card-h">
        <div className="stack g1">
          <h2 className="a-h2" id="v-ai">Tus números de los últimos 30 días</h2>
          <p className="a-cap">
            Vendiste {money(nums.month.revenue)} en {nums.month.orders} {nums.month.orders === 1 ? "venta" : "ventas"}
            {d != null ? ` (${d >= 0 ? "+" : ""}${d}% contra los 30 días anteriores)` : ""}
            {nums.month.ticket != null ? ` · ticket promedio ${money(nums.month.ticket)}` : ""}.
          </p>
        </div>
        {ai && <div className="row g2 wrap-row">
          <button type="button" className="a-btn sm ai-btn" disabled={sBusy} onClick={async () => { const r = await sCall(aiSalesAction); if (r?.ok && r.data) setInsight(r.data); }}>{sBusy ? "Revisando…" : "✦ Explícame mis ventas"}</button>
          <button type="button" className="a-btn sm ai-btn" disabled={pBusy} onClick={async () => { const r = await pCall(aiPushAction); if (r?.ok && r.data) setAdvice(r.data); }}>{pBusy ? "Revisando…" : "✦ Qué empujar y qué reponer"}</button>
        </div>}
      </div>
      {sErr && <p className="a-err" role="status">{sErr}</p>}
      {pErr && <p className="a-err" role="status">{pErr}</p>}

      {insight && (
        <div className="seo-ai stack g3" role="region" aria-label="Tus ventas, según tu Asesor IA">
          <b>{insight.headline}</b>
          <div className="a-cols even">
            {insight.up.length > 0 && <div className="stack g1"><span className="a-label">Lo que subió</span><ul className="ai-steps">{insight.up.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
            {insight.down.length > 0 && <div className="stack g1"><span className="a-label">Lo que bajó</span><ul className="ai-steps">{insight.down.map((x, i) => <li key={i}>{x}</li>)}</ul></div>}
          </div>
          <p className="a-cap">{insight.why}</p>
          <ol className="ai-steps">{insight.todo.map((t, i) => <li key={i}><b>{t.title}.</b> {t.why}</li>)}</ol>
          <div><button type="button" className="a-btn sm ghost" onClick={() => openAsk("¿Qué más debería saber de mis ventas de este mes?")}>✦ Seguir preguntando</button></div>
        </div>
      )}

      {advice && (
        <div className="seo-ai stack g3" role="region" aria-label="Qué empujar y qué reponer, según tu Asesor IA">
          <b>{advice.headline}</b>
          <ul className="ai-dx-list">
            {advice.items.map((it, i) => {
              const v = PUSH_DECISION[it.decision];
              return (
                <li key={i} className={v.st}>
                  <span className={`st ${v.st}`}>{v.label}</span>
                  <b>{pname(it.product)}</b>
                  <span className="a-cap">{it.why}</span>
                  <span>{it.action}</span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {withSales.length > 0 ? (
        <div className="biz-scroll">
          <table className="biz-table">
            <caption className="sr-only">Sell-through, stock y margen por producto</caption>
            <thead>
              <tr>
                <th scope="col">Producto</th>
                <th scope="col" className="n">Vendidas 30 días</th>
                <th scope="col" className="n" title="Vendido ÷ (vendido + stock)">Sell-through 30 días</th>
                <th scope="col" className="n">Stock</th>
                <th scope="col" className="n">Te alcanza</th>
                <th scope="col" className="n">Margen 90 días</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => <Row key={p.id} p={p} />)}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="a-cap">Todavía no hay ventas en los últimos 90 días.</p>
      )}
      <div className="row between g2 wrap-row">
        <p className="a-cap" style={{ margin: 0 }}>
          <b>Sell-through</b> = qué parte de lo que tenías se vendió: vendido ÷ (vendido + stock). Alto con poco stock = reponer; bajo con mucho stock = empujar o liquidar.
          {!nums.hasCosts && <> Para ver el margen, <Link href="/admin/productos">carga el costo de tus productos</Link>.</>}
        </p>
        {withSales.length > 8 && <button type="button" className="a-btn sm ghost" onClick={() => setAll((v) => !v)}>{all ? "Ver menos" : `Ver los ${withSales.length}`}</button>}
      </div>
      {nums.products.length > 0 && <PriceWhatIf products={nums.products.map((p) => ({ id: p.id, name: p.name }))} />}
      <AiBuyDialog ref={sRef} what="Tu Asesor IA te explica qué subió, qué bajó y por qué (temporada, campañas, un producto, Google) comparando con el mes anterior y el año pasado, y te dice las 3 cosas que conviene hacer." />
      <AiBuyDialog ref={pRef} what="Tu Asesor IA revisa el sell-through, el stock y el margen de cada producto y te dice qué reponer, qué empujar, a qué subirle el precio y qué liquidar, con la acción de esta semana." />
    </section>
  );
}

function Row({ p }: { p: ProductStat }) {
  return (
    <tr>
      <td>{p.name}{p.status === "sold_out" ? <span className="a-cap"> · agotado</span> : null}</td>
      <td className="n">{p.units30}</td>
      <td className="n">
        {p.sellThrough30 == null ? "—" : (
          <span className="stack g1" style={{ alignItems: "flex-end" }}>
            {pctText(p.sellThrough30)}
            <span className="biz-meter" style={{ width: 70 }} aria-hidden="true"><span style={{ width: `${Math.min(100, p.sellThrough30)}%` }} /></span>
          </span>
        )}
      </td>
      <td className="n">{p.stock == null ? "Sin contar" : p.stock}</td>
      <td className="n">{p.daysLeft == null ? "—" : p.daysLeft > 365 ? "+1 año" : `${p.daysLeft} días`}</td>
      <td className="n">{p.marginPct == null ? "—" : `${pctText(p.marginPct)} · ${money(p.margin90 ?? 0)}`}</td>
    </tr>
  );
}

/** «¿Y si cambio el precio?»: el dueño elige un producto (y si quiere, el precio que piensa) y el asesor simula. */
function PriceWhatIf({ products }: { products: { id: string; name: string }[] }) {
  const [id, setId] = useState(products[0]?.id ?? "");
  const [price, setPrice] = useState("");
  const vis = useAiVisible();
  if (!vis?.show) return null;
  return (
    <div className="stack g2">
      <div className="row g2 wrap-row" style={{ alignItems: "flex-end" }}>
        <div className="a-field"><label htmlFor="wi-p">¿Y si cambio el precio de…?</label><select id="wi-p" className="a-select" value={id} onChange={(e) => setId(e.target.value)}>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
        <div className="a-field" style={{ maxWidth: 160 }}><label htmlFor="wi-n">Precio nuevo <span className="a-cap">(opcional)</span></label><div className="a-prefix"><span>S/</span><input id="wi-n" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} placeholder="0.00" /></div></div>
      </div>
      <AiTip key={id} kind="price" label="Simular el cambio de precio" busyLabel="Simulando…" input={() => ({ ref: id, text: price.trim() ? `S/ ${price.trim()}` : undefined })} what="Tu Asesor IA simula subir o bajar el precio de un producto: cuántas unidades tendrías que vender para ganar lo mismo, tu margen por unidad y qué te conviene." />
    </div>
  );
}
