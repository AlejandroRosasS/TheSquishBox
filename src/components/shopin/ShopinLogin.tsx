"use client";

/* eslint-disable @next/next/no-img-element -- el QR llega como imagen SVG en un data URI */

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import { browserClient } from "@/lib/db/browser";
import { ShopinLogo } from "./ShopinLogo";
import { recordLogin, requestShopinReset } from "@/app/shopin/actions";
import type { ShopinAccess } from "@/lib/shopin/access";

type Gate = Exclude<ShopinAccess, { state: "ok" }>;

/** Entrada a Shopin: correo y clave, y después el código de la app de autenticación (obligatorio). */
export function ShopinLogin({ access }: { access: Gate }) {
  return (
    <main className="shp-login" id="contenido">
      <div className="a-card">
        <div className="stack g2" style={{ alignItems: "center", textAlign: "center" }}>
          <p className="shp-logo"><ShopinLogo height={40} /></p>
          <h1 className="a-h1" style={{ fontSize: 22 }}>{TITLES[access.state]}</h1>
        </div>
        {access.state === "no-db" && <p className="a-sub">Falta configurar {access.missing} en las variables del proyecto de Vercel.</p>}
        {access.state === "signed-out" && <PasswordStep />}
        {access.state === "needs-mfa" && <MfaStep email={access.email} />}
        {access.state === "not-admin" && <NotAdmin email={access.email} />}
      </div>
    </main>
  );
}

const TITLES: Record<Gate["state"], string> = {
  "no-db": "Falta la conexión a la base",
  "signed-out": "Ingresa a Shopin",
  "needs-mfa": "Verificación en dos pasos",
  "not-admin": "Sin acceso a Shopin",
};

function PasswordStep() {
  const router = useRouter();
  const [mail, setMail] = useState("");
  const [pass, setPass] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);

  const forgot = async () => {
    const email = mail.trim();
    setSent(null);
    if (!email) return setError("Escribe tu correo arriba y vuelve a tocar «¿Olvidaste tu contraseña?».");
    setBusy(true);
    setError(null);
    const r = await requestShopinReset(email);
    if (r.ok && r.fallback) {
      // Este proyecto no tiene correo propio (Resend): lo manda Supabase.
      const { error } = await browserClient().auth.resetPasswordForEmail(email, { redirectTo: `${window.location.origin}/shopin/clave` });
      if (error) {
        setBusy(false);
        return setError(error.message);
      }
    }
    setBusy(false);
    if (!r.ok) return setError(r.message);
    setSent(`Si ${email} tiene acceso a Shopin, te llegará un enlace para crear una contraseña nueva.`);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const { error } = await browserClient().auth.signInWithPassword({ email: mail.trim(), password: pass });
    setBusy(false);
    if (error) return setError(error.message === "Invalid login credentials" ? "Correo o contraseña incorrectos." : error.message);
    router.refresh();
  };

  return (
    <form className="stack g4" onSubmit={submit}>
      <p className="a-sub">Usa el mismo correo y contraseña que en el panel de tu tienda.</p>
      <div className="a-field">
        <label htmlFor="s-mail">Correo</label>
        <input id="s-mail" className="a-input" type="email" autoComplete="email" required value={mail} onChange={(e) => setMail(e.target.value)} />
      </div>
      <div className="a-field">
        <label htmlFor="s-pass">Contraseña</label>
        <input id="s-pass" className="a-input" type="password" autoComplete="current-password" value={pass} onChange={(e) => setPass(e.target.value)} />
      </div>
      {error && <p className="shp-err" role="alert">{error}</p>}
      {sent && <p className="a-sub" role="status">{sent}</p>}
      <button className="a-btn primary" type="submit" disabled={busy}>{busy ? "Ingresando…" : "Ingresar"}</button>
      <button className="a-btn" type="button" onClick={forgot} disabled={busy}>¿Olvidaste tu contraseña?</button>
    </form>
  );
}

type Enroll = { factorId: string; qr: string; secret: string };

function MfaStep({ email }: { email: string }) {
  const router = useRouter();
  const client = useMemo(() => browserClient(), []);
  const [factorId, setFactorId] = useState<string | null>(null);
  const [enroll, setEnroll] = useState<Enroll | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let off = false;
    (async () => {
      const { data, error } = await client.auth.mfa.listFactors();
      if (off) return;
      if (error) return setError(error.message);
      const ready = data.totp.find((f) => f.status === "verified");
      if (ready) return setFactorId(ready.id);
      // Primera vez: se borra cualquier intento a medias y se registra la app de autenticación.
      for (const f of data.all.filter((f) => f.factor_type === "totp" && f.status !== "verified")) await client.auth.mfa.unenroll({ factorId: f.id });
      const r = await client.auth.mfa.enroll({ factorType: "totp", friendlyName: "Shopin", issuer: "Shopin" });
      if (off) return;
      if (r.error) return setError(r.error.message);
      setEnroll({ factorId: r.data.id, qr: r.data.totp.qr_code, secret: r.data.totp.secret });
      setFactorId(r.data.id);
    })();
    return () => {
      off = true;
    };
  }, [client]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!factorId) return;
    setBusy(true);
    setError(null);
    const { error } = await client.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, "") });
    if (error) {
      setBusy(false);
      return setError(error.code === "mfa_verification_failed" ? "El código no es correcto o ya venció. Prueba con el siguiente." : error.message);
    }
    await recordLogin();
    router.refresh();
  };

  return (
    <form className="stack g4" onSubmit={submit}>
      {enroll ? (
        <>
          <p className="a-sub">
            Escanea este código con Google Authenticator, Microsoft Authenticator o 1Password. Se hace una sola vez, con {email}.
          </p>
          <img className="shp-qr" src={enroll.qr} alt="Código QR para la app de autenticación" />
          <p className="a-cap">¿No puedes escanear? Escribe esta clave en la app:</p>
          <p className="shp-secret">{enroll.secret}</p>
        </>
      ) : (
        <p className="a-sub">Escribe el código de 6 dígitos de tu app de autenticación ({email}).</p>
      )}
      <div className="a-field">
        <label htmlFor="s-code">Código de 6 dígitos</label>
        <input
          id="s-code"
          className="a-input"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]{6,7}"
          required
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
      </div>
      {error && <p className="shp-err" role="alert">{error}</p>}
      <button className="a-btn primary" type="submit" disabled={busy || !factorId}>{busy ? "Verificando…" : "Verificar"}</button>
      <SignOutButton />
    </form>
  );
}

function NotAdmin({ email }: { email: string }) {
  return (
    <div className="stack g4">
      <p className="a-sub">{email || "Esta cuenta"} no es administrador de la plataforma. Si es un error, pide que la agreguen en platform_admins.</p>
      <SignOutButton />
    </div>
  );
}

export function SignOutButton() {
  const router = useRouter();
  const out = async () => {
    await browserClient().auth.signOut();
    router.refresh();
  };
  return (
    <button type="button" className="a-btn" onClick={out}>
      Salir
    </button>
  );
}
