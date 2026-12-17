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
