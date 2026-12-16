import { serviceClient } from "@/lib/db/service";
import { SCOPES, googleApi } from "./google";

/**
 * Alta automática de Google para una marca, con la cuenta de servicio de Shopin:
 * - Analytics 4: propiedad (Lima, PEN), flujo web, secreto de Measurement Protocol, eventos clave y retención 14 meses.
 * - Search Console: etiqueta de verificación en la tienda, verificación, propiedad agregada y sitemap.
 * Lo que la API no permite (enlazar Search Console con Analytics, Google Ads) queda en la lista de lanzamiento.
 * Solo servidor, después de shopinAccess() = ok.
 */

const ADMIN = "https://analyticsadmin.googleapis.com/v1beta";
const EDIT = [SCOPES.analyticsEdit];

/** Texto exacto que pide Google antes de crear secretos de Measurement Protocol. */
const ACK =
  "I acknowledge that I have the necessary privacy disclosures and rights from my end users for the collection and processing of their data, including the association of such data with the visitation information Google Analytics collects from my site and/or app property.";

type AccountSummary = { account: string; displayName?: string };

/** Cuenta de Analytics donde se crean las propiedades: GA_ACCOUNT_ID o la única que ve la cuenta de servicio. */
async function gaAccount(): Promise<{ ok: true; account: string } | { ok: false; error: string }> {
  const env = process.env.GA_ACCOUNT_ID?.trim();
  if (env) return { ok: true, account: env.startsWith("accounts/") ? env : `accounts/${env}` };
  const r = await googleApi<{ accountSummaries?: AccountSummary[] }>(EDIT, "GET", `${ADMIN}/accountSummaries?pageSize=50`);
  if (!r.ok) return r;
  const list = r.data.accountSummaries ?? [];
  if (list.length === 1) return { ok: true, account: list[0].account };
  if (!list.length) return { ok: false, error: "La cuenta de servicio no ve ninguna cuenta de Analytics: agrégala como Editor en Administrar › Gestión de acceso a la cuenta." };
  return { ok: false, error: `La cuenta de servicio ve ${list.length} cuentas de Analytics (${list.map((a) => a.displayName ?? a.account).join(", ")}). Pon GA_ACCOUNT_ID en el proyecto de Shopin.` };
}

type Stream = { name: string; type?: string; webStreamData?: { measurementId?: string; defaultUri?: string } };

const already = (e: { status?: string; code?: number }) => e.status === "ALREADY_EXISTS" || e.code === 409;

/** Guarda un valor en el documento SEO de la marca (borrador y publicado), sin tocar lo demás. */
export async function setSeoField(tenantId: string, patch: Record<string, unknown>) {
  const db = serviceClient();
  const { data: docs } = await db.from("site_docs").select("stage, body").eq("tenant_id", tenantId).eq("kind", "seo");
  for (const d of docs ?? []) {
    await db
      .from("site_docs")
      .update({ body: { ...(d.body as object), ...patch }, updated_at: new Date().toISOString() })
      .eq("tenant_id", tenantId)
      .eq("kind", "seo")
      .eq("stage", d.stage);
  }
}

export type GaSetupResult = { ok: true; propertyId: string; measurementId: string; created: string[]; warnings: string[] } | { ok: false; message: string };

/**
 * Deja lista la medición de una marca. Se puede repetir: reutiliza la propiedad guardada en la Ficha
 * y solo crea lo que falta.
 */
