"use client";

import { useEffect, useMemo, useState, type FormEvent } from "react";
import { useAdmin } from "../AdminContext";
import { useDb } from "../DbContext";
import { AdminPage, DemoNote } from "../AdminPage";
import { AISearch, AIWhatsApp, AIUpload, AIPlus } from "../AdminIcons";
import { UpsellButton } from "../useSeoAccess";
import { useCrmAccess, useCustomers, type CrmSettings } from "../useCrm";
import { waTo } from "./OrderView";
import { money } from "@/lib/admin/format";
import { PLAN_LABEL } from "@/lib/plans";
import {
  crmCan, daysSince, DEFAULT_CRM_MESSAGE, fillMessage, firstName, hasConsent, normPhone, parseCustomerRows, prettyPhone, reminderDue, toMetaCsv, toVcf,
  type CrmAccess, type Customer,
} from "@/lib/crm";
import { AiWhoToWrite } from "../ai/AiWhoToWrite";
import { AiGroupMessage } from "../ai/AiGroupMessage";

type Chip = "all" | "consent" | "due" | "repeat" | "noconsent";
type Since = "any" | "in30" | "over30" | "over60" | "over90";

const ASK_PERMISSION = "¡Hola, {nombre}! Te escribimos de {marca}. ¿Te gustaría recibir por WhatsApp nuestras novedades y promociones? Si nos dices que sí, te avisamos primero. Puedes darte de baja cuando quieras.";

const fmtDay = (iso: string) => new Date(iso).toLocaleDateString("es-PE", { day: "numeric", month: "short", year: "numeric", timeZone: "America/Lima" });
const ago = (iso: string | null) => {
  const d = daysSince(iso);
  if (d == null) return "";
  return d <= 0 ? "hoy" : d === 1 ? "ayer" : `hace ${d} días`;
};

function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function CustomersView() {
  const db = useDb();
  const { access, state } = useCrmAccess();
  const canList = !!access && crmCan(access, "list");

  return (
    <AdminPage title="Clientes">
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Clientes</h1>
          <p className="a-sub">Se arma sola con los pedidos de tu tienda. Escríbeles por WhatsApp para que vuelvan a comprar.</p>
        </div>
      </div>
      {!db && <DemoNote>Clientes necesita la base de datos: en la demo no hay clientes.</DemoNote>}
      {state === "loading" && <p className="a-cap">Cargando…</p>}
      {state === "missing" && <p className="a-banner err">Clientes aún no está activado en la base de datos (falta aplicar la migración 0045).</p>}
      {access && !canList && <Locked access={access} />}
      {access && canList && <Customers access={access} />}
    </AdminPage>
  );
}

/** Sin el plan: qué es, cuántos clientes ya aceptaron promociones y botón para subir de plan. */
function Locked({ access }: { access: CrmAccess }) {
  const db = useDb();
  const tenantId = db?.state.phase === "ready" ? db.state.tenantId : null;
  const [n, setN] = useState<{ all: number; yes: number } | null>(null);
  useEffect(() => {
    if (!db || !tenantId) return;
    let live = true;
    void db.client.from("orders").select("customer").eq("tenant_id", tenantId).eq("kind", "store").neq("status", "cancelled").limit(5000).then(({ data }) => {
      if (!live || !data) return;
      const all = new Set<string>();
      const yes = new Set<string>();
      for (const r of data as { customer: Record<string, unknown> }[]) {
        const p = normPhone(String(r.customer?.phone ?? ""));
        if (p.length < 6) continue;
        all.add(p);
        if (r.customer?.marketing === true) yes.add(p);
      }
      setN({ all: all.size, yes: yes.size });
    });
    return () => {
      live = false;
    };
  }, [db, tenantId]);
  const need = PLAN_LABEL[access.rules.list];
  return (
    <section className="a-card stack g3" aria-labelledby="crm-lock">
      <h2 className="a-h2" id="crm-lock">Clientes es parte del plan {need}</h2>
      {n && n.all > 0 && (
        <p style={{ margin: 0 }}>
          Ya tienes <b>{n.all} {n.all === 1 ? "cliente" : "clientes"}</b> en tus pedidos{n.yes ? <>, y <b>{n.yes}</b> {n.yes === 1 ? "aceptó" : "aceptaron"} recibir promociones</> : ""}.
        </p>
      )}
      <ul className="a-cap stack g2" style={{ margin: 0, paddingLeft: 18 }}>
        <li>Lista de clientes con compras, total, última compra y productos, con filtros.</li>
        <li>«Escribir» abre WhatsApp con un mensaje listo, con su nombre y tu cupón.</li>
        <li>Exporta contactos para tus listas de difusión y para anuncios en Instagram y Facebook.</li>
        <li>Te avisa a quién toca volver a escribir para que compre otra vez.</li>
      </ul>
      <p className="a-cap" style={{ margin: 0 }}>En todos los planes tu tienda ya pide permiso para promociones en el checkout, así tu lista crece desde hoy.</p>
      <div><UpsellButton label={`Pasar a ${need}`} /></div>
    </section>
  );
}

