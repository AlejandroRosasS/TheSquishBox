"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { browserClient } from "@/lib/db/browser";
import { ShopinLogo } from "./ShopinLogo";
import { passwordProblem, PasswordFields } from "@/components/admin/screens/PasswordFields";

type Step = "checking" | "form" | "expired";

/**
 * /shopin/clave: a donde llega el enlace de «¿Olvidaste tu contraseña?».
 * Valida el enlace (token_hash del correo de Shopin, o el ?code del correo de Supabase)
 * y deja crear la contraseña nueva. Después pide el código de la app de autenticación como siempre.
 */
export function ShopinSetPassword() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("checking");
  const [pass, setPass] = useState("");
  const [pass2, setPass2] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const client = browserClient();
    const url = new URL(window.location.href);
    void (async () => {
      const tokenHash = url.searchParams.get("token_hash");
      let ok = false;
      if (tokenHash) {
        // invite: primera vez (Shopin › Usuarios); magiclink: invitación reenviada; recovery: «¿Olvidaste tu contraseña?».
        const t = url.searchParams.get("type");
        const type = t === "invite" || t === "magiclink" ? t : "recovery";
        const { error } = await client.auth.verifyOtp({ token_hash: tokenHash, type });
        ok = !error;
      } else if (!url.searchParams.get("error")) {
        // Correo de Supabase: el navegador cambia el ?code por la sesión solo.
        const { data } = await client.auth.getSession();
        ok = !!data.session;
      }
      history.replaceState(null, "", url.pathname);
      setStep(ok ? "form" : "expired");
    })();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const p = passwordProblem(pass, pass2);
    setError(p);
    if (p) return;
    setBusy(true);
    const { error } = await browserClient().auth.updateUser({ password: pass });
    setBusy(false);
    if (error) {
      if (/different from the old/i.test(error.message)) return setError("La contraseña nueva tiene que ser distinta de la anterior.");
      return setError(error.message);
    }
    router.push("/shopin");
    router.refresh();
  };

  return (
    <main className="shp-login" id="contenido">
      <div className="a-card">
        <div className="stack g2" style={{ alignItems: "center", textAlign: "center" }}>
          <p className="shp-logo"><ShopinLogo height={40} /></p>
          <h1 className="a-h1" style={{ fontSize: 22 }}>Crea tu contraseña</h1>
        </div>
        {step === "checking" && <p className="a-sub" aria-busy="true">Revisando el enlace…</p>}
        {step === "expired" && (
          <div className="stack g4">
            <p className="a-sub">El enlace venció o ya se usó. Pide otro desde «¿Olvidaste tu contraseña?».</p>
            <Link className="a-btn primary" href="/shopin">Volver a ingresar</Link>
          </div>
        )}
        {step === "form" && (
          <form className="stack g4" onSubmit={submit}>
            <p className="a-sub">Si también entras al panel de una tienda, es la misma contraseña: si la cambias aquí, cambia en los dos.</p>
            <PasswordFields idPrefix="s" pass={pass} pass2={pass2} setPass={setPass} setPass2={setPass2} />
            {error && <p className="shp-err" role="alert">{error}</p>}
            <button className="a-btn primary" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar y entrar"}</button>
          </form>
        )}
      </div>
    </main>
  );
}