export async function setupAnalytics(b: { id: string; name: string }, host: string): Promise<GaSetupResult> {
  const db = serviceClient();
  const created: string[] = [];
  const warnings: string[] = [];
  const { data: acct } = await db.from("tenant_accounts").select("ga_property_id").eq("tenant_id", b.id).maybeSingle();
  let propertyId = (acct?.ga_property_id as string | null) ?? null;

  if (!propertyId) {
    const account = await gaAccount();
    if (!account.ok) return { ok: false, message: account.error };
    const p = await googleApi<{ name: string }>(EDIT, "POST", `${ADMIN}/properties`, {
      parent: account.account,
      displayName: b.name,
      timeZone: "America/Lima",
      currencyCode: "PEN",
      industryCategory: "SHOPPING",
    });
    if (!p.ok) return { ok: false, message: p.error };
    propertyId = p.data.name.replace("properties/", "");
    // Se guarda enseguida: si algo de abajo falla, al repetir no se crea otra propiedad.
    await db.from("tenant_accounts").upsert({ tenant_id: b.id, ga_property_id: propertyId, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
    created.push("propiedad");
  }
  const prop = `properties/${propertyId}`;

  const streams = await googleApi<{ dataStreams?: Stream[] }>(EDIT, "GET", `${ADMIN}/${prop}/dataStreams`);
  if (!streams.ok) return { ok: false, message: streams.error };
  let stream = (streams.data.dataStreams ?? []).find((s) => s.type === "WEB_DATA_STREAM");
  if (!stream) {
    const s = await googleApi<Stream>(EDIT, "POST", `${ADMIN}/${prop}/dataStreams`, {
      type: "WEB_DATA_STREAM",
      displayName: host,
      webStreamData: { defaultUri: `https://${host}` },
    });
    if (!s.ok) return { ok: false, message: s.error };
    stream = s.data;
    created.push("flujo web");
  }
  const measurementId = stream.webStreamData?.measurementId;
  if (!measurementId) return { ok: false, message: "Google no devolvió el ID G- del flujo web." };

  // Secreto de Measurement Protocol: las compras con pago confirmado van desde el servidor.
  const { data: secretRow } = await db.from("analytics_secrets").select("tenant_id").eq("tenant_id", b.id).maybeSingle();
  if (!secretRow) {
    const ack = await googleApi(EDIT, "POST", `${ADMIN}/${prop}:acknowledgeUserDataCollection`, { acknowledgement: ACK });
    if (!ack.ok) warnings.push(`Aceptación de datos: ${ack.error}`);
    const sec = await googleApi<{ secretValue?: string }>(EDIT, "POST", `${ADMIN}/${stream.name}/measurementProtocolSecrets`, { displayName: "Shopin (compras confirmadas)" });
    if (!sec.ok || !sec.data.secretValue) warnings.push(`Secreto de Measurement Protocol: ${sec.ok ? "Google no devolvió el valor" : sec.error}`);
    else {
      const { error } = await db
        .from("analytics_secrets")
        .upsert({ tenant_id: b.id, ga_api_secret: sec.data.secretValue, updated_at: new Date().toISOString() }, { onConflict: "tenant_id" });
      if (error) warnings.push(`No se guardó el secreto: ${error.message}`);
      else created.push("secreto de compras");
    }
  }

  // Eventos clave: purchase viene marcado; generate_lead (Contacto) se marca aquí.
  for (const eventName of ["purchase", "generate_lead"]) {
    const k = await googleApi(EDIT, "POST", `${ADMIN}/${prop}/keyEvents`, { eventName, countingMethod: "ONCE_PER_EVENT" });
    if (k.ok) created.push(`evento clave ${eventName}`);
    else if (!already(k) && eventName !== "purchase") warnings.push(`Evento clave ${eventName}: ${k.error}`);
  }

  const ret = await googleApi(EDIT, "PATCH", `${ADMIN}/${prop}/dataRetentionSettings?updateMask=eventDataRetention`, { eventDataRetention: "FOURTEEN_MONTHS" });
  if (!ret.ok) warnings.push(`Retención de 14 meses: ${ret.error}`);

  await setSeoField(b.id, { analyticsId: measurementId });
  return { ok: true, propertyId, measurementId, created, warnings };
}

const SV = "https://www.googleapis.com/siteVerification/v1";
const WM = "https://www.googleapis.com/webmasters/v3";

/** Pide a Google la etiqueta de verificación (método META) para https://<host>/ y la guarda en el SEO de la marca. */
export async function prepareSearchConsole(tenantId: string, host: string): Promise<{ ok: true; content: string } | { ok: false; message: string }> {
  const r = await googleApi<{ token?: string }>([SCOPES.siteVerification], "POST", `${SV}/token`, {
    site: { type: "SITE", identifier: `https://${host}/` },
    verificationMethod: "META",
  });
  if (!r.ok) return { ok: false, message: r.error };
  // Google devuelve la etiqueta completa: <meta name="google-site-verification" content="…">.
  const content = /content="([^"]+)"/.exec(r.data.token ?? "")?.[1] ?? r.data.token ?? "";
  if (!content) return { ok: false, message: "Google no devolvió la etiqueta de verificación." };
  await setSeoField(tenantId, { googleVerification: content });
  return { ok: true, content };
}

/**
 * Verifica https://<host>/ en Search Console (la tienda ya debe mostrar la etiqueta), deja como propietarios
 * a la cuenta de servicio y a `owners`, y agrega la propiedad.
 */
export async function verifySearchConsole(host: string, owners: string[]): Promise<{ ok: true } | { ok: false; message: string }> {
  const site = { type: "SITE", identifier: `https://${host}/` };
  const v = await googleApi<{ id: string; owners?: string[] }>([SCOPES.siteVerification], "POST", `${SV}/webResource?verificationMethod=META`, { site });
  if (!v.ok) {
    return {
      ok: false,
      message: /verification token could not be found|could not be verified|failed/i.test(v.error)
        ? `Google todavía no ve la etiqueta en https://${host}/. Revisa que el dominio ya apunte a Vercel y vuelve a intentar en unos minutos. (Google: ${v.error})`
        : v.error,
    };
  }
  const all = [...new Set([...(v.data.owners ?? []), ...owners.filter(Boolean)])];
  if (all.length > (v.data.owners ?? []).length) {
    const u = await googleApi([SCOPES.siteVerification], "PUT", `${SV}/webResource/${encodeURIComponent(v.data.id)}`, { site, owners: all });
    if (!u.ok) return { ok: false, message: `Verificado, pero no se pudo agregar a ${owners.join(", ")} como propietario: ${u.error}` };
  }
  const add = await googleApi([SCOPES.webmasters], "PUT", `${WM}/sites/${encodeURIComponent(`https://${host}/`)}`);
  if (!add.ok) return { ok: false, message: `Verificado, pero Search Console no agregó la propiedad: ${add.error}` };
  return { ok: true };
}

/** Envía el sitemap de la tienda a Search Console (solo con la tienda ya en producción). */
export async function submitSitemap(host: string): Promise<{ ok: true } | { ok: false; message: string }> {
  const siteUrl = encodeURIComponent(`https://${host}/`);
  const feed = encodeURIComponent(`https://${host}/sitemap.xml`);
  const r = await googleApi([SCOPES.webmasters], "PUT", `${WM}/sites/${siteUrl}/sitemaps/${feed}`);
  return r.ok ? { ok: true } : { ok: false, message: r.error };
}

/** Pide a la tienda que vuelva a leer sus documentos (con el CRON_SECRET de la marca). */
export async function refreshStoreAt(host: string, secret: string | null): Promise<boolean> {
  if (!secret) return false;
  try {
    const res = await fetch(`https://${host}/api/store/refresh`, { method: "POST", headers: { authorization: `Bearer ${secret}` }, signal: AbortSignal.timeout(8000), cache: "no-store" });
    return res.ok;
  } catch {
    return false;
  }
}