function Customers({ access }: { access: CrmAccess }) {
  const { bundle } = useAdmin();
  const brand = bundle.tenant.name;
  const crm = useCustomers(true);
  const canWrite = crmCan(access, "write");
  const canExport = crmCan(access, "export");
  const canRemind = crmCan(access, "reminder");
  const days = crm.settings.reminderDays ?? access.rules.reminderDays;
  // Desde la franja de Inicio: /admin/clientes#escribir abre «Para volver a escribir» (esta parte solo se arma en el navegador).
  const [chip, setChip] = useState<Chip>(() => (canRemind && typeof window !== "undefined" && window.location.hash === "#escribir" ? "due" : "all"));
  const [q, setQ] = useState("");
  const [since, setSince] = useState<Since>("any");
  const [product, setProduct] = useState("");

  const products = useMemo(() => [...new Set(crm.list.flatMap((c) => c.products))].sort((a, b) => a.localeCompare(b, "es")), [crm.list]);
  const test: Record<Chip, (c: Customer) => boolean> = {
    all: () => true,
    consent: hasConsent,
    due: (c) => reminderDue(c, days),
    repeat: (c) => c.orders >= 2,
    noconsent: (c) => !hasConsent(c),
  };
  const chips: [Chip, string][] = [["all", "Todos"], ["consent", "Aceptan promociones"], ...(canRemind ? [["due", "Para volver a escribir"] as [Chip, string]] : []), ["repeat", "Compraron 2 o más veces"], ["noconsent", "Sin permiso"]];
  const count = (k: Chip) => crm.list.filter(test[k]).length;

  const shown = crm.list.filter((c) => {
    if (!test[chip](c)) return false;
    const needle = q.trim().toLowerCase();
    if (needle && !(c.name ?? "").toLowerCase().includes(needle) && !c.phone.includes(needle.replace(/\D/g, "") || "§")) return false;
    if (product && !c.products.includes(product)) return false;
    const d = daysSince(c.lastAt);
    if (since === "in30" && (d == null || d > 30)) return false;
    if (since === "over30" && (d == null || d < 30)) return false;
    if (since === "over60" && (d == null || d < 60)) return false;
    if (since === "over90" && (d == null || d < 90)) return false;
    return true;
  });
  const exportable = shown.filter(hasConsent);

  if (crm.error && crm.error !== "plan") return <p className="a-banner err">No se pudo cargar la lista: {crm.error}</p>;

  return (
    <>
      {access.trialUntil && access.plan === "free" && <p className="a-banner info">Tienes Clientes gratis hasta el {fmtDay(`${access.trialUntil}T12:00:00Z`)}, con todas sus funciones.</p>}

      <div className="kpis">
        <div className="kpi"><span className="l">Clientes</span><span className="v">{crm.list.length}</span><span className="a-cap">{count("repeat")} compraron 2 o más veces</span></div>
        <div className="kpi"><span className="l">Aceptan promociones</span><span className="v">{count("consent")}</span><span className="a-cap">solo a ellos les mandas promociones</span></div>
        {canRemind && (
          <button type="button" className={`kpi ${count("due") ? "alert" : ""}`} onClick={() => setChip("due")} style={{ textAlign: "left", font: "inherit", cursor: "pointer" }}>
            <span className="l">Para volver a escribir</span><span className="v">{count("due")}</span><span className="a-cap">compraron hace {days} días o más</span>
          </button>
        )}
      </div>

      <div className="a-cols">
        <div className="stack g4">
          <div className="a-scroll-x" role="group" aria-label="Filtrar clientes">
            {chips.map(([k, label]) => (
              <button key={k} className={`a-chip ${chip === k ? "on" : ""}`} type="button" aria-pressed={chip === k} onClick={() => setChip(k)}>
                {label} <span className="n">{count(k)}</span>
              </button>
            ))}
          </div>
          <div className="row g2 wrap-row">
            <div className="a-search grow"><AISearch size="sm" /><input placeholder="Buscar por nombre o celular" aria-label="Buscar clientes" value={q} onChange={(e) => setQ(e.target.value)} /></div>
            <select className="a-select" style={{ width: "auto" }} aria-label="Última compra" value={since} onChange={(e) => setSince(e.target.value as Since)}>
              <option value="any">Última compra: cualquier fecha</option>
              <option value="in30">En los últimos 30 días</option>
              <option value="over30">Hace más de 30 días</option>
              <option value="over60">Hace más de 60 días</option>
              <option value="over90">Hace más de 90 días</option>
            </select>
            {products.length > 0 && (
              <select className="a-select" style={{ width: "auto", maxWidth: 260 }} aria-label="Compró el producto" value={product} onChange={(e) => setProduct(e.target.value)}>
                <option value="">Compró: cualquier producto</option>
                {products.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            )}
          </div>

          <section className="a-card flush" aria-label="Lista de clientes">
            {!crm.loaded && <p className="a-cap" style={{ padding: 20 }}>Cargando…</p>}
            {crm.loaded && !shown.length && (
              <p className="a-cap" style={{ padding: 20 }}>
                {crm.list.length ? "Ningún cliente con esos filtros." : "Todavía no hay clientes. Aparecen aquí con su primer pedido, o agrégalos tú a la derecha."}
              </p>
            )}
            {shown.map((c) => <CustomerRow key={c.phone} c={c} brand={brand} canWrite={canWrite} days={days} canRemind={canRemind} settings={crm.settings} onPatch={crm.patch} />)}
          </section>
        </div>

        <div className="stack g5">
          {canWrite && <AiWhoToWrite onContacted={(phone) => void crm.patch(phone, { contacted_at: new Date().toISOString() })} />}
          {canWrite && <AiGroupMessage />}
          {canWrite && <MessageCard key={`${crm.loaded}-${JSON.stringify(crm.settings)}`} settings={crm.settings} canRemind={canRemind} defaultDays={access.rules.reminderDays} brand={brand} sample={crm.list.find(hasConsent) ?? null} onSave={crm.saveSettings} />}
          {canExport && <ExportCard list={exportable} brand={brand} />}
          <AddCard onAdd={crm.patch} onImport={crm.importRows} known={new Set(crm.list.map((c) => c.phone))} />
          <section className="a-card stack g2" aria-labelledby="crm-rules">
            <h2 className="a-h2" id="crm-rules">Buenas prácticas</h2>
            <ul className="a-cap stack g2" style={{ margin: 0, paddingLeft: 18 }}>
              <li>Manda promociones solo a quien aceptó. Lo pide la Ley 29733 y evita que te reporten o bloqueen el número.</li>
              <li>Si alguien te pide no recibir más mensajes, márcalo con «Dar de baja».</li>
              <li>Mejor pocos mensajes útiles (novedades, una vez al mes) que muchos.</li>
              <li>Las listas de difusión solo les llegan a quienes te tienen guardado en sus contactos.</li>
            </ul>
          </section>
        </div>
      </div>
    </>
  );
}

type Patch = ReturnType<typeof useCustomers>["patch"];

function CustomerRow({ c, brand, canWrite, canRemind, days, settings, onPatch }: { c: Customer; brand: string; canWrite: boolean; canRemind: boolean; days: number; settings: CrmSettings; onPatch: Patch }) {
  const yes = hasConsent(c);
  const optedOut = !yes && !!c.optOutAt;
  const due = canRemind && reminderDue(c, days);
  const [note, setNote] = useState(c.note ?? "");
  const vars = { nombre: firstName(c.name), marca: brand, producto: c.products[0] ?? "", cupon: settings.coupon.trim() };
  const write = (text: string) => {
    const url = waTo(c.phone.length === 9 ? c.phone : `+${c.phone}`, fillMessage(text, vars));
    if (!url) return;
    window.open(url, "_blank", "noopener");
    void onPatch(c.phone, { contacted_at: new Date().toISOString() });
  };
  const now = () => new Date().toISOString();
  return (
    <article className="a-tr" style={{ gridTemplateColumns: "minmax(0, 1fr)", alignItems: "start" }} aria-label={c.name ?? prettyPhone(c.phone)}>
      <div className="stack g2">
        <div className="row between g3 wrap-row" style={{ alignItems: "flex-start" }}>
          <div className="stack g1">
            <b>{c.name ?? "Sin nombre"}</b>
            <span className="a-cap">{prettyPhone(c.phone)}{c.email ? ` · ${c.email}` : ""}</span>
          </div>
          <div className="row g2 wrap-row">
            {due && <span className="st pend">Toca escribirle</span>}
            <span className={`st ${yes ? "pagado" : optedOut ? "cancelado" : "borrador"}`}>{yes ? "Acepta promociones" : optedOut ? "Se dio de baja" : "Sin permiso"}</span>
          </div>
        </div>
        <span className="a-cap">
          {c.orders ? `${c.orders} ${c.orders === 1 ? "compra" : "compras"} · ${money(c.spent)} · última ${ago(c.lastAt)}` : c.source === "import" ? "Importado, sin compras en la web" : "Agregado a mano, sin compras en la web"}
          {c.contactedAt ? ` · le escribiste ${ago(c.contactedAt)}` : ""}
        </span>
        {c.products.length > 0 && <span className="a-cap">Compró: {c.products.slice(0, 4).join(", ")}{c.products.length > 4 ? ` y ${c.products.length - 4} más` : ""}</span>}
        {c.note && <span className="a-cap">Nota: {c.note}</span>}
        <div className="row g2 wrap-row">
          {canWrite && yes && <button type="button" className="a-btn sm primary" onClick={() => write(settings.message.trim() || DEFAULT_CRM_MESSAGE)}><AIWhatsApp size="sm" />Escribir</button>}
          {canWrite && !yes && !optedOut && <button type="button" className="a-btn sm" onClick={() => write(ASK_PERMISSION)}><AIWhatsApp size="sm" />Pedir permiso</button>}
          <details className="crm-more">
            <summary className="a-btn sm ghost">Más</summary>
            <div className="stack g2" style={{ paddingTop: 8 }}>
              <div className="row g2 wrap-row">
                {!yes && <button type="button" className="a-btn sm" onClick={() => void onPatch(c.phone, { consent_at: now() }, "Marcado: acepta promociones")}>Me dio permiso</button>}
                {yes && <button type="button" className="a-btn sm" onClick={() => void onPatch(c.phone, { opt_out_at: now() }, "Dado de baja de promociones")}>Dar de baja</button>}
              </div>
              <div className="a-field">
                <label htmlFor={`crm-note-${c.phone}`}>Nota interna</label>
                <input id={`crm-note-${c.phone}`} className="a-input" maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} placeholder="Ej.: le gustan los de animalitos" />
              </div>
              <div><button type="button" className="a-btn sm" disabled={note.trim() === (c.note ?? "")} onClick={() => void onPatch(c.phone, { note: note.trim() || null }, "Nota guardada")}>Guardar nota</button></div>
            </div>
          </details>
        </div>
      </div>
    </article>
  );
}

