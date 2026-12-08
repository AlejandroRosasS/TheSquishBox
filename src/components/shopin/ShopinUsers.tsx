"use client";

import { useState, useTransition, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { changeShopinRole, inviteShopinUser, removeShopinUser, resendShopinLink, type ShopinUser, type UserResult } from "@/app/shopin/usuarios/actions";
import { PLATFORM_ROLES } from "@/lib/shopin/roles";
import { CopyValue } from "./InvoiceActions";

const fmt = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("es-PE", { timeZone: "America/Lima", day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

/** Shopin › Usuarios: invitar, cambiar perfil, reenviar enlace y quitar acceso. */
export function ShopinUsers({ users, emailReady }: { users: ShopinUser[]; emailReady: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [res, setRes] = useState<UserResult | null>(null);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [role, setRole] = useState("accountant");
  const [confirm, setConfirm] = useState<string | null>(null);

  const run = (fn: () => Promise<UserResult>, after?: () => void) =>
    start(async () => {
      setRes(null);
      const r = await fn();
      setRes(r);
      if (r.ok) {
        after?.();
        router.refresh();
      }
    });

  const invite = (e: FormEvent) => {
    e.preventDefault();
    run(() => inviteShopinUser({ email, name, role }), () => { setEmail(""); setName(""); });
  };

  return (
    <div className="stack g4">
      <section className="a-card stack g3" aria-labelledby="inv-h">
        <h2 className="a-h2" id="inv-h">Dar acceso</h2>
        {!emailReady && <p className="a-sub">El correo no está configurado en Shopin: te daremos el enlace para mandarlo por WhatsApp.</p>}
        <form className="shp-filters" onSubmit={invite}>
          <div className="a-field">
            <label htmlFor="u-email">Correo</label>
            <input id="u-email" className="a-input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nombre@dominio.com" required />
          </div>
          <div className="a-field">
            <label htmlFor="u-name">Nombre (opcional)</label>
            <input id="u-name" className="a-input" value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
          </div>
          <div className="a-field">
            <label htmlFor="u-role">Perfil</label>
            <select id="u-role" className="a-select" value={role} onChange={(e) => setRole(e.target.value)}>
              {PLATFORM_ROLES.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
            </select>
          </div>
          <div className="a-field" style={{ justifyContent: "flex-end" }}>
            <button type="submit" className="a-btn primary" disabled={pending}>Dar acceso</button>
          </div>
        </form>
      </section>

      {res && (
        <div className="stack g2" role="status">
          {res.ok ? <p className="shp-ok">{res.message}</p> : <p className="shp-err" role="alert">{res.message}</p>}
          {res.ok && res.warning && <p className="shp-err">{res.warning}</p>}
          {res.ok && res.link && (
            <div className="row g2 wrap-row">
              <span className="a-sub">Enlace para crear la contraseña (sirve una vez):</span>
              <CopyValue value={res.link} />
            </div>
          )}
        </div>
      )}

      <section className="a-card flush" aria-label="Usuarios de Shopin">
        <div className="a-table" role="table">
          <div className="a-tr head shp-users" role="row">
            <span role="columnheader">Persona</span>
            <span role="columnheader">Perfil</span>
            <span role="columnheader">Último ingreso</span>
            <span role="columnheader">Acciones</span>
          </div>
          {users.map((u) => (
            <div className="a-tr shp-users" role="row" key={u.userId}>
              <span role="cell" className="stack g1">
                <strong>{u.name || u.email}{u.isMe && " (tú)"}</strong>
                {u.name && <span className="a-cap">{u.email}</span>}
              </span>
              <span role="cell">
                <select
                  className="a-select"
                  aria-label={`Perfil de ${u.email}`}
                  value={u.role}
                  disabled={pending}
                  onChange={(e) => run(() => changeShopinRole(u.userId, e.target.value))}
                >
                  {PLATFORM_ROLES.map((r) => <option key={r.role} value={r.role}>{r.label}</option>)}
                </select>
              </span>
              <span role="cell">{u.pending ? <span className="bad-pill">Invitación pendiente</span> : fmt(u.lastSignIn)}</span>
              <span role="cell" className="row g2 wrap-row">
                <button type="button" className="a-btn sm" disabled={pending} onClick={() => run(() => resendShopinLink(u.userId))}>
                  {u.pending ? "Reenviar invitación" : "Enlace de contraseña"}
                </button>
                {!u.isMe &&
                  (confirm === u.userId ? (
                    <>
                      <button type="button" className="a-btn sm danger" disabled={pending} onClick={() => run(() => removeShopinUser(u.userId), () => setConfirm(null))}>
                        Sí, quitar
                      </button>
                      <button type="button" className="a-btn sm" onClick={() => setConfirm(null)}>No</button>
                    </>
                  ) : (
                    <button type="button" className="a-btn sm" onClick={() => setConfirm(u.userId)}>Quitar acceso</button>
                  ))}
              </span>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
