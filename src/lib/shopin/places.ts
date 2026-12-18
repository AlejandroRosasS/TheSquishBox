import { googleToken, serviceAccount } from "./google";

/**
 * Buscar el negocio de una marca en Google Maps (Places API, Text Search) para armar su link de reseñas.
 * No necesita acceso al Perfil de Empresa del cliente: el link se arma con el Place ID, que es público.
 * Autenticación: GOOGLE_PLACES_API_KEY (llave restringida a «Places API (New)») o, si no está,
 * la cuenta de servicio de Shopin (GA_SERVICE_ACCOUNT) cobrando al proyecto de la cuenta de servicio.
 * Solo servidor.
 */

export type PlaceHit = { id: string; name: string; address: string; mapsUrl: string | null };

/** Link oficial para que el cliente escriba una reseña en Google, a partir del Place ID. */
export const reviewLinkFor = (placeId: string) => `https://search.google.com/local/writereview?placeid=${encodeURIComponent(placeId)}`;

/** Los Place ID son letras, números, «_» y «-». */
export const isPlaceId = (v: string) => /^[A-Za-z0-9_-]{10,300}$/.test(v);

async function authHeaders(): Promise<Record<string, string> | null> {
  const key = process.env.GOOGLE_PLACES_API_KEY?.trim();
  if (key) return { "X-Goog-Api-Key": key };
  const sa = serviceAccount();
  const project = projectOfServiceAccount();
  if (!sa || !project) return null;
  return { authorization: `Bearer ${await googleToken(sa, ["https://www.googleapis.com/auth/cloud-platform"])}`, "X-Goog-User-Project": project };
}

function projectOfServiceAccount(): string | null {
  try {
    const j = JSON.parse(process.env.GA_SERVICE_ACCOUNT ?? "") as { project_id?: string };
    return j.project_id ?? null;
  } catch {
    return null;
  }
}

