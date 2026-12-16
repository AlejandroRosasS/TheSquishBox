/**
 * Clientes y recompras (migración 0045). Sin dependencias de servidor: lo usan el admin de la marca y Shopin.
 * · Qué plan abre cada función: platform_settings 'crm_rules' (Shopin › Planes).
 * · Días gratis por marca: tenant_accounts.crm_trial_until (Shopin › Ficha) = todo abierto.
 * · El permiso para promociones se marca en el checkout (todos los planes) o a mano en Clientes.
 */
import type { PlanId } from "@/lib/plans";

export type CrmFeature = "list" | "write" | "export" | "reminder";

export const CRM_FEATURES: { key: CrmFeature; label: string; help: string }[] = [
  { key: "list", label: "Lista de clientes", help: "Admin › Clientes: compras, total, última compra, productos y filtros." },
  { key: "write", label: "«Escribir» por WhatsApp", help: "Mensaje listo con el nombre del cliente y el cupón." },
  { key: "export", label: "Exportar contactos", help: ".vcf para el celular (listas de difusión) y CSV para Meta Ads." },
  { key: "reminder", label: "Recordatorio de recompra", help: "Avisa en el panel a quién toca volver a escribir." },
];

export type CrmRules = Record<CrmFeature, PlanId> & {
  /** Días desde la última compra para sugerir volver a escribir (la marca lo puede cambiar). */
  reminderDays: number;
  /** Días gratis que da Shopin de un clic. */
  trialDays: number;
};

export const DEFAULT_CRM_RULES: CrmRules = { list: "pro", write: "pro", export: "pro", reminder: "pro", reminderDays: 45, trialDays: 30 };

const RANK: Record<PlanId, number> = { free: 0, pro: 1, deluxe: 2 };
const isPlan = (v: unknown): v is PlanId => v === "free" || v === "pro" || v === "deluxe";
const isObj = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const int = (v: unknown, d: number, min: number, max: number) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) && n >= min && n <= max ? n : d;
};

export function crmRulesFrom(raw: unknown): CrmRules {
  const r = isObj(raw) ? raw : {};
  const d = DEFAULT_CRM_RULES;
  return {
    list: isPlan(r.list) ? r.list : d.list,
    write: isPlan(r.write) ? r.write : d.write,
    export: isPlan(r.export) ? r.export : d.export,
    reminder: isPlan(r.reminder) ? r.reminder : d.reminder,
    reminderDays: int(r.reminderDays, d.reminderDays, 7, 365),
    trialDays: int(r.trialDays, d.trialDays, 1, 365),
  };
}

export type CrmAccess = {
  plan: PlanId;
  comped: boolean;
  /** Plan con el que usa Clientes (con días gratis de Shopin = Deluxe). */
  effective: PlanId;
  trialUntil: string | null;
  rules: CrmRules;
};

export function crmAccessFrom(raw: unknown): CrmAccess {
  const r = isObj(raw) ? raw : {};
  const plan = isPlan(r.plan) ? r.plan : "free";
  return {
    plan,
    comped: Boolean(r.comped),
    effective: isPlan(r.effective) ? r.effective : plan,
    trialUntil: typeof r.trial_until === "string" ? r.trial_until : null,
    rules: crmRulesFrom(r.rules),
  };
}

/** ¿Su plan abre esta función? */
export const crmCan = (a: CrmAccess, f: CrmFeature) => RANK[a.effective] >= RANK[a.rules[f]];

export type Customer = {
  phone: string;
  name: string | null;
  email: string | null;
  orders: number;
  spent: number;
  firstAt: string | null;
  lastAt: string | null;
  products: string[];
  webConsentAt: string | null;
  consentAt: string | null;
  optOutAt: string | null;
  contactedAt: string | null;
  note: string | null;
  source: "manual" | "import" | null;
};

const s = (v: unknown) => (typeof v === "string" && v ? v : null);

export function customersFrom(raw: unknown): Customer[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isObj).map((r) => ({
    phone: String(r.phone ?? ""),
    name: s(r.name),
    email: s(r.email),
    orders: Number(r.orders) || 0,
    spent: Number(r.spent) || 0,
    firstAt: s(r.first_at),
    lastAt: s(r.last_at),
    products: Array.isArray(r.products) ? r.products.filter((x): x is string => typeof x === "string") : [],
    webConsentAt: s(r.web_consent_at),
    consentAt: s(r.consent_at),
    optOutAt: s(r.opt_out_at),
    contactedAt: s(r.contacted_at),
    note: s(r.note),
    source: r.source === "manual" || r.source === "import" ? r.source : null,
  }));
}

const ms = (iso: string | null) => (iso ? Date.parse(iso) : 0);

/** Fecha del último permiso (web o a mano). */
export const consentSince = (c: Customer) => Math.max(ms(c.webConsentAt), ms(c.consentAt));

/**
 * ¿Aceptó promociones? El último permiso tiene que ser posterior a la última baja.
 * (Comprar otra vez sin marcar la casilla no es una baja: la baja la pide el cliente.)
 */
export const hasConsent = (c: Customer) => {
  const yes = consentSince(c);
  return yes > 0 && yes > ms(c.optOutAt);
};

const DAY = 86400000;
export const daysSince = (iso: string | null, now = Date.now()) => (iso ? Math.floor((now - Date.parse(iso)) / DAY) : null);

