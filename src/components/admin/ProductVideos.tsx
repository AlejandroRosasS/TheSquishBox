"use client";

import { PlanCheckout, useTenantBilling } from "./PlanCheckout";

import { useCallback, useEffect, useRef, useState } from "react";
import type { AdminProduct } from "@/lib/admin/types";
import { IDEAL_VIDEO_MB, MAX_VIDEO_MB, NO_VIDEO, VIDEO_ACCEPT, planFromRpc, quotaLeftMb, storagePath, type VideoPlan } from "@/lib/video";
import { useAdmin, useAdminCatalog } from "./AdminContext";
import { useAdminMedia } from "./AdminMedia";
import { useDb } from "./DbContext";
import { HelpLink } from "./HelpLink";
import { AIPlay, AIUpload } from "./AdminIcons";

/**
 * Módulo de videos (pagado, lo activa la plataforma por marca).
 * `plan.enabled` = la marca lo tiene. Lo usado se mide en la base (suma de los .mp4 de la marca).
 */
export function useVideoPlan(): { plan: VideoPlan; loading: boolean; reload: () => void } {
  const { bundle } = useAdmin();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const [plan, setPlan] = useState<VideoPlan>(NO_VIDEO);
  const [loading, setLoading] = useState(true);
  const slug = bundle.tenant.slug;
  const reload = useCallback(() => {
    if (!client) {
      setLoading(false);
      return;
    }
    client.rpc("video_plan", { tenant_slug: slug }).then(({ data, error }) => {
      setPlan(error ? NO_VIDEO : planFromRpc(data));
      setLoading(false);
    });
  }, [client, slug]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- consulta a la base al abrir
    reload();
  }, [reload]);
  return { plan, loading, reload };
}

const mb = (n: number) => (n >= 1000 ? `${(n / 1024).toFixed(1)} GB` : `${Math.round(n)} MB`);

/** Saca una foto del video (para la portada que se ve antes de tocar «Ver video»). */
async function posterOf(file: File): Promise<{ poster: File; seconds: number }> {
  const url = URL.createObjectURL(file);
  try {
    const v = document.createElement("video");
    v.muted = true;
    v.playsInline = true;
    v.preload = "auto";
    v.src = url;
    await new Promise<void>((res, rej) => {
      v.onloadeddata = () => res();
      v.onerror = () => rej(new Error("No pudimos abrir este video. Usa un MP4 (H.264)."));
    });
    const seconds = v.duration || 0;
    await new Promise<void>((res) => {
      v.onseeked = () => res();
      v.currentTime = Math.min(0.5, seconds / 2);
    });
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d")?.drawImage(v, 0, 0);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.88));
    if (!blob) throw new Error("No pudimos sacar la portada del video.");
    return { poster: new File([blob], file.name.replace(/\.\w+$/, "") + "-portada.jpg", { type: "image/jpeg" }), seconds };
  } finally {
    URL.revokeObjectURL(url);
  }
}

