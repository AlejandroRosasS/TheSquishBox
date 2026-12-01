import { NextResponse, type NextRequest } from "next/server";
import { getTenantBundle } from "@/lib/tenant";
import { serviceClient, serviceConfigured } from "@/lib/db/service";
import { publicClient } from "@/lib/db/public";
import { formatPrice } from "@/lib/format";
import { customPageByPath, enabledCustomPages } from "@/lib/customPages";
import { BAND_IDS, KIND_LABEL, MODULE_KEY, bandRange, estimate, normalizePublic, type BandId, type Choice } from "@/custom-pages/configurador-arreglos/config";
import { PHOTO_BUCKET, PHOTO_TTL_MS, photoError, uploadPhotos } from "@/custom-pages/configurador-arreglos/server";

export const maxDuration = 30;

type Body = {
  band?: string;
  palette?: string;
  picks?: Choice[];
  idea?: string;
  name?: string;
  phone?: string;
  email?: string;
  date?: string;
  district?: string;
};

const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const bad = (message: string, status = 400) => NextResponse.json({ ok: false, message }, { status });

/**
 * El cliente envía su arreglo (multipart: `data` JSON + hasta 3 `photos`). Se recalcula el precio con los precios
 * PUBLICADOS (no se confía en el del navegador), se suben las fotos al bucket privado y entra a Pedidos como
 * «A medida» (código A-0000) con las mismas alertas que un pedido especial.
 */
export async function POST(req: NextRequest) {
  const bundle = await getTenantBundle();
  const page = enabledCustomPages(bundle.tenant).find((p) => p.key === MODULE_KEY);
  if (!page || !customPageByPath(bundle.tenant, page.path)) return bad("Esta página no está disponible.", 404);
  const data = normalizePublic(bundle.tenant.customPages?.[MODULE_KEY]?.data);
  if (!data) return bad("El configurador aún no está listo.", 409);
  if (!serviceConfigured()) return bad("La tienda no está conectada.", 503);

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return bad("No pudimos leer tu pedido.");
  }
  let body: Body;
  try {
    body = JSON.parse(String(form.get("data") ?? "{}")) as Body;
  } catch {
    return bad("No pudimos leer tu pedido.");
  }
  const files = form.getAll("photos").filter((f): f is File => f instanceof File && f.size > 0);
  const pErr = photoError(files);
  if (pErr) return bad(pErr);

  const bandId = BAND_IDS.find((b) => b === body.band) as BandId | undefined;
  const band = data.bands.find((b) => b.id === bandId);
  if (!bandId || !band) return bad("Elige una banda.");
  const picks = (Array.isArray(body.picks) ? body.picks : []).slice(0, 60).map((p) => ({ id: str(p?.id, 80), qty: Number(p?.qty) }));
  const est = estimate(data, bandId, picks);
  if (!est.lines.some((l) => l.item.kind === "flor")) return bad("Elige al menos una flor.");
  const name = str(body.name, 80);
  const phone = str(body.phone, 20);
  if (name.length < 3) return bad("Escribe tu nombre.");
  if (phone.replace(/\D/g, "").length !== 9) return bad("Escribe un celular de 9 dígitos.");
  const email = str(body.email, 120);
  if (email && !/^\S+@\S+\.\S+$/.test(email)) return bad("Revisa tu correo.");
  const date = /^\d{4}-\d{2}-\d{2}$/.test(str(body.date, 10)) ? str(body.date, 10) : "";
  const palette = data.palettes.find((p) => p.id === body.palette);

  const db = serviceClient();
  let photos: string[] = [];
  try {
    photos = await uploadPhotos(db, bundle.tenant.slug, files);
  } catch {
    return bad("No pudimos subir tus fotos. Inténtalo otra vez o envíalo sin fotos.", 502);
  }

  const party = {
    kind: "arrangement",
    band: { id: band.id, name: band.name, range: bandRange(band, formatPrice) },
    palette: palette?.name ?? "",
    lines: est.lines.map((l) => ({ id: l.item.id, name: l.item.name, kind: KIND_LABEL[l.item.kind], colorName: l.item.colorName, color: l.item.color, unit: l.item.unit, qty: l.qty, price: l.item.price, amount: l.amount })),
    estimate: est.total,
    idea: str(body.idea, 1500),
    refs: [],
    photos,
    photosPurged: false,
    photosUntil: new Date(Date.now() + PHOTO_TTL_MS).toISOString(),
  };
  // Mismo camino que Contacto (la función pública de la base); las fotos ya están en el bucket privado.
  const { data: num, error } = await publicClient().rpc("place_party_request", {
    tenant_slug: bundle.tenant.slug,
    p: { customer: { name, phone, email }, delivery: { ...(date ? { date } : {}), ...(str(body.district, 80) ? { district: str(body.district, 80) } : {}) }, party },
  });
  if (error) {
    if (photos.length) await db.storage.from(PHOTO_BUCKET).remove(photos);
    return bad("No pudimos enviar tu diseño. Inténtalo otra vez.", 502);
  }
  return NextResponse.json({ ok: true, number: Number(num), estimate: est.total });
}
