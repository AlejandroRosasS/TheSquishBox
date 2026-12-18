"use client";

import Link from "next/link";
import { useState } from "react";
import type { Group } from "./OrdersBoard";
import { OrdersBoard, partyGroup } from "./OrdersBoard";
import { useAdmin, useParty } from "../AdminContext";
import { AdminPage } from "../AdminPage";
import { AIBell, AISearch } from "../AdminIcons";

/** Admin › Mensajes: lo que escriben por el formulario de Contacto (C-0001…), aparte de los pedidos. */
export function MessagesView() {
  const { bundle } = useAdmin();
  const { customOrder } = bundle.tenant;
  const { requests } = useParty();
  const [showDiscarded, setShowDiscarded] = useState(false);
  const [q, setQ] = useState("");
  const all = customOrder.enabled ? requests.filter((r) => r.contact) : [];
  const match = (text: string) => !q || text.toLowerCase().includes(q.toLowerCase().replace("#", ""));
  const hidden: Group[] = showDiscarded ? [] : ["cancelado"];
  const rows = all.filter((r) => !hidden.includes(partyGroup(r)) && match(`${r.id} ${r.name} ${r.phone} ${r.reason ?? ""} ${r.idea}`));
  const nNew = all.filter((r) => r.status === "nueva").length;
  const nDiscarded = all.filter((r) => partyGroup(r) === "cancelado").length;

  return (
    <AdminPage title="Mensajes" topRight={<Link className="a-btn ghost sm" href="/admin/notificaciones" aria-label="Notificaciones"><AIBell /></Link>}>
      <div className="a-head">
        <div className="stack g1">
          <h1 className="a-h1">Mensajes</h1>
          <p className="a-sub">{nNew === 1 ? "1 mensaje por responder" : `${nNew} mensajes por responder`} · llegan desde el formulario de Contacto de la tienda.</p>
        </div>
        <div className="a-search"><AISearch size="sm" /><input placeholder="Buscar por N.º, nombre, celular o texto" aria-label="Buscar mensajes" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      {nDiscarded > 0 && (
        <div className="kb-show" role="group" aria-label="Estados que se muestran">
          <button className={`a-chip kb-chip ${showDiscarded ? "on" : ""}`} type="button" aria-pressed={showDiscarded} onClick={() => setShowDiscarded((v) => !v)}>
            Descartados <span className="n">{nDiscarded}</span>
          </button>
        </div>
      )}
      {all.length ? (
        <OrdersBoard orders={[]} parties={rows} hidden={hidden} partyTitle="Mensajes" partyLabel="Contacto" contactLanes itemsOf={() => ""} onlyParties />
      ) : (
        <section className="a-card"><p className="a-sub">Todavía no hay mensajes. Cuando alguien escriba desde Contacto, aparece aquí y te avisamos por tus canales de Notificaciones.</p></section>
      )}
    </AdminPage>
  );
}