const uid = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`);

/**
 * Debajo de las fotos del producto: subir video (si la marca tiene el módulo) o el aviso de que es un adicional.
 * `onAdd` recibe el video ya subido con su portada (que se agrega como foto).
 */
export function ProductVideoTools({ product: p, plan, onAdd, onPlanChange }: {
  product: AdminProduct;
  plan: VideoPlan;
  onAdd: (video: { src: string; poster: string }) => void;
  onPlanChange: () => void;
}) {
  const { bundle } = useAdmin();
  const { catalog } = useAdminCatalog();
  const { upload } = useAdminMedia();
  const db = useDb();
  const client = db?.state.phase === "ready" ? db.client : null;
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ kind: "error" | "info"; text: string } | null>(null);
  const [orphans, setOrphans] = useState<{ paths: string[]; mb: number }>({ paths: [], mb: 0 });
  const slug = bundle.tenant.slug;

  // Videos subidos que ya no usa ningún producto guardado: ocupan cupo, se pueden borrar.
  const findOrphans = useCallback(async () => {
    if (!client || !plan.enabled) return;
    const { data } = await client.storage.from("media").list(`${slug}/video`, { limit: 1000 });
    const used = new Set(catalog.products.flatMap((x) => [...(x.videos ?? []), ...(x.igVideos ?? [])]).map((v) => storagePath(v.src)));
    if (p.videos) for (const v of p.videos) used.add(storagePath(v.src));
    const free = (data ?? []).filter((f) => /\.mp4$/i.test(f.name) && !used.has(`${slug}/video/${f.name}`));
    setOrphans({ paths: free.map((f) => `${slug}/video/${f.name}`), mb: free.reduce((a, f) => a + (Number(f.metadata?.size) || 0), 0) / 1048576 });
  }, [client, plan.enabled, slug, catalog.products, p.videos]);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- consulta al storage; el estado se fija al responder
    void findOrphans();
  }, [findOrphans]);

  if (!plan.enabled) return <VideosUpsell />;

  const left = quotaLeftMb(plan);
  const pct = plan.quotaMb ? Math.min(100, Math.round((plan.usedMb / plan.quotaMb) * 100)) : 100;

  const pick = async (file: File) => {
    setMsg(null);
    if (!client) return;
    if (file.type !== VIDEO_ACCEPT) return setMsg({ kind: "error", text: "Usa un video MP4." });
    const size = file.size / 1048576;
    if (size > MAX_VIDEO_MB) return setMsg({ kind: "error", text: `El video pesa ${Math.round(size)} MB. El máximo es ${MAX_VIDEO_MB} MB.` });
    if (size > left) return setMsg({ kind: "error", text: `No te alcanza el espacio: te quedan ${mb(left)} y el video pesa ${mb(size)}.` });
    setBusy(true);
    try {
      const { poster, seconds } = await posterOf(file);
      const path = `${slug}/video/${uid()}.mp4`;
      const { error } = await client.storage.from("media").upload(path, file, { contentType: VIDEO_ACCEPT, cacheControl: "31536000" });
      if (error) throw new Error(/row-level|policy|403/i.test(error.message) ? "Tu plan no permite subir más videos (revisa tu espacio)." : `No se pudo subir (${error.message}).`);
      const { added, errors } = await upload([poster]);
      if (!added[0]) throw new Error(errors[0] ?? "No se pudo guardar la portada.");
      onAdd({ src: client.storage.from("media").getPublicUrl(path).data.publicUrl, poster: added[0] });
      onPlanChange();
      const notes = [
        size > IDEAL_VIDEO_MB ? `Pesa ${Math.round(size)} MB: con menos de ${IDEAL_VIDEO_MB} MB carga más rápido en celular.` : "",
        seconds && (seconds < 6 || seconds > 240) ? "Google Shopping solo usa videos de 6 segundos a 4 minutos (en la tienda se ve igual)." : "",
      ].filter(Boolean);
      setMsg({ kind: "info", text: ["Video agregado. Toca Guardar para que se vea en la tienda.", ...notes].join(" ") });
    } catch (e) {
      setMsg({ kind: "error", text: e instanceof Error ? e.message : "No se pudo subir el video." });
    } finally {
      setBusy(false);
    }
  };

  const freeUp = async () => {
    if (!client || !orphans.paths.length) return;
    await client.storage.from("media").remove(orphans.paths);
    onPlanChange();
    void findOrphans();
  };

  return (
    <div className="stack g2">
      <div className="row g2 wrap-row" style={{ alignItems: "center" }}>
        <button className="a-btn sm" type="button" disabled={busy || left <= 0} onClick={() => input.current?.click()}>
          <AIUpload size="sm" /> {busy ? "Subiendo video…" : "Subir video"}
        </button>
        <input ref={input} type="file" accept={VIDEO_ACCEPT} hidden onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void pick(f); }} />
        <span className="a-cap">
          Videos: {mb(plan.usedMb)} de {mb(plan.quotaMb)} usados
          <span className="vbar" aria-hidden="true"><span style={{ width: `${pct}%` }} /></span>
        </span>
        <HelpLink label="¿Cómo funcionan?" title="Videos en tus productos">
          <p>El video se pega a una foto del producto: en la tienda se ve esa foto con un botón «Ver video», y el video recién carga cuando lo tocan. Así tu tienda sigue cargando rápido.</p>
          <p>Los reels de Instagram se traen solos al sincronizar (si Instagram no comparte el video, por ejemplo por la música, queda solo la portada).</p>
          <p>Ideal: MP4 vertical (4:5 o 9:16), de 6 segundos a 4 minutos y menos de {IDEAL_VIDEO_MB} MB. Máximo {MAX_VIDEO_MB} MB por video.</p>
          <p>La portada del producto siempre es una foto: Google Shopping la exige.</p>
        </HelpLink>
      </div>
      {plan.enabled && !plan.serving && (
        <p className="a-cap">
          Este mes tus videos ya se reprodujeron hasta el tope de tu plan. Tu tienda muestra solo las fotos y los videos vuelven el primer día del mes siguiente.
        </p>
      )}
      {orphans.paths.length > 0 && (
        <p className="a-cap">
          Tienes {orphans.paths.length} {orphans.paths.length === 1 ? "video" : "videos"} que ya no usa ningún producto ({mb(orphans.mb)}).{" "}
          <button className="a-help" type="button" onClick={freeUp}>Borrarlos y liberar espacio</button>
        </p>
      )}
      {msg && <p className={msg.kind === "error" ? "a-err" : "a-cap"} role={msg.kind === "error" ? "alert" : "status"}>{msg.text}</p>}
    </div>
  );
}

/** Sin videos: invita a pasar a Deluxe. Con el cobro prendido, abre el pop-up de pago (solo dueños pueden pagar). */
function VideosUpsell() {
  const { billing } = useTenantBilling();
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState<string | null>(null);
  const canPay = Boolean(billing?.enabled);
  return (
    <div className="photo-src" role="note">
      <span className="row g2">
        <AIPlay size="sm" />
        <span>
          <b>Videos en tus productos</b>
          <span className="a-cap" style={{ display: "block" }}>
            {done ?? (canPay
              ? "Viene en el plan Deluxe: muestra tus reels en la galería del producto. Pásate y sube tu video al toque."
              : "Viene en el plan Deluxe: muestra tus reels en la galería del producto. Pídelo a quien administra tu tienda para activarlo.")}
          </span>
        </span>
      </span>
      {canPay && !done && <button type="button" className="a-btn sm primary" onClick={() => setOpen(true)}>Pasar a Deluxe</button>}
      {open && (
        <PlanCheckout
          plan="deluxe"
          billing={billing}
          onClose={() => setOpen(false)}
          onDone={(m) => { setOpen(false); setDone(`${m} Recargando…`); window.setTimeout(() => window.location.reload(), 1500); }}
        />
      )}
    </div>
  );
}
