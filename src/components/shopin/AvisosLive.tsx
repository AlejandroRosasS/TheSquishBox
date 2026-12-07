"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { checkTelegramLink, reviewNow, saveAvisoPrefs, sendAvisoTest, startTelegramLink } from "@/app/shopin/avisos/actions";
import { AVISO_GROUPS, AVISO_KINDS, AVISO_LABEL, CHANNEL_LABEL, type AvisoChannel, type AvisoKind, type AvisoPrefs } from "@/lib/shopin/avisos/config";

export type OpenItem = { key: string; kind: AvisoKind; title: string; first_at: string; notified_at: string | null };
export type SendRow = { id: number; kind: string; channel: AvisoChannel; recipient: string; title: string; ok: boolean; error: string | null; created_at: string };

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const when = (iso: string) => new Date(iso).toLocaleString("es-PE", { timeZone: "America/Lima", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

function Switch({ on, onChange, label, disabled }: { on: boolean; onChange: (v: boolean) => void; label: string; disabled?: boolean }) {
  return <button className={`a-switch ${on ? "on" : ""}`} type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} onClick={() => onChange(!on)} />;
}

/** Shopin › Avisos: canales (Telegram, correo) con sus destinatarios y qué avisa cada uno, por usuario. */
export function AvisosLive({ initial, role, migrated, ready, bot, open, sends }: {
  initial: AvisoPrefs;
  role: "owner" | "support";
  migrated: boolean;
  ready: Record<AvisoChannel, boolean>;
  bot: string | null;
  open: OpenItem[];
  sends: SendRow[];
}) {
  const [prefs, setPrefs] = useState(initial);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [tg, setTg] = useState<{ code: string; chatUrl: string; groupUrl: string } | null>(null);
  const [adding, setAdding] = useState(false);
  const [newEmail, setNewEmail] = useState("");
  const [emailErr, setEmailErr] = useState("");
  const [gear, setGear] = useState<AvisoChannel | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();

  const save = (next: AvisoPrefs, ok = "Guardado.") => {
    setPrefs(next);
    start(async () => {
      const r = await saveAvisoPrefs(next);
      if (r.ok) {
        setPrefs(r.prefs);
        setMsg({ ok: true, text: ok });
      } else setMsg({ ok: false, text: r.message });
    });
  };
  const setChannel = (ch: AvisoChannel, patch: Partial<AvisoPrefs["channels"][AvisoChannel]>, ok?: string) =>
    save({ ...prefs, channels: { ...prefs.channels, [ch]: { ...prefs.channels[ch], ...patch } } }, ok);

  // Mientras el link de Telegram está abierto, pregunta cada 3 s si ya se vinculó.
  useEffect(() => {
    if (!tg) return;
    const id = setInterval(async () => {
      const r = await checkTelegramLink(tg.code);
      if (r.linked && r.prefs) {
        setTg(null);
        setPrefs(r.prefs);
        setMsg({ ok: true, text: `Vinculado: ${r.linked}. Ya te llegarán los avisos ahí.` });
      }
    }, 3000);
    return () => clearInterval(id);
  }, [tg]);

  const none = !(["telegram", "email"] as AvisoChannel[]).some((ch) => prefs.channels[ch].on && prefs.channels[ch].recipients.length);

  const card = (ch: AvisoChannel) => {
    const c = prefs.channels[ch];
    const count = AVISO_KINDS.filter((k) => prefs.kinds[k] && c.kinds[k]).length;
    return (
      <section key={ch} className="a-card" aria-labelledby={`ch-${ch}`}>
        <div className="a-card-h">
          <div className="stack g1">
            <h2 className="a-h2" id={`ch-${ch}`}>{CHANNEL_LABEL[ch]}</h2>
            <p className="a-cap">
              {ch === "telegram"
                ? bot ? `Bot @${bot}. Puedes vincular tu chat y uno o varios grupos.` : "Falta el bot de Shopin (TELEGRAM_BOT_TOKEN en el proyecto de Vercel de Shopin)."
                : ready.email ? "Por Resend, desde el remitente de la plataforma. Apagado por defecto." : "Faltan RESEND_API_KEY o ALERTS_FROM_EMAIL en el proyecto de Shopin."}
            </p>
          </div>
          <Switch on={c.on} label={`${CHANNEL_LABEL[ch]} prendido`} disabled={pending || !migrated} onChange={(v) => setChannel(ch, { on: v }, v ? `${CHANNEL_LABEL[ch]} prendido.` : `${CHANNEL_LABEL[ch]} apagado.`)} />
        </div>
        <div className="stack g2">
          <span className="a-label">Destinatarios</span>
          <div className="rcp">
            {c.recipients.map((r) => (
              <span key={r.to}>
                {r.label}
                <button type="button" className="a-btn sm ghost" style={{ minHeight: 28, padding: "0 4px" }} aria-label={`Quitar ${r.label}`} disabled={pending} onClick={() => setChannel(ch, { recipients: c.recipients.filter((x) => x.to !== r.to) }, `Quitado: ${r.label}`)}>×</button>
              </span>
            ))}
            {!c.recipients.length && <span className="a-cap" style={{ background: "none", border: 0 }}>Ninguno todavía</span>}
            {ch === "telegram" ? (
              <button className="a-btn sm ghost" type="button" disabled={!ready.telegram || !migrated || pending} onClick={() => start(async () => {
                setMsg(null);
                const r = await startTelegramLink();
                if (r.ok) setTg(r);
                else setMsg({ ok: false, text: r.message });
              })}>+ Vincular Telegram</button>
            ) : (
              <button className="a-btn sm ghost" type="button" disabled={!migrated} onClick={() => { setAdding(true); setNewEmail(""); setEmailErr(""); }}>+ Agregar correo</button>
            )}
          </div>
          {ch === "email" && adding && (
            <form className="stack g1" onSubmit={(e) => {
              e.preventDefault();
              const v = newEmail.trim().toLowerCase();
              if (!EMAIL_RE.test(v)) return setEmailErr("Revisa el correo: debe verse como nombre@dominio.com");
              setAdding(false);
              if (!c.recipients.some((r) => r.to === v)) setChannel("email", { recipients: [...c.recipients, { to: v, label: v }] }, `Agregado: ${v}`);
            }}>
              <label className="a-label" htmlFor="new-email">Correo</label>
              <div className="row g2 wrap-row">
                <input id="new-email" className="a-input" type="email" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} aria-invalid={!!emailErr} aria-describedby={emailErr ? "new-email-err" : undefined} style={{ flex: "1 1 220px" }} />
                <button className="a-btn sm primary" type="submit">Agregar</button>
                <button className="a-btn sm ghost" type="button" onClick={() => setAdding(false)}>Cancelar</button>
              </div>
              {emailErr && <p className="a-cap" id="new-email-err" style={{ color: "var(--a-red)" }}>{emailErr}</p>}
            </form>
          )}
          {ch === "telegram" && tg && (
            <div className="a-banner info" role="status">
              <div className="stack g2">
                <span>Abre Telegram y toca «Iniciar». Para un grupo, elige el grupo y agrega el bot. Esta pantalla se actualiza sola.</span>
                <div className="row g2 wrap-row">
                  <a className="a-btn sm primary" href={tg.chatUrl} target="_blank" rel="noreferrer">Mi chat</a>
                  <a className="a-btn sm" href={tg.groupUrl} target="_blank" rel="noreferrer">Agregar a un grupo</a>
                  <button className="a-btn sm ghost" type="button" onClick={() => setTg(null)}>Cerrar</button>
                </div>
              </div>
            </div>
          )}
        </div>
        <div className="row g2 wrap-row">
          <button className="a-btn sm" type="button" disabled={!ready[ch] || !c.recipients.length || pending} onClick={() => start(async () => setMsg(await sendAvisoTest(ch).then((r) => ({ ok: r.ok, text: r.message }))))}>Enviar prueba</button>
          <button className="a-btn sm ghost" type="button" disabled={!migrated} onClick={() => setGear(ch)} aria-label={`Configurar qué avisa ${CHANNEL_LABEL[ch]}`}>⚙ Configurar</button>
          <span className="a-cap">{count === AVISO_KINDS.length ? "Avisa todo lo que está prendido" : `Avisa ${count} de ${AVISO_KINDS.length} tipos`}</span>
        </div>
      </section>
    );
  };

  return (
    <>
      <div className="shp-h">
        <div className="stack g1">
          <h1 className="a-h1">Avisos</h1>
          <p className="a-sub">Qué te avisa el bot de Shopin y dónde. Es solo tuyo: cada usuario elige lo suyo.</p>
        </div>
        <button className="a-btn" type="button" disabled={pending || !migrated} onClick={() => start(async () => {
          const r = await reviewNow();
          setMsg({ ok: r.ok, text: r.message });
          router.refresh();
        })}>Revisar ahora</button>
      </div>
      {!migrated && <div className="a-banner err" role="alert"><span>Falta correr la migración <code>0031_shopin_avisos.sql</code> en Supabase.</span></div>}
      {migrated && none && <div className="a-banner warn" role="status"><span><b>No te está llegando ningún aviso.</b> Vincula Telegram o agrega tu correo y prende el canal.</span></div>}
      {msg && <p className={msg.ok ? "a-cap" : "shp-err"} role="status">{msg.text}</p>}

      <div className="a-cols">
        <div className="stack g5">
          {card("telegram")}
          {card("email")}
          <section className="a-card" aria-labelledby="av-open">
            <h2 className="a-h2" id="av-open">Abierto ahora</h2>
            {open.length === 0 ? <p className="a-cap">Nada abierto. La revisión corre cada 15 minutos.</p> : (
              <ul className="shp-list">
                {open.map((o) => (
                  <li key={o.key}>
                    <span><b>{o.title}</b><br /><span className="a-cap">{AVISO_LABEL[o.kind] ?? o.kind} · desde {when(o.first_at)}</span></span>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="a-card" aria-labelledby="av-log">
            <h2 className="a-h2" id="av-log">Tus últimos avisos</h2>
            {sends.length === 0 ? <p className="a-cap">Todavía no te llegó ningún aviso.</p> : (
              <ul className="shp-list">
                {sends.map((s) => (
                  <li key={s.id}>
                    <span>{s.title}<br /><span className="a-cap">{CHANNEL_LABEL[s.channel]} · {s.recipient} · {when(s.created_at)}{s.error ? ` · ${s.error}` : ""}</span></span>
                    <span className={`st ${s.ok ? "publicado" : "error"}`}>{s.ok ? "Enviado" : "Falló"}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
        <section className="a-card" aria-labelledby="av-kinds">
          <h2 className="a-h2" id="av-kinds">¿Qué te avisa?</h2>
          <p className="a-cap">Vale para todos tus canales. Con «Configurar» en cada canal eliges qué le llega a ese canal. {role === "support" ? "Como soporte, arrancas solo con lo técnico." : ""}</p>
          {AVISO_GROUPS.map((g) => (
            <div key={g.title} className="ev-group">
              <h3 className="a-label ev-title">{g.title}</h3>
              {g.kinds.map((k) => (
                <div className="ev" key={k.key}>
                  <div><b>{k.label}</b><p className="a-cap">{k.desc} <i>Llega {k.when}.</i></p></div>
                  <Switch on={prefs.kinds[k.key]} label={k.label} disabled={pending || !migrated} onChange={(v) => save({ ...prefs, kinds: { ...prefs.kinds, [k.key]: v } }, `${k.label}: ${v ? "prendido" : "apagado"}.`)} />
                </div>
              ))}
            </div>
          ))}
          <p className="a-cap">En Telegram, escribe <b>/pendientes</b> al bot cuando quieras ver lo abierto y lo que falta en el lanzamiento de las marcas.</p>
        </section>
      </div>

      {gear && <ChannelKindsDialog key={gear} channel={gear} prefs={prefs} onClose={() => setGear(null)} onSave={(ch, kinds) => { setGear(null); setChannel(ch, { kinds }, `Guardado: qué avisa ${CHANNEL_LABEL[ch]}.`); }} />}
    </>
  );
}

/** Tuerca «Configurar» de un canal: casillas con los tipos que le llegan a ese canal. */
function ChannelKindsDialog({ channel, prefs, onClose, onSave }: {
  channel: AvisoChannel;
  prefs: AvisoPrefs;
  onClose: () => void;
  onSave: (ch: AvisoChannel, kinds: Record<AvisoKind, boolean>) => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<Record<AvisoKind, boolean>>(() => ({ ...prefs.channels[channel].kinds }));
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) d.showModal();
  }, []);
  const name = CHANNEL_LABEL[channel];
  const all = (v: boolean) => setDraft((d) => Object.fromEntries(AVISO_KINDS.map((k) => [k, prefs.kinds[k] ? v : d[k]])) as Record<AvisoKind, boolean>);

  return (
    <dialog ref={ref} className="a-dialog" style={{ width: "min(520px, calc(100vw - 24px))" }} aria-labelledby="av-gear-h" onCancel={onClose} onClose={onClose}>
      <form className="stack g4" onSubmit={(e) => { e.preventDefault(); onSave(channel, draft); }}>
        <div className="stack g1">
          <h2 className="a-h2" id="av-gear-h">¿Qué avisa {name}?</h2>
          <p className="a-sub">Marca lo que quieres recibir por {name}. Lo apagado en «¿Qué te avisa?» no llega por ningún canal.</p>
        </div>
        <div className="row g2 wrap-row">
          <button className="a-btn sm ghost" type="button" onClick={() => all(true)}>Marcar todo</button>
          <button className="a-btn sm ghost" type="button" onClick={() => all(false)}>Desmarcar todo</button>
        </div>
        {AVISO_GROUPS.map((g) => (
          <fieldset key={g.title} className="gear-set">
            <legend className="a-label">{g.title}</legend>
            {g.kinds.map((k) => {
              const off = !prefs.kinds[k.key];
              const id = `av-gear-${channel}-${k.key}`;
              return (
                <label key={k.key} htmlFor={id} className={`gear-row ${off ? "disabled" : ""}`}>
                  <input id={id} type="checkbox" checked={!off && draft[k.key]} disabled={off} onChange={(ev) => setDraft((d) => ({ ...d, [k.key]: ev.target.checked }))} />
                  <span><b>{k.label}</b>{off && <span className="a-cap"> · Apagado en «¿Qué te avisa?»</span>}</span>
                </label>
              );
            })}
          </fieldset>
        ))}
        <div className="row g2" style={{ justifyContent: "flex-end" }}>
          <button className="a-btn ghost" type="button" onClick={onClose}>Cancelar</button>
          <button className="a-btn primary" type="submit">Guardar</button>
        </div>
      </form>
    </dialog>
  );
}
