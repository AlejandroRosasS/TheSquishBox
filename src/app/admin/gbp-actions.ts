"use server";

import { currentMember } from "@/lib/instagram/auth";
import { placeDetails, placesReady, searchPlaces, type PlaceDetails, type PlaceHit } from "@/lib/shopin/places";

/**
 * Admin › Tiendas físicas › «Revisar mi ficha de Google»: busca la ficha del local en Google Maps y la lee
 * (Places API, ficha pública). No toca el Perfil de Empresa: solo lee. Cualquier miembro del equipo.
 * La llave es GOOGLE_PLACES_API_KEY (variable compartida del team en Vercel).
 */

type Fail = { ok: false; message: string };
const OFF = "La revisión con Google Maps aún no está activa en tu tienda. Escríbele a Shopin.";

/** Sí o no: para mostrar el botón o el aviso de «aún no activa». */
export async function gbpReadyAction(): Promise<boolean> {
  return !!(await currentMember()) && placesReady();
}

export async function findLocalPlaceAction(query: string): Promise<{ ok: true; hits: PlaceHit[] } | Fail> {
  if (!(await currentMember())) return { ok: false, message: "Inicia sesión con una cuenta del equipo." };
  if (!placesReady()) return { ok: false, message: OFF };
  return searchPlaces(String(query ?? ""));
}

export async function checkLocalPlaceAction(placeId: string): Promise<{ ok: true; place: PlaceDetails } | Fail> {
  if (!(await currentMember())) return { ok: false, message: "Inicia sesión con una cuenta del equipo." };
  if (!placesReady()) return { ok: false, message: OFF };
  return placeDetails(String(placeId ?? ""));
}
