/**
 * Diseño común de los correos de cada marca: franja con el logo, texto, botón con el color de la marca,
 * firma y pie. Lo usa el servidor al enviar (src/lib/team/email.ts) y el admin para la vista previa
 * (Textos › Correos), por eso no lee variables de entorno ni la base.
 */
import type { Storefront, Tenant } from "@/lib/types";
import type { Tokens } from "@/lib/publishedTheme";
import { asset } from "@/lib/assets";
import { SHOPIN_LOGOS, SHOPIN_ORIGIN, shopinAssetUrl } from "@/lib/shopin/brand";
import { SHOPIN_NAME } from "@/lib/shopin/mode";

/** Página de Shopin para crear una tienda nueva (la línea «¿Quieres tu web gratis?» del pie). */
export const SHOPIN_SIGNUP_URL = SHOPIN_ORIGIN;

/** `withName`: el logo ya trae el nombre escrito (no se repite al lado). */
export type MailLogo = { kind: "image"; src: string; height?: number; withName?: boolean } | { kind: "css"; bg: string; lines: { text: string; color: string }[] } | null;

export type MailLook = {
  name: string;
  siteUrl?: string;
  logo: MailLogo;
  headerBg: string;
  headerText: string;
  buttonBg: string;
  buttonText: string;
  /** Firma debajo del texto ({marca} ya reemplazado). Vacía = sin firma. */
  signature: string;
  /** Línea extra de la marca en el pie (Instagram, horario…). */
  note: string;
};

export type MailBody = { subject: string; lines: string[]; links?: { label: string; url: string }[]; button: string; url: string; foot: string };

const HEX = /^#[0-9A-Fa-f]{6}$/;
const hex = (v: string | undefined, fallback: string) => (v && HEX.test(v.trim()) ? v.trim() : fallback);
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const fill = (s: string, name: string) => s.replace(/\{marca\}/g, name).trim();

/** Correos de Shopin: franja oscura con el logo oficial en letras blancas (src/lib/shopin/brand.ts). */
export function shopinLook(): MailLook {
  return { ...plainLook(SHOPIN_NAME), siteUrl: SHOPIN_ORIGIN, logo: { kind: "image", src: shopinAssetUrl(SHOPIN_LOGOS.logoOnDark), height: 36, withName: true } };
}

/** Diseño neutro (cuando no se pudo leer la marca). */
export function plainLook(name: string): MailLook {
  return { name, logo: null, headerBg: "#1D1D1F", headerText: "#FFFFFF", buttonBg: "#1D1D1F", buttonText: "#FFFFFF", signature: "", note: "" };
}

/**
 * Diseño de la marca a partir de lo publicado: logo, franja del logo (Apariencia) y lo que se ajustó en Textos › Correos.
 * `base`: origen absoluto para las fotos del repo (img/logo.jpg). Las fotos sin URL pública (demo) se resuelven con `resolve`.
 */
export function lookFrom(tenant: Tenant, sf: Pick<Storefront, "emails">, tokens: Partial<Tokens> | null | undefined, base: string | undefined, resolve?: (src: string) => string | undefined): MailLook {
  const pal = { ...(tenant.palettes[tenant.defaultPalette] ?? Object.values(tenant.palettes)[0]), ...(tokens ?? {}) };
  const e = sf.emails ?? ({} as Partial<Storefront["emails"]>);
  const headerBg = hex(e.headerBg, hex(tenant.headerBg, pal.bg));
  const headerText = hex(e.headerText, hex(tenant.headerBg ? tenant.headerText : undefined, pal.text));
  let logo: MailLogo = null;
  const img = tenant.logo.type === "image" ? tenant.logo.image : undefined;
  if (img) {
    const src = resolve?.(img) ?? (img.startsWith("local:") ? undefined : asset(tenant.slug, img));
    if (src) logo = { kind: "image", src: /^https?:/.test(src) || !base ? src : new URL(src, base).toString() };
  } else if (tenant.logo.lines?.length) {
    logo = { kind: "css", bg: tenant.logo.background ?? "#141018", lines: tenant.logo.lines.map((l) => ({ text: l.text, color: l.color ?? "#FFFFFF" })) };
  }
  return {
    name: tenant.name,
    siteUrl: base,
    logo,
    headerBg,
    headerText,
    buttonBg: hex(e.buttonBg, pal.primary),
    buttonText: hex(e.buttonText, pal.onPrimary),
    signature: fill(e.signature ?? "", tenant.name),
    note: fill(e.note ?? "", tenant.name),
  };
}