export async function searchPlaces(query: string, regionCode = "PE"): Promise<{ ok: true; hits: PlaceHit[] } | { ok: false; message: string }> {
  const q = query.trim().slice(0, 200);
  if (q.length < 3) return { ok: false, message: "Escribe el nombre del negocio como sale en Google Maps." };
  try {
    const auth = await authHeaders();
    if (!auth) return { ok: false, message: "Falta GOOGLE_PLACES_API_KEY (o GA_SERVICE_ACCOUNT) en el proyecto de Shopin en Vercel." };
    const res = await fetch("https://places.googleapis.com/v1/places:searchText", {
      method: "POST",
      headers: {
        ...auth,
        "content-type": "application/json",
        "X-Goog-FieldMask": "places.id,places.displayName,places.formattedAddress,places.googleMapsUri",
      },
      body: JSON.stringify({ textQuery: q, languageCode: "es", regionCode, pageSize: 5 }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    const j = (await res.json().catch(() => ({}))) as {
      places?: { id?: string; displayName?: { text?: string }; formattedAddress?: string; googleMapsUri?: string }[];
      error?: { message?: string; status?: string };
    };
    if (!res.ok) {
      const msg = j.error?.message ?? `Google respondió ${res.status}.`;
      console.error(`[shopin/places] ${res.status} ${j.error?.status ?? ""} ${msg}`);
      if (/has not been used|is disabled|SERVICE_DISABLED|not authorized to use this API|API_KEY_SERVICE_BLOCKED/i.test(msg))
        return { ok: false, message: `Falta activar «Places API (New)» en Google Cloud (proyecto de Shopin). (Google: ${msg})` };
      if (/billing/i.test(msg)) return { ok: false, message: `El proyecto de Google Cloud de Shopin necesita una cuenta de facturación para Places. (Google: ${msg})` };
      return { ok: false, message: msg };
    }
    const hits = (j.places ?? [])
      .filter((p) => p.id && isPlaceId(p.id))
      .map((p) => ({ id: p.id!, name: p.displayName?.text ?? "Sin nombre", address: p.formattedAddress ?? "", mapsUrl: p.googleMapsUri ?? null }));
    return { ok: true, hits };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Google no respondió." };
  }
}

/** Un tramo del horario de Google: day 0 = domingo … 6 = sábado (hora local del negocio). */
export type PlacePoint = { day: number; hour: number; minute: number };
export type PlacePeriod = { open: PlacePoint; close?: PlacePoint };

/** Lo que la ficha pública de Google Maps muestra de un negocio (sin acceso al Perfil de Empresa). */
export type PlaceDetails = {
  id: string;
  name: string;
  address: string;
  phone: string | null;
  website: string | null;
  mapsUrl: string | null;
  /** OPERATIONAL, CLOSED_TEMPORARILY, CLOSED_PERMANENTLY o null si Google no lo dice. */
  status: string | null;
  rating: number | null;
  reviews: number;
  photos: number;
  /** null = la ficha no tiene horario. */
  periods: PlacePeriod[] | null;
  lat: number | null;
  lng: number | null;
};

const DETAIL_FIELDS = [
  "id", "displayName", "formattedAddress", "nationalPhoneNumber", "internationalPhoneNumber", "websiteUri", "googleMapsUri",
  "businessStatus", "rating", "userRatingCount", "regularOpeningHours", "location", "photos",
].join(",");

/** Ficha pública de Google Maps por Place ID (Places API (New), Place Details). */
export async function placeDetails(placeId: string): Promise<{ ok: true; place: PlaceDetails } | { ok: false; message: string }> {
  if (!isPlaceId(placeId)) return { ok: false, message: "Esa ficha de Google no es válida. Vuelve a buscar." };
  try {
    const auth = await authHeaders();
    if (!auth) return { ok: false, message: "La revisión con Google Maps aún no está activa en tu tienda. Escríbele a Shopin." };
    const res = await fetch(`https://places.googleapis.com/v1/places/${encodeURIComponent(placeId)}?languageCode=es&regionCode=PE`, {
      headers: { ...auth, "X-Goog-FieldMask": DETAIL_FIELDS },
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    const j = (await res.json().catch(() => ({}))) as {
      id?: string;
      displayName?: { text?: string };
      formattedAddress?: string;
      nationalPhoneNumber?: string;
      internationalPhoneNumber?: string;
      websiteUri?: string;
      googleMapsUri?: string;
      businessStatus?: string;
      rating?: number;
      userRatingCount?: number;
      regularOpeningHours?: { periods?: PlacePeriod[] };
      location?: { latitude?: number; longitude?: number };
      photos?: unknown[];
      error?: { message?: string; status?: string };
    };
    if (!res.ok) {
      const msg = j.error?.message ?? `Google respondió ${res.status}.`;
      console.error(`[places/details] ${res.status} ${j.error?.status ?? ""} ${msg}`);
      if (res.status === 404 || j.error?.status === "NOT_FOUND") return { ok: false, message: "Google ya no encuentra esa ficha. Vuelve a buscarla." };
      return { ok: false, message: `Google no pudo leer la ficha. (${msg})` };
    }
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
    return {
      ok: true,
      place: {
        id: j.id ?? placeId,
        name: j.displayName?.text ?? "",
        address: j.formattedAddress ?? "",
        phone: j.nationalPhoneNumber ?? j.internationalPhoneNumber ?? null,
        website: j.websiteUri ?? null,
        mapsUrl: j.googleMapsUri ?? null,
        status: j.businessStatus ?? null,
        rating: num(j.rating),
        reviews: num(j.userRatingCount) ?? 0,
        photos: Array.isArray(j.photos) ? j.photos.length : 0,
        periods: Array.isArray(j.regularOpeningHours?.periods) ? j.regularOpeningHours.periods : null,
        lat: num(j.location?.latitude),
        lng: num(j.location?.longitude),
      },
    };
  } catch (e) {
    return { ok: false, message: e instanceof Error ? e.message : "Google no respondió." };
  }
}

/** ¿Hay con qué llamar a Places en este proyecto de Vercel? (llave compartida o cuenta de servicio). */
export const placesReady = () => Boolean(process.env.GOOGLE_PLACES_API_KEY?.trim() || (serviceAccount() && projectOfServiceAccount()));