function MessageCard({ settings, canRemind, defaultDays, brand, sample, onSave }: { settings: CrmSettings; canRemind: boolean; defaultDays: number; brand: string; sample: Customer | null; onSave: (s: CrmSettings) => Promise<boolean> }) {
  const [message, setMessage] = useState(settings.message || DEFAULT_CRM_MESSAGE);
  const [coupon, setCoupon] = useState(settings.coupon);
  const [daysText, setDaysText] = useState(settings.reminderDays ? String(settings.reminderDays) : "");
  const [busy, setBusy] = useState(false);
  const d = daysText.trim() ? Number(daysText) : null;
  const badDays = d != null && (!Number.isInteger(d) || d < 7 || d > 365);
  const preview = fillMessage(message, { nombre: firstName(sample?.name ?? "Ana") || "Ana", marca: brand, producto: sample?.products[0] ?? "", cupon: coupon.trim() });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (badDays) return;
    setBusy(true);
    await onSave({ message: message.trim() === DEFAULT_CRM_MESSAGE ? "" : message, coupon, reminderDays: d });
    setBusy(false);
  };
  return (
    <form className="a-card stack g3" onSubmit={submit} aria-labelledby="crm-msg">
      <h2 className="a-h2" id="crm-msg">Mensaje para escribir</h2>
      <div className="a-field">
        <label htmlFor="crm-text">Mensaje</label>
        <textarea id="crm-text" className="a-textarea" style={{ minHeight: 120 }} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
        <span className="a-cap">Puedes usar {"{nombre}"}, {"{marca}"}, {"{producto}"} (lo último que compró), {"{cupon}"} y {"{cupon_texto}"} (una frase con el cupón, o nada si no hay).</span>
      </div>
      <div className="a-field">
        <label htmlFor="crm-coupon">Cupón (opcional)</label>
        <input id="crm-coupon" className="a-input" maxLength={40} value={coupon} onChange={(e) => setCoupon(e.target.value.toUpperCase())} placeholder="Ej.: VUELVE10" />
        <span className="a-cap">El descuento lo aplicas tú al confirmar el pedido por WhatsApp.</span>
      </div>
      {canRemind && (
        <div className="a-field">
          <label htmlFor="crm-days">Recordarme volver a escribir a los (días desde la última compra)</label>
          <input id="crm-days" className="a-input" inputMode="numeric" value={daysText} onChange={(e) => setDaysText(e.target.value.replace(/\D/g, ""))} placeholder={String(defaultDays)} aria-invalid={badDays || undefined} />
          {badDays && <span className="a-cap warn">Entre 7 y 365 días.</span>}
        </div>
      )}
      <div className="stack g1">
        <span className="a-cap">Así se ve{sample?.name ? ` para ${firstName(sample.name)}` : ""}:</span>
        <p className="crm-bubble">{preview}</p>
      </div>
      <div><button type="submit" className="a-btn primary" disabled={busy || badDays}>{busy ? "Guardando…" : "Guardar"}</button></div>
    </form>
  );
}