function logoHtml(look: MailLook): string {
  const l = look.logo;
  if (l?.kind === "image") {
    const h = l.height ?? 56;
    return `<img src="${esc(l.src)}" alt="${esc(look.name)}" height="${h}" style="display:block;height:${h}px;width:auto;max-width:200px;border:0;border-radius:8px">`;
  }
  if (l?.kind === "css") {
    const sizes = [10, 15, 16];
    const spans = l.lines
      .slice(0, 3)
      .map((x, i) => `<span style="display:block;font-size:${sizes[i] ?? 14}px;line-height:.95;color:${esc(x.color)}">${esc(x.text)}</span>`)
      .join("");
    return `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr><td width="64" height="64" align="center" valign="middle" style="width:64px;height:64px;border-radius:50%;background:${esc(l.bg)};font-family:Georgia,'Times New Roman',serif;font-weight:700;text-align:center">${spans}</td></tr></table>`;
  }
  return "";
}

/** HTML del correo. `shopin`: agrega «¿Quieres tu web gratis?» al final. */
export function renderMailHtml(look: MailLook, m: MailBody, opts: { shopin?: boolean } = {}): string {
  const font = "font-family:system-ui,-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
  const logo = logoHtml(look);
  const brand = look.logo?.kind === "image" && look.logo.withName ? "" : `<span style="${font};font-size:17px;font-weight:700;color:${look.headerText}">${esc(look.name)}</span>`;
  const head = `<table role="presentation" cellpadding="0" cellspacing="0" style="border-collapse:collapse"><tr>${logo ? `<td valign="middle" style="padding-right:12px">${logo}</td>` : ""}${brand ? `<td valign="middle">${brand}</td>` : ""}</tr></table>`;
  const linked = look.siteUrl ? `<a href="${esc(look.siteUrl)}" style="text-decoration:none">${head}</a>` : head;
  return `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.subject)}</title></head>
<body style="margin:0;padding:0;background:#F4F4F5">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;background:#F4F4F5"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;max-width:560px;background:#FFFFFF;border-radius:14px;overflow:hidden">
<tr><td style="background:${look.headerBg};padding:16px 24px">${linked}</td></tr>
<tr><td style="padding:24px 24px 8px;${font};font-size:15px;line-height:1.55;color:#1D1D1F">
<p style="font-size:19px;font-weight:700;line-height:1.3;margin:0 0 14px">${esc(m.subject)}</p>
${m.lines.map((l) => `<p style="margin:0 0 8px">${esc(l)}</p>`).join("\n")}
${(m.links ?? []).map((l) => `<p style="margin:0 0 8px">· <a href="${esc(l.url)}" style="color:#1D1D1F;font-weight:600">${esc(l.label)}</a></p>`).join("\n")}
<p style="margin:22px 0"><a href="${esc(m.url)}" style="display:inline-block;background:${look.buttonBg};color:${look.buttonText};text-decoration:none;padding:13px 20px;border-radius:10px;font-weight:600">${esc(m.button)}</a></p>
${look.signature ? `<p style="margin:0 0 8px;white-space:pre-line">${esc(look.signature)}</p>` : ""}
</td></tr>
<tr><td style="padding:12px 24px 22px;${font};font-size:13px;line-height:1.5;color:#6E6E73;border-top:1px solid #EDEDEF">
<p style="margin:0">${esc(m.foot)}</p>
${look.note ? `<p style="margin:6px 0 0;white-space:pre-line">${esc(look.note)}</p>` : ""}
</td></tr>
</table>
${opts.shopin ? shopinFoot(font) : ""}
</td></tr></table>
</body></html>`;
}

/** «¿Quieres tu web gratis? Entra a [logo de Shopin]» (fondo gris claro = letras negras). Sin imágenes se lee «Shopin». */
function shopinFoot(font: string): string {
  const logo = `<img src="${shopinAssetUrl(SHOPIN_LOGOS.logoOnLight)}" alt="${SHOPIN_NAME}" height="18" style="display:inline-block;height:18px;width:auto;border:0;vertical-align:middle;margin-left:4px">`;
  return `<p style="margin:26px 0 0;${font};font-size:13px;line-height:18px;color:#6E6E73">¿Quieres tu web gratis? <a href="${SHOPIN_SIGNUP_URL}" style="color:#1D1D1F;font-weight:600;text-decoration:none;white-space:nowrap"><span style="vertical-align:middle">Entra a</span>${logo}</a></p>`;
}

/** Versión en texto plano (para los lectores que no muestran HTML). */
export function renderMailText(look: MailLook, m: MailBody, opts: { shopin?: boolean } = {}): string {
  return [
    m.subject,
    "",
    ...m.lines,
    ...(m.links ?? []).map((l) => `· ${l.label}: ${l.url}`),
    "",
    `${m.button}: ${m.url}`,
    ...(look.signature ? ["", look.signature] : []),
    "",
    m.foot,
    ...(look.note ? [look.note] : []),
    ...(opts.shopin ? ["", "", `¿Quieres tu web gratis? Entra a Shopin: ${SHOPIN_SIGNUP_URL}`] : []),
  ].join("\n");
}