/** Toca volver a escribirle: aceptó promociones, compró hace N días o más y no se le escribió desde entonces (o hace N días). */
export function reminderDue(c: Customer, days: number, now = Date.now()): boolean {
  if (!hasConsent(c) || !c.lastAt) return false;
  const since = daysSince(c.lastAt, now) ?? 0;
  if (since < days) return false;
  const contacted = ms(c.contactedAt);
  return !contacted || contacted < ms(c.lastAt) || now - contacted >= days * DAY;
}

/** Celular solo con dígitos; los de Perú sin el 51 (como los guarda la base). */
export function normPhone(v: string): string {
  const d = v.replace(/\D/g, "");
  return d.length === 11 && d.startsWith("51") ? d.slice(2) : d;
}

/** +51 987 654 321 para mostrar y para exportar. */
export function intlPhone(phone: string): string {
  return phone.length === 9 ? `+51${phone}` : `+${phone}`;
}
export function prettyPhone(phone: string): string {
  return phone.length === 9 ? `+51 ${phone.slice(0, 3)} ${phone.slice(3, 6)} ${phone.slice(6)}` : `+${phone}`;
}

export const firstName = (name: string | null) => (name ?? "").trim().split(/\s+/)[0] ?? "";

export const DEFAULT_CRM_MESSAGE = "¡Hola, {nombre}! Te escribimos de {marca}. Gracias por tu compra de {producto}. Tenemos novedades que te pueden gustar{cupon_texto}. ¿Te mando el catálogo?";

/** Variables del mensaje: {nombre}, {marca}, {producto} (el último que compró), {cupon} y {cupon_texto}. */
export function fillMessage(text: string, v: { nombre: string; marca: string; producto: string; cupon: string }): string {
  const cuponTexto = v.cupon ? ` y con el cupón ${v.cupon} tienes un descuento especial` : "";
  return text
    .replace(/\{nombre\}/g, v.nombre)
    .replace(/\{marca\}/g, v.marca)
    .replace(/\{producto\}/g, v.producto || "nuestros productos")
    .replace(/\{cupon_texto\}/g, cuponTexto)
    .replace(/\{cupon\}/g, v.cupon)
    .replace(/\s+([,.!?])/g, "$1")
    .replace(/ {2,}/g, " ")
    .trim();
}

const vcfEsc = (t: string) => t.replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");

/** Tarjetas de contacto (.vcf) para guardarlas en el celular y armar listas de difusión. */
export function toVcf(list: Customer[], brand: string): string {
  return list
    .map((c) => {
      const name = (c.name ?? "").trim() || prettyPhone(c.phone);
      const lines = ["BEGIN:VCARD", "VERSION:3.0", `FN:${vcfEsc(name)}`, `N:${vcfEsc(name)};;;;`, `TEL;TYPE=CELL:${intlPhone(c.phone)}`];
      if (c.email) lines.push(`EMAIL:${vcfEsc(c.email)}`);
      lines.push(`ORG:${vcfEsc(brand)}`, `NOTE:${vcfEsc(`Cliente de ${brand}`)}`, "END:VCARD");
      return lines.join("\r\n");
    })
    .join("\r\n");
}

const csvCell = (t: string) => (/[",\n;]/.test(t) ? `"${t.replace(/"/g, '""')}"` : t);

/**
 * CSV para un «público personalizado» de Meta Ads (Instagram y Facebook).
 * Columnas con los nombres que Meta reconoce solo; Meta convierte los datos a hash antes de subirlos.
 */
export function toMetaCsv(list: Customer[]): string {
  const rows = [["phone", "email", "fn", "ln", "country"]];
  for (const c of list) {
    const parts = (c.name ?? "").trim().split(/\s+/).filter(Boolean);
    rows.push([intlPhone(c.phone), c.email ?? "", parts[0] ?? "", parts.slice(1).join(" "), c.phone.length === 9 ? "PE" : ""]);
  }
  return rows.map((r) => r.map(csvCell).join(",")).join("\n");
}

/**
 * Lee clientes pegados de una hoja de cálculo o un CSV: nombre, celular y (opcional) correo, en cualquier orden.
 * Devuelve los válidos y cuántas filas se saltaron.
 */
export function parseCustomerRows(text: string): { rows: { name: string; phone: string; email: string }[]; skipped: number } {
  const rows: { name: string; phone: string; email: string }[] = [];
  let skipped = 0;
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    const cells = line.split(/\t|;|,/).map((x) => x.trim().replace(/^"|"$/g, ""));
    const phoneCell = cells.find((x) => /^\+?[\d\s()-]{9,}$/.test(x) && x.replace(/\D/g, "").length >= 9);
    const email = cells.find((x) => /^\S+@\S+\.\S+$/.test(x)) ?? "";
    const name = cells.find((x) => x !== phoneCell && x !== email && /[a-záéíóúñ]/i.test(x)) ?? "";
    const phone = phoneCell ? normPhone(phoneCell) : "";
    if (!phone || phone.length < 9 || phone.length > 15) {
      skipped++;
      continue;
    }
    rows.push({ name: name.slice(0, 120), phone, email: email.slice(0, 160) });
  }
  return { rows, skipped };
}