function ExportCard({ list, brand }: { list: Customer[]; brand: string }) {
  const slug = brand.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "clientes";
  const n = list.length;
  return (
    <section className="a-card stack g3" aria-labelledby="crm-exp">
      <h2 className="a-h2" id="crm-exp">Exportar contactos</h2>
      <p className="a-cap" style={{ margin: 0 }}>Solo los que aceptan promociones, con los filtros de la lista: <b>{n} {n === 1 ? "cliente" : "clientes"}</b>.</p>
      <div className="stack g2">
        <button type="button" className="a-btn" disabled={!n} onClick={() => download(`clientes-${slug}.vcf`, toVcf(list, brand), "text/vcard")}><AIUpload size="sm" />Contactos para el celular (.vcf)</button>
        <span className="a-cap">Ábrelo en tu celular y elige «Importar». Luego, en WhatsApp Business: Herramientas › Mensajes de difusión › Nueva lista.</span>
      </div>
      <div className="stack g2">
        <button type="button" className="a-btn" disabled={!n} onClick={() => download(`meta-ads-${slug}.csv`, toMetaCsv(list), "text/csv")}><AIUpload size="sm" />CSV para Instagram y Facebook (Meta Ads)</button>
        <span className="a-cap">En el Administrador de anuncios: Públicos › Crear público › Público personalizado › Lista de clientes. Sirve para mostrarles anuncios o crear un público parecido.</span>
      </div>
    </section>
  );
}

