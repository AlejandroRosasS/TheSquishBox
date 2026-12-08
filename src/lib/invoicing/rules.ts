/**
 * Reglas puras de los comprobantes de los planes (sin base ni red: se prueban en scripts/test-invoicing.mts).
 * Fase 1: el contador emite a mano en SUNAT SOL y registra en Shopin la serie y el número que le dio SOL.
 */

export type ReceiptType = "boleta" | "factura";

/** Datos del comprobante que deja la marca al pagar (Ajustes › Suscripción). */
export type ReceiptData = { type: ReceiptType; docType: string; doc: string; name: string; address: string };

/** Catálogo 06 de SUNAT (tipo de documento del receptor) que usamos. */
export const DOC_TYPES: Record<string, string> = { "6": "RUC", "1": "DNI", "4": "Carné de extranjería", "7": "Pasaporte", "0": "Sin documento" };

/** RUC peruano: 11 dígitos, empieza en 10, 15, 16, 17 o 20, y dígito verificador módulo 11. */
export function validRuc(v: string): boolean {
  if (!/^(10|15|16|17|20)\d{9}$/.test(v)) return false;
  const w = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2];
  const sum = w.reduce((s, x, i) => s + x * Number(v[i]), 0);
  const check = (11 - (sum % 11)) % 10;
  return check === Number(v[10]);
}

/** Valida y limpia lo que escribió la marca. Devuelve el texto del error si algo falta. */
export function normalizeReceipt(raw: Partial<ReceiptData> | undefined): ReceiptData | string {
  const type: ReceiptType = raw?.type === "factura" ? "factura" : "boleta";
  const doc = String(raw?.doc ?? "").replace(/\s+/g, "").toUpperCase().slice(0, 15);
  const name = String(raw?.name ?? "").replace(/\s+/g, " ").trim().slice(0, 150);
  const address = String(raw?.address ?? "").replace(/\s+/g, " ").trim().slice(0, 200);
  if (type === "factura") {
    if (!validRuc(doc)) return "Para factura escribe un RUC válido (11 dígitos).";
    if (name.length < 3) return "Para factura escribe la razón social.";
    return { type, docType: "6", doc, name, address };
  }
  // Boleta: el documento es opcional (montos chicos); si va, que sea coherente.
  let docType = String(raw?.docType ?? "");
  if (!doc) docType = "0";
  else if (!docType || docType === "0" || docType === "6") docType = /^\d{8}$/.test(doc) ? "1" : "4";
  if (docType === "1" && !/^\d{8}$/.test(doc)) return "El DNI tiene 8 dígitos.";
  if ((docType === "4" || docType === "7") && !/^[A-Z0-9]{6,12}$/.test(doc)) return "Revisa el número de documento.";
  if (!["0", "1", "4", "7"].includes(docType)) return "Tipo de documento no válido.";
  return { type, docType, doc, name, address };
}

/** Separa el IGV (18 %) de un total que ya lo incluye. Igual que billing_charge_paid() en la base. */
export function splitIgv(total: number): { base: number; igv: number } {
  const cents = Math.round(total * 100);
  const base = Math.round(cents / 1.18);
  return { base: base / 100, igv: (cents - base) / 100 };
}

/**
 * Serie que registra el contador. SOL usa E001… para facturas y EB01… para boletas; se aceptan también
 * series F/B por si el contador emite desde otro sistema propio, pero nunca las reservadas para la emisión
 * automática de Shopin (fase 2), que llevan su propio contador.
 */
export function checkSeries(type: ReceiptType, raw: string, autoSeries: Partial<Record<ReceiptType, string>> = {}): { ok: true; series: string } | { ok: false; message: string } {
  const s = raw.trim().toUpperCase();
  const pattern = type === "factura" ? /^(E\d{3}|F[A-Z0-9]{3})$/ : /^(EB\d{2}|B[A-Z0-9]{3})$/;
  if (!pattern.test(s)) {
    return { ok: false, message: type === "factura" ? "La serie de una factura es de 4 caracteres y empieza con E (SOL, p. ej. E001) o F." : "La serie de una boleta es de 4 caracteres y empieza con EB (SOL, p. ej. EB01) o B." };
  }
  const reserved = Object.values(autoSeries).filter(Boolean).map((x) => String(x).toUpperCase());
  if (reserved.includes(s)) return { ok: false, message: `La serie ${s} es de la emisión automática de Shopin. Usa la serie que te dio SOL.` };
  return { ok: true, series: s };
}

export function checkNumber(raw: string): number | null {
  const t = raw.trim().replace(/^0+(?=\d)/, "");
  if (!/^\d{1,8}$/.test(t)) return null;
  const n = Number(t);
  return n >= 1 ? n : null;
}

/** Correos del contador: separados por coma, espacio o salto de línea. */
export function parseEmails(raw: string): string[] | string {
  const list = [...new Set(raw.split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter(Boolean))];
  const bad = list.find((x) => !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(x));
  if (bad) return `Revisa el correo «${bad}».`;
  if (list.length > 5) return "Hasta 5 correos.";
  return list;
}

export type InvoiceStatus = "pending" | "manual" | "auto" | "issued" | "skipped";

export const STATUS_LABEL: Record<InvoiceStatus, string> = {
  pending: "Pendiente",
  manual: "En emisión manual",
  auto: "En emisión automática",
  issued: "Emitido",
  skipped: "No se emite",
};

/** Clase de la pastilla de estado (admin.css). */
export const STATUS_CLASS: Record<InvoiceStatus, string> = { pending: "pend", manual: "prep", auto: "transito", issued: "publicado", skipped: "borrador" };

/** Un caso tomado hace más de estas horas sin registrar el resultado se marca «para revisar». */
export const STALE_HOURS = 48;

export const isStale = (status: InvoiceStatus, claimedAt: string | null, now: number) =>
  (status === "manual" || status === "auto") && claimedAt != null && now - Date.parse(claimedAt) > STALE_HOURS * 3_600_000;

/** Espera antes de reintentar el correo al contador: 15 min, 30, 1 h, 2 h… hasta 12 h. */
export function noticeRetryDue(attempts: number, lastAt: string | null, now: number): boolean {
  if (!lastAt) return true;
  const wait = Math.min(15 * 2 ** Math.max(0, attempts - 1), 720) * 60_000;
  return now - Date.parse(lastAt) >= wait;
}

export const docLabel = (type: string, series: string | null, number: number | null) =>
  series && number ? `${type === "factura" ? "Factura" : "Boleta"} ${series}-${number}` : type === "factura" ? "Factura" : "Boleta";
