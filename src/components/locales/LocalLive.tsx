"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { track } from "@/lib/analytics";
import { directionsUrl, fmtDate, fmtTime, openState, upcomingClosures, wazeUrl, type Local, type OpenState } from "@/lib/locales";
import { whatsappLink } from "@/lib/format";
import { IconCalendar, IconPin, IconWhatsApp } from "@/components/Icons";
import { MY_APPOINTMENTS_ROUTE, bookPath, type PublicAgenda } from "@/lib/agendas";

/**
 * «Abierto ahora · cierra a las 7 p. m.» en hora de Lima. Se calcula en el navegador
 * (la página se guarda en caché y la hora cambia), y se actualiza cada minuto.
 */
export function OpenNow({ local }: { local: Local }) {
  const [state, setState] = useState<OpenState | null>(null);
  useEffect(() => {
    const tick = () => setState(openState(local));
    tick();
    const t = setInterval(tick, 60_000);
    return () => clearInterval(t);
  }, [local]);

  if (local.mode === "appointment") return <span className="loc-state appt"><span className="dot" aria-hidden="true" />Atención solo con cita</span>;
  if (!state) return <span className="loc-state" aria-hidden="true">&nbsp;</span>;
  if (state.kind === "open") return <span className="loc-state on"><span className="dot" aria-hidden="true" />Abierto ahora · cierra a las {fmtTime(state.until)}</span>;
  return (
    <span className="loc-state off">
      <span className="dot" aria-hidden="true" />
      {state.note ? `Cerrado hoy (${state.note})` : "Cerrado ahora"}
      {state.next ? ` · abre ${state.next.day} a las ${fmtTime(state.next.time)}` : ""}
    </span>
  );
}

/** Cierres especiales que vienen (se calculan en el navegador: dependen de la fecha). */
export function ClosuresNote({ local }: { local: Local }) {
  const [list, setList] = useState<{ date: string; note: string }[]>([]);
  // eslint-disable-next-line react-hooks/set-state-in-effect -- depende de la fecha del visitante
  useEffect(() => setList(upcomingClosures(local).slice(0, 4)), [local]);
  if (!list.length) return null;
  return (
    <div className="note accent">
      <span>
        <b>Días especiales:</b>{" "}
        {list.map((c, i) => (
          <span key={c.date}>{i > 0 && " · "}{fmtDate(c.date)}{c.note ? ` (${c.note})` : ""}: cerrado</span>
        ))}
      </span>
    </div>
  );
}

/**
 * Botones «Cómo llegar», «Waze» y «Reservar cita»: con agenda en este local, abre el calendario de la tienda;
 * sin agenda, si el local es con cita, abre WhatsApp.
 */
export function LocalActions({ local, brandWhatsapp, brandName, agenda }: { local: Local; brandWhatsapp: string; brandName: string; agenda?: PublicAgenda }) {
  const wa = local.whatsapp || brandWhatsapp;
  const withAppt = local.mode !== "hours";
  const bookHref = !agenda && withAppt ? whatsappLink(wa, `Hola ${brandName}, quiero reservar una cita en ${local.name}.`) : null;
  const askHref = whatsappLink(wa, `Hola ${brandName}, tengo una consulta sobre ${local.name}.`);
  const go = (app: string) => track("get_directions", { local: local.name, app });
  return (
    <div className="row g3 wrap-row loc-actions">
      {agenda && (
        <Link className="btn" href={bookPath(agenda)} onClick={() => track("select_content", { content_type: "agenda", item_id: agenda.id, local: local.name })}>
          <IconCalendar size="sm" /> Reservar cita
        </Link>
      )}
      {agenda && <Link className="btn ghost" href={MY_APPOINTMENTS_ROUTE}>Ya tengo cita</Link>}
      {bookHref && (
        <a className="btn" href={bookHref} target="_blank" rel="noreferrer" onClick={() => track("book_appointment", { local: local.name, channel: "whatsapp" })}>
          <IconWhatsApp size="sm" /> Reservar cita
        </a>
      )}
      <a className={`btn ${bookHref || agenda ? "ghost" : ""}`} href={directionsUrl(local)} target="_blank" rel="noreferrer" onClick={() => go("google_maps")}>
        <IconPin size="sm" /> Cómo llegar
      </a>
      <a className="btn ghost" href={wazeUrl(local)} target="_blank" rel="noreferrer" onClick={() => go("waze")}>Abrir en Waze</a>
      {!bookHref && !agenda && askHref && (
        <a className="btn ghost" href={askHref} target="_blank" rel="noreferrer" onClick={() => track("whatsapp_click", { location: "local", inquiry: "local" })}>
          <IconWhatsApp size="sm" /> Escríbenos
        </a>
      )}
    </div>
  );
}