function AddCard({ onAdd, onImport, known }: { onAdd: Patch; onImport: (rows: { name: string; phone: string; email: string }[], consent: boolean) => Promise<number>; known: Set<string> }) {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [consent, setConsent] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [paste, setPaste] = useState("");
  const [pasteConsent, setPasteConsent] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const parsed = useMemo(() => parseCustomerRows(paste), [paste]);

  const add = async (e: FormEvent) => {
    e.preventDefault();
    const p = normPhone(phone);
    if (p.length < 9 || p.length > 15) return setErr("Escribe un celular válido (9 dígitos en Perú).");
    if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) return setErr("Revisa el correo.");
    setErr(null);
    setBusy(true);
    const exists = known.has(p);
    const ok = await onAdd(p, { name: name.trim() || null, email: email.trim() || null, ...(exists ? {} : { source: "manual" as const }), ...(consent ? { consent_at: new Date().toISOString() } : {}) }, exists ? "Cliente actualizado" : "Cliente agregado");
    setBusy(false);
    if (ok) {
      setName("");
      setPhone("");
      setEmail("");
      setConsent(false);
    }
  };
  const importNow = async () => {
    setBusy(true);
    const n = await onImport(parsed.rows, pasteConsent);
    setBusy(false);
    if (n < 0) return;
    const already = parsed.rows.length - n;
    setMsg(`${n} ${n === 1 ? "cliente importado" : "clientes importados"}${already > 0 ? ` · ${already} ya estaban` : ""}${parsed.skipped ? ` · ${parsed.skipped} ${parsed.skipped === 1 ? "fila sin celular válido" : "filas sin celular válido"}` : ""}.`);
    if (n > 0) setPaste("");
  };
  return (
    <section className="a-card stack g3" aria-labelledby="crm-add">
      <h2 className="a-h2" id="crm-add">Clientes de Instagram o WhatsApp</h2>
      <p className="a-cap" style={{ margin: 0 }}>Agrega a quienes te compraron por fuera de la web.</p>
      <form className="stack g3" onSubmit={add}>
        <div className="a-field"><label htmlFor="crm-n">Nombre</label><input id="crm-n" className="a-input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></div>
        <div className="a-field"><label htmlFor="crm-p">Celular</label><input id="crm-p" className="a-input" type="tel" inputMode="tel" placeholder="9XX XXX XXX" value={phone} onChange={(e) => setPhone(e.target.value)} /></div>
        <div className="a-field"><label htmlFor="crm-e">Correo (opcional)</label><input id="crm-e" className="a-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
        <label className="row g2" style={{ minHeight: 44, alignItems: "flex-start" }}>
          <input type="checkbox" style={{ width: 20, height: 20, marginTop: 2 }} checked={consent} onChange={(e) => setConsent(e.target.checked)} />
          <span>Me dio permiso para enviarle promociones</span>
        </label>
        {err && <p className="a-banner err" role="alert" style={{ margin: 0 }}>{err}</p>}
        <div><button type="submit" className="a-btn" disabled={busy}><AIPlus size="sm" />Agregar cliente</button></div>
      </form>
      <details>
        <summary className="a-btn sm ghost">Pegar una lista (Excel, Google Sheets o CSV)</summary>
        <div className="stack g3" style={{ paddingTop: 10 }}>
          <div className="a-field">
            <label htmlFor="crm-paste">Una fila por cliente: nombre, celular y correo (opcional)</label>
            <textarea id="crm-paste" className="a-textarea" style={{ minHeight: 110 }} value={paste} onChange={(e) => { setPaste(e.target.value); setMsg(null); }} placeholder={"Ana Rojas\t987654321\tana@correo.com\nLuis Pérez\t912345678"} />
            {paste.trim() && <span className="a-cap">{parsed.rows.length} con celular válido{parsed.skipped ? ` · ${parsed.skipped} sin celular (se saltan)` : ""}.</span>}
          </div>
          <label className="row g2" style={{ minHeight: 44, alignItems: "flex-start" }}>
            <input type="checkbox" style={{ width: 20, height: 20, marginTop: 2 }} checked={pasteConsent} onChange={(e) => setPasteConsent(e.target.checked)} />
            <span>Todos me dieron permiso para enviarles promociones</span>
          </label>
          <div><button type="button" className="a-btn" disabled={busy || !parsed.rows.length} onClick={() => void importNow()}>Importar {parsed.rows.length || ""}</button></div>
          {msg && <p className="a-cap" role="status" style={{ margin: 0 }}>{msg}</p>}
        </div>
      </details>
    </section>
  );
}
