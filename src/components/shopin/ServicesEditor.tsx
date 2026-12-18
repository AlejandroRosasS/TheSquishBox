"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { deleteService, saveService, type ServiceInput } from "@/app/app/service-actions";
import { PLAN_IDS, PLAN_LABEL } from "@/lib/plans";
import { BILLING_LABEL, MAX_OPTIONS, OPPORTUNITY_RULES, SERVICE_BILLINGS, plansText, priceText, type Service } from "@/lib/services";

/** Servicios con pantalla propia (Asesor IA, Diagnóstico, WhatsApp): sus paquetes y precios se editan allá. */
export type SpecialService = { href: string; place: string; onSale: boolean; lines: string[] };

const newId = () => Math.random().toString(36).slice(2, 10);

const toInput = (s?: Service): ServiceInput => ({
  id: s?.id,
  name: s?.name ?? "",
  summary: s?.summary ?? "",
  details: s?.details ?? "",
  price: s?.price == null ? "" : String(s.price),
  quote: s?.quote ?? false,
  options: (s?.options ?? []).map((o) => ({ id: o.id, name: o.name, price: String(o.price), details: o.details })),
  priceFrom: s?.priceFrom ?? false,
  billing: s?.billing ?? "once",
  minMonths: String(s?.minMonths ?? 0),
  plans: s?.plans ?? [...PLAN_IDS],
  includedIn: s?.includedIn ?? [],
  opportunities: s?.opportunities ?? [],
  deliveryLabel: s?.deliveryLabel ?? "Entrega",
  monthlyTarget: s?.monthlyTarget == null ? "" : String(s.monthlyTarget),
  active: s?.active ?? false,
  sort: String(s?.sort ?? 0),
});

const toggle = (list: string[], v: string, on: boolean) => (on ? [...new Set([...list, v])] : list.filter((x) => x !== v));

