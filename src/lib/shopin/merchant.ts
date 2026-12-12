import { serviceClient } from "@/lib/db/service";
import { policiesOf, returnFeesOf } from "@/lib/policies";
import type { Storefront } from "@/lib/types";
import { SCOPES, googleApi } from "./google";

/**
 * Merchant Center automático: cada marca es una subcuenta de la cuenta avanzada de Shopin (MERCHANT_ACCOUNT_ID).
 * Con la cuenta de servicio (administradora de la cuenta avanzada) se crea la subcuenta y se le ponen:
 * datos del negocio, sitio web (y se reclama), envío, política de devoluciones, el feed /feeds/google.xml
 * y los listados gratis. Las subcuentas heredan las condiciones de servicio ya aceptadas en la cuenta avanzada.
 * Queda a mano: enlazar con Google Ads y activar Customer Reviews. Solo servidor, después de shopinAccess() = ok.
 */

const API = "https://merchantapi.googleapis.com";
const SC = [SCOPES.content];

export const merchantParent = () => (process.env.MERCHANT_ACCOUNT_ID ?? "").trim().replace(/^accounts\//, "");
export const merchantConfigured = () => /^\d+$/.test(merchantParent());

export const merchantKey = (slug: string) => `merchant:${slug}`;
export type MerchantLink = { accountId: string; at: string };

export async function brandMerchant(slug: string): Promise<MerchantLink | null> {
  const { data } = await serviceClient().from("platform_settings").select("value").eq("key", merchantKey(slug)).maybeSingle();
  const v = data?.value as Partial<MerchantLink> | undefined;
  return v?.accountId ? { accountId: v.accountId, at: v.at ?? "" } : null;
}

async function saveMerchant(slug: string, link: MerchantLink) {
  await serviceClient().from("platform_settings").upsert({ key: merchantKey(slug), value: link, updated_at: new Date().toISOString() });
}

/**
 * El proyecto de Google Cloud de Shopin debe estar registrado una vez en la cuenta avanzada (si no, la API responde 401).
 * El registro necesita el correo de una persona (no de la cuenta de servicio) como contacto de desarrollador.
 */
async function ensureRegistration(parent: string, developerEmail: string): Promise<{ ok: true; justRegistered: boolean } | { ok: false; error: string }> {
  const got = await googleApi(SC, "GET", `${API}/accounts/v1/accounts/${parent}/developerRegistration`);
  if (got.ok) return { ok: true, justRegistered: false };
  if (got.code !== 401 && got.code !== 404 && got.status !== "UNAUTHENTICATED" && got.status !== "NOT_FOUND") return { ok: false, error: got.error };
  const reg = await googleApi(SC, "POST", `${API}/accounts/v1/accounts/${parent}/developerRegistration:registerGcp`, developerEmail ? { developerEmail } : {});
  if (!reg.ok) return { ok: false, error: `No se pudo registrar Shopin en la Merchant API: ${reg.error}` };
  return { ok: true, justRegistered: true };
}

type Brand = { id: string; slug: string; name: string; www: string; live: boolean };

async function storefrontOf(tenantId: string): Promise<Storefront | null> {
  const { data } = await serviceClient().from("site_docs").select("body").eq("tenant_id", tenantId).eq("kind", "storefront").eq("stage", "published").maybeSingle();
  return (data?.body as Storefront | undefined) ?? null;
}

const micros = (soles: number) => String(Math.round(soles * 1_000_000));
const pen = (soles: number) => ({ amountMicros: micros(soles), currencyCode: "PEN" });

/** Tarifa para Google: la de Textos › Envíos y cambios o la más alta de los distritos (como el feed y el JSON-LD). */
function shippingRate(sf: Storefront): number | null {
  const p = policiesOf(sf);
  if (p.googleShippingRate > 0) return p.googleShippingRate;
  const rates = Object.values(sf.checkout?.deliveryRates ?? {}).filter((r): r is number => typeof r === "number" && r >= 0);
  return rates.length ? Math.max(...rates) : null;
}

export type MerchantSetupResult = { ok: true; accountId: string; created: string[]; warnings: string[] } | { ok: false; message: string };

/** Crea (o completa) la subcuenta de la marca. Se puede repetir: solo agrega lo que falta y actualiza envío y negocio. */
export async function setupMerchant(b: Brand, developerEmail: string): Promise<MerchantSetupResult> {
  const parent = merchantParent();
  if (!merchantConfigured()) return { ok: false, message: "Falta MERCHANT_ACCOUNT_ID (el ID de la cuenta avanzada de Shopin) en el proyecto de Shopin en Vercel." };
  const created: string[] = [];
  const warnings: string[] = [];

  const reg = await ensureRegistration(parent, developerEmail);
  if (!reg.ok) return { ok: false, message: reg.error };
  if (reg.justRegistered) return { ok: false, message: "Shopin quedó registrado en la Merchant API. Google tarda unos 5 minutos en activarlo: vuelve a tocar el botón en un rato." };

  const sf = await storefrontOf(b.id);
  if (!sf) return { ok: false, message: "La marca no tiene textos publicados (Admin › Textos)." };

  // 1. Subcuenta
  let link = await brandMerchant(b.slug);
  if (!link) {
    const r = await googleApi<{ name: string }>(SC, "POST", `${API}/accounts/v1/accounts:createAndConfigure`, {
      account: { accountName: b.name, timeZone: { id: "America/Lima" }, languageCode: "es" },
      service: [{ accountAggregation: {}, provider: `providers/${parent}` }],
    });
    if (!r.ok) return { ok: false, message: r.error };
    link = { accountId: r.data.name.replace("accounts/", ""), at: new Date().toISOString() };
    // Se guarda enseguida: si algo de abajo falla, al repetir no se crea otra subcuenta.
    await saveMerchant(b.slug, link);
    created.push("subcuenta");
  }
  const acc = `${API}/accounts/v1/accounts/${link.accountId}`;
  const site = `https://${b.www}`;

  // 2. Datos del negocio (el teléfono lo verifica Google aparte, por eso no se envía)
  const biz = sf.business;
  const info: Record<string, unknown> = { address: { regionCode: "PE", ...(biz?.address ? { addressLines: [biz.address] } : {}) } };
  const mask = ["address"];
  if (biz?.email) {
    info.customerService = { email: biz.email, uri: `${site}/contacto` };
    mask.push("customer_service");
  }
  const bi = await googleApi(SC, "PATCH", `${acc}/businessInfo?updateMask=${mask.join(",")}`, info);
  if (!bi.ok) warnings.push(`Datos del negocio: ${bi.error}`);

  // 3. Sitio web: se declara y se reclama (funciona cuando Search Console ya está verificado con la cuenta de servicio)
  const hp = await googleApi<{ claimed?: boolean }>(SC, "PATCH", `${acc}/homepage?updateMask=uri`, { uri: `${site}/` });
  if (!hp.ok) warnings.push(`Sitio web: ${hp.error}`);
  else if (!hp.data.claimed) {
    const cl = await googleApi(SC, "POST", `${acc}/homepage:claim`, {});
    if (!cl.ok) warnings.push(`Reclamar el sitio: primero verifica Search Console con el botón de arriba y vuelve a tocar este. (${cl.error})`);
    else created.push("sitio reclamado");
  }

  // 4. Envío: una sola tarifa para todo Perú (Merchant Center no admite zonas en Perú)
  const p = policiesOf(sf);
  const rate = shippingRate(sf);
  if (rate == null) warnings.push("Envío: falta la tarifa (Textos › Envíos y cambios › Costo de envío para Google, o los distritos).");
  else {
    const cur = await googleApi<{ etag?: string }>(SC, "GET", `${acc}/shippingSettings`);
    const sh = await googleApi(SC, "POST", `${acc}/shippingSettings:insert`, {
      ...(cur.ok && cur.data.etag ? { etag: cur.data.etag } : {}),
      services: [
        {
          serviceName: "Delivery",
          active: true,
          deliveryCountries: ["PE"],
          currencyCode: "PEN",
          deliveryTime: {
            minHandlingDays: p.handlingDaysMin,
            maxHandlingDays: p.handlingDaysMax,
            minTransitDays: p.transitDaysMin,
            maxTransitDays: p.transitDaysMax,
          },
          rateGroups: [{ applicableShippingLabels: [], singleValue: { flatRate: pen(rate) } }],
        },
      ],
    });
    if (!sh.ok) warnings.push(`Envío: ${sh.error}`);
  }

  // 5. Devoluciones (solo se crea si no hay ninguna; si la marca cambia sus reglas, se edita en Merchant Center)
  const rp = await googleApi<{ onlineReturnPolicies?: unknown[] }>(SC, "GET", `${acc}/onlineReturnPolicies`);
  if (rp.ok && !(rp.data.onlineReturnPolicies ?? []).length) {
    const fees = returnFeesOf(p);
    const fee = fees.remorse === "free" ? { type: "FIXED", fixedFee: pen(0) } : fees.remorse === "fixed" ? { type: "FIXED", fixedFee: pen(p.returnShippingFee) } : { type: "CUSTOMER_PAYING_ACTUAL_FEE" };
    const r = await googleApi(SC, "POST", `${acc}/onlineReturnPolicies`, {
      label: "default",
      countries: ["PE"],
      policy: p.returnsAccepted ? { type: "NUMBER_OF_DAYS_AFTER_DELIVERY", days: String(p.returnDays) } : { type: "NO_RETURNS" },
      returnPolicyUri: `${site}/cambios-y-devoluciones`,
      itemConditions: ["NEW"],
      // Con cambios aceptados Google exige: returnMethods (el cliente lo envía por courier = BY_MAIL), y con BY_MAIL
      // returnLabelSource (la etiqueta la pone el cliente) y processRefundDays (días para procesar; usamos los de cambio).
      ...(p.returnsAccepted
        ? {
            returnMethods: ["BY_MAIL"],
            returnLabelSource: "CUSTOMER_RESPONSIBILITY",
            processRefundDays: Math.max(1, Number(p.returnDays) || 7),
            returnShippingFee: fee,
            acceptDefectiveOnly: p.returnsOnlyDefects,
          }
        : {}),
    });
    if (!r.ok) warnings.push(`Devoluciones: ${r.error}`);
    else created.push("devoluciones");
  } else if (!rp.ok) warnings.push(`Devoluciones: ${rp.error}`);

  // 6. Feed diario de la tienda
  const feedUri = `${site}/feeds/google.xml`;
  const ds = await googleApi<{ dataSources?: { fileInput?: { fetchSettings?: { fetchUri?: string } } }[] }>(SC, "GET", `${API}/datasources/v1/accounts/${link.accountId}/dataSources`);
  const hasFeed = ds.ok && (ds.data.dataSources ?? []).some((d) => d.fileInput?.fetchSettings?.fetchUri === feedUri);
  if (ds.ok && !hasFeed) {
    const r = await googleApi(SC, "POST", `${API}/datasources/v1/accounts/${link.accountId}/dataSources`, {
      displayName: `Tienda ${b.name}`,
      primaryProductDataSource: { contentLanguage: "es", feedLabel: "PE", countries: ["PE"] },
      fileInput: {
        fetchSettings: { enabled: true, fetchUri: feedUri, timeOfDay: { hours: 5 }, timeZone: "America/Lima", frequency: "FREQUENCY_DAILY" },
      },
    });
    if (!r.ok) warnings.push(`Feed: ${r.error}`);
    else created.push("feed diario");
  } else if (!ds.ok) warnings.push(`Feed: ${ds.error}`);
  if (!b.live) warnings.push("La tienda aún está en demo: el feed sale vacío hasta pasar a producción, y Google lo vuelve a leer cada día.");

  // 7. Listados gratis
  const fl = await googleApi(SC, "POST", `${acc}/programs/free-listings:enable`, {});
  if (!fl.ok && fl.status !== "ALREADY_EXISTS") warnings.push(`Listados gratis: ${fl.error}`);

  // Customer Reviews (Merchant ID en Admin › SEO) no se activa solo: primero hay que inscribir la subcuenta en ese programa.
  return { ok: true, accountId: link.accountId, created, warnings };
}
