"use client";

/* eslint-disable @next/next/no-img-element */
import { useState } from "react";
import { money } from "@/lib/admin/format";
import type { PartyRequest } from "@/lib/admin/types";
import { arrangementPhotoUrls } from "./actions";

/** Detalle de un arreglo a medida dentro del pedido (Admin › Pedidos › A-0000). */
export function ArrangementOrderDetail({ req, dbId }: { req: PartyRequest; dbId?: string }) {
  const a = req.arrangement!;
  const [urls, setUrls] = useState<string[] | null>(null);
  const [loading, setLoading] = useState(false);
  const showPhotos = async () => {
    if (!dbId) return;
    setLoading(true);
    setUrls(await arrangementPhotoUrls(dbId).catch(() => []));
    setLoading(false);
  };
  return (
    <div className="stack g3">
      <dl className="kv">
        <dt>Banda</dt><dd>{[a.band, a.range].filter(Boolean).join(" · ") || "—"}</dd>
        {a.palette && <><dt>Paleta</dt><dd>{a.palette}</dd></>}
        <dt>Precio estimado</dt><dd>{a.estimate ? `${money(a.estimate)} (lo que vio el cliente)` : "—"}</dd>
        <dt>Fecha deseada</dt><dd>{req.date ? `${req.date} (por confirmar)` : "—"}</dd>
        {req.district && <><dt>Entrega</dt><dd>{req.district}</dd></>}
      </dl>
      <div>
        <p className="a-label">Su arreglo</p>
        <ul className="stack g1" style={{ listStyle: "none", margin: 0, padding: 0 }}>
          {a.lines.map((l, i) => (
            <li key={i} className="row between g3">
              <span className="row g2">
                {l.color && <span className="am-dot" style={{ background: l.color }} aria-hidden="true" />}
                <span>{l.qty} × {l.name}{l.colorName ? <span className="a-cap"> · {l.colorName}</span> : null}<span className="a-cap"> · {l.kind}</span></span>
              </span>
              <span className="money a-cap">{money(l.amount)}</span>
            </li>
          ))}
        </ul>
      </div>
      {a.photos > 0 && (
        <div className="stack g2">
          <p className="a-label">Fotos de referencia ({a.photos})</p>
          {a.photosPurged ? (
            <p className="a-cap">Ya se borraron del sistema: búscalas en el aviso de Telegram o en el correo.</p>
          ) : urls ? (
            urls.length ? <div className="refs">{urls.map((u, i) => <div key={u}><img src={u} alt={`Referencia ${i + 1}`} /></div>)}</div> : <p className="a-cap">No se pudieron cargar. Búscalas en Telegram o en el correo.</p>
          ) : (
            <button className="a-btn" type="button" style={{ alignSelf: "flex-start" }} disabled={!dbId || loading} onClick={() => void showPhotos()}>{loading ? "Cargando…" : "Ver fotos"}</button>
          )}
          {!a.photosPurged && <p className="a-cap">Se borran solas cuando salen por Telegram y correo, o a los 3 días.</p>}
        </div>
      )}
    </div>
  );
}