/** Shopin › Servicios: catálogo de servicios adicionales que ven las marcas en Ajustes › Suscripción. */
export function ServicesEditor({ list, canEdit, special = {} }: { list: Service[]; canEdit: boolean; special?: Record<string, SpecialService> }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="a-card stack g3" aria-labelledby="srv-cat">
      <div className="shp-h">
        <div className="stack g1">
          <h2 className="a-h2" id="srv-cat">Catálogo</h2>
          <p className="a-cap">Precios con IGV incluido. Solo los servicios activos y con precio (o con paquetes) se ven en el admin de las marcas de los planes que marques.</p>
        </div>
        {canEdit && open !== "new" && (
          <button type="button" className="a-btn primary" onClick={() => setOpen("new")}>Nuevo servicio</button>
        )}
      </div>
      {open === "new" && <ServiceForm initial={toInput()} onClose={() => setOpen(null)} canEdit={canEdit} />}
      {list.length === 0 && open !== "new" && <p className="a-sub">Todavía no hay servicios. Crea el primero.</p>}
      <ul className="shp-list">
        {list.map((s) => {
          const sp = s.code ? special[s.code] : undefined;
          if (sp) return <SpecialRow key={s.id} s={s} sp={sp} />;
          return open === s.id ? (
            <li key={s.id} className="srv-edit">
              <ServiceForm initial={toInput(s)} onClose={() => setOpen(null)} canEdit={canEdit} />
            </li>
          ) : (
            <li key={s.id}>
              <span className="stack">
                <strong>{s.name}</strong>
                <span className="a-cap">
                  {s.quote ? "Por cotizar (reunión antes del precio)" : priceText(s.price, s.billing, s.priceFrom, s.options)}
                  {s.options.length > 0 && ` · ${s.options.length} ${s.options.length === 1 ? "paquete" : "paquetes"}`} · {BILLING_LABEL[s.billing]}
                  {s.minMonths > 0 && ` · mínimo ${s.minMonths} ${s.minMonths === 1 ? "mes" : "meses"}`} · {plansText(s.plans)}
                  {s.includedIn.length > 0 && ` · incluido en ${s.includedIn.map((p) => PLAN_LABEL[p]).join(", ")}`}
                </span>
                {s.summary && <span className="a-cap">{s.summary}</span>}
              </span>
              <span className="row g2">
                <span className={`st ${s.active ? "activa" : "borrador"}`}>{s.active ? "Activo" : "Oculto"}</span>
                <button type="button" className="a-btn sm" onClick={() => setOpen(s.id)}>{canEdit ? "Editar" : "Ver"}</button>
              </span>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** Asesor IA, Diagnóstico y WhatsApp: se venden desde su propia pantalla del admin, con paquetes propios. */
function SpecialRow({ s, sp }: { s: Service; sp: SpecialService }) {
  return (
    <li>
      <span className="stack">
        <strong>{s.name}</strong>
        {sp.lines.map((l) => <span key={l} className="a-cap">{l}</span>)}
        <span className="a-cap">La marca lo contrata desde su propia pantalla del admin. Precios y paquetes se editan en {sp.place}.</span>
      </span>
      <span className="row g2">
        <span className={`st ${sp.onSale ? "activa" : "borrador"}`}>{sp.onSale ? "A la venta" : "Apagado"}</span>
        <Link className="a-btn sm" href={sp.href}>Editar en {sp.place}</Link>
      </span>
    </li>
  );
}

function ServiceForm({ initial, onClose, canEdit }: { initial: ServiceInput; onClose: () => void; canEdit: boolean }) {
  const [v, setV] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const [sure, setSure] = useState(false);
  const router = useRouter();
  const id = initial.id ?? "new";
  const f = (k: string) => `srv-${id}-${k}`;
  const set = <K extends keyof ServiceInput>(k: K, val: ServiceInput[K]) => setV({ ...v, [k]: val });
  const off = !canEdit || pending;

  return (
    <form
      className="stack g3 srv-form"
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const r = await saveService(v);
          if (!r.ok) return setMsg({ ok: false, text: r.message });
          router.refresh();
          onClose();
        });
      }}
    >
      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor={f("name")}>Nombre</label>
          <input id={f("name")} className="a-input" value={v.name} maxLength={80} required disabled={off} onChange={(e) => set("name", e.target.value)} />
        </div>
        {v.options.length === 0 && !v.quote && (
          <div className="a-field">
            <label htmlFor={f("price")}>Precio (S/ con IGV)</label>
            <input id={f("price")} className="a-input" inputMode="decimal" value={v.price} placeholder="Sin precio" disabled={off} onChange={(e) => set("price", e.target.value)} />
          </div>
        )}
        <div className="a-field">
          <label htmlFor={f("billing")}>Cómo se cobra</label>
          <select id={f("billing")} className="a-select" value={v.billing} disabled={off} onChange={(e) => set("billing", e.target.value)}>
            {SERVICE_BILLINGS.map((b) => <option key={b} value={b}>{BILLING_LABEL[b]}</option>)}
          </select>
        </div>
        {v.billing !== "once" && (
          <div className="a-field">
            <label htmlFor={f("min")}>Meses mínimos</label>
            <input id={f("min")} className="a-input" inputMode="numeric" value={v.minMonths} disabled={off} onChange={(e) => set("minMonths", e.target.value)} />
          </div>
        )}
      </div>
      <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
        <input type="checkbox" checked={v.quote} disabled={off} onChange={(e) => set("quote", e.target.checked)} />
        <span><b>Por cotizar</b> · sin precio fijo: la marca pide una reunión, acotan el alcance y tú pones el precio al aceptar</span>
      </label>
      {!v.quote && (
      <fieldset className="stack g2 srv-opts">
        <legend className="a-label">Paquetes</legend>
        <p className="a-cap">
          {v.options.length === 0
            ? "Si el servicio se vende en tamaños (por ejemplo 10, 20 o 40 productos), agrega un paquete por cada uno. La marca elige uno al pedirlo y ese precio es el que se cobra."
            : `La marca elige uno al pedirlo. Se cobra ${BILLING_LABEL[v.billing as keyof typeof BILLING_LABEL]?.toLowerCase() ?? ""}, con el precio del paquete (IGV incluido).`}
        </p>
        {v.options.map((o, n) => (
          <div key={o.id} className="srv-opt">
            <div className="a-field">
              <label htmlFor={f(`o${o.id}-name`)}>Paquete {n + 1}</label>
              <input id={f(`o${o.id}-name`)} className="a-input" value={o.name} maxLength={60} placeholder="Ej.: 10 productos" disabled={off} onChange={(e) => set("options", v.options.map((x) => (x.id === o.id ? { ...x, name: e.target.value } : x)))} />
            </div>
            <div className="a-field">
              <label htmlFor={f(`o${o.id}-price`)}>Precio (S/ con IGV)</label>
              <input id={f(`o${o.id}-price`)} className="a-input" inputMode="decimal" value={o.price} disabled={off} onChange={(e) => set("options", v.options.map((x) => (x.id === o.id ? { ...x, price: e.target.value } : x)))} />
            </div>
            <div className="a-field srv-opt-wide">
              <label htmlFor={f(`o${o.id}-det`)}>Qué trae (una línea)</label>
              <input id={f(`o${o.id}-det`)} className="a-input" value={o.details} maxLength={200} disabled={off} onChange={(e) => set("options", v.options.map((x) => (x.id === o.id ? { ...x, details: e.target.value } : x)))} />
            </div>
            {canEdit && (
              <button type="button" className="a-btn sm" disabled={off} onClick={() => set("options", v.options.filter((x) => x.id !== o.id))} aria-label={`Quitar paquete ${n + 1}`}>Quitar</button>
            )}
          </div>
        ))}
        {canEdit && v.options.length < MAX_OPTIONS && (
          <button type="button" className="a-btn sm" style={{ alignSelf: "flex-start" }} disabled={off} onClick={() => set("options", [...v.options, { id: newId(), name: "", price: "", details: "" }])}>
            Agregar paquete
          </button>
        )}
      </fieldset>
      )}
      <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
        <input type="checkbox" checked={v.priceFrom} disabled={off} onChange={(e) => set("priceFrom", e.target.checked)} />
        <span>Precio «desde»: el precio final lo confirmas al aceptar cada pedido</span>
      </label>
      <div className="a-field">
        <label htmlFor={f("summary")}>Resumen (una línea, la ve la marca en la tarjeta)</label>
        <input id={f("summary")} className="a-input" value={v.summary} maxLength={200} disabled={off} onChange={(e) => set("summary", e.target.value)} />
      </div>
      <div className="a-field">
        <label htmlFor={f("details")}>Qué incluye y qué no (la marca lo ve al tocar «Ver detalle»)</label>
        <textarea id={f("details")} className="a-textarea" rows={8} value={v.details} maxLength={4000} disabled={off} onChange={(e) => set("details", e.target.value)} />
      </div>
      <div className="plan-edit">
        <fieldset className="srv-checks">
          <legend className="a-label">Lo ven</legend>
          {PLAN_IDS.map((p) => (
            <label key={p} className="row g2">
              <input type="checkbox" checked={v.plans.includes(p)} disabled={off} onChange={(e) => set("plans", toggle(v.plans, p, e.target.checked) as ServiceInput["plans"])} />
              <span>{PLAN_LABEL[p]}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="srv-checks">
          <legend className="a-label">Incluido sin costo en</legend>
          {PLAN_IDS.map((p) => (
            <label key={p} className="row g2">
              <input type="checkbox" checked={v.includedIn.includes(p)} disabled={off} onChange={(e) => set("includedIn", toggle(v.includedIn, p, e.target.checked) as ServiceInput["includedIn"])} />
              <span>{PLAN_LABEL[p]}</span>
            </label>
          ))}
        </fieldset>
        <fieldset className="srv-checks">
          <legend className="a-label">Lo sugieren estas oportunidades</legend>
          {OPPORTUNITY_RULES.map((r) => (
            <label key={r.key} className="row g2">
              <input type="checkbox" checked={v.opportunities.includes(r.key)} disabled={off} onChange={(e) => set("opportunities", toggle(v.opportunities, r.key, e.target.checked))} />
              <span>{r.label}</span>
            </label>
          ))}
        </fieldset>
      </div>
      <div className="plan-edit">
        <div className="a-field">
          <label htmlFor={f("dl")}>Cada entrega se llama</label>
          <input id={f("dl")} className="a-input" value={v.deliveryLabel} maxLength={40} placeholder="Entrega" disabled={off} onChange={(e) => set("deliveryLabel", e.target.value)} />
        </div>
        <div className="a-field">
          <label htmlFor={f("target")}>Entregas prometidas al mes</label>
          <input id={f("target")} className="a-input" inputMode="numeric" value={v.monthlyTarget} placeholder="Sin meta" disabled={off} onChange={(e) => set("monthlyTarget", e.target.value)} />
        </div>
        <div className="a-field">
          <label htmlFor={f("sort")}>Orden en la lista</label>
          <input id={f("sort")} className="a-input" inputMode="numeric" value={v.sort} disabled={off} onChange={(e) => set("sort", e.target.value)} />
        </div>
      </div>
      <p className="a-cap">Las entregas son lo que registras en la Ficha de la marca (por ejemplo, cada mención del Plan de autoridad). La marca las ve por mes como reporte, con la meta al lado si la pones.</p>
      <label className="row g2" style={{ minHeight: 44, alignItems: "center" }}>
        <input type="checkbox" checked={v.active} disabled={off} onChange={(e) => set("active", e.target.checked)} />
        <span><b>Activo</b> · las marcas lo ven y pueden pedirlo</span>
      </label>
      {msg && <p className={msg.ok ? "shp-ok" : "shp-err"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      <div className="row g2 wrap-row">
        <button type="button" className="a-btn" onClick={onClose} disabled={pending}>{canEdit ? "Cancelar" : "Cerrar"}</button>
        {canEdit && <button type="submit" className="a-btn primary" disabled={pending}>{pending ? "Guardando…" : "Guardar servicio"}</button>}
        {canEdit && initial.id && (
          <button
            type="button"
            className="a-btn danger"
            disabled={pending}
            onClick={() =>
              sure ? start(async () => {
                const r = await deleteService(initial.id!);
                if (!r.ok) return setMsg({ ok: false, text: r.message });
                router.refresh();
                onClose();
              }) : setSure(true)
            }
          >
            {sure ? "Sí, borrar (los pedidos hechos se conservan)" : "Borrar"}
          </button>
        )}
      </div>
    </form>
  );
}
