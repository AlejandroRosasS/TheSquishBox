/**
 * Correos del equipo (invitación, cambio de contraseña). Van por Resend, la misma cuenta
 * de las alertas de pedidos (RESEND_API_KEY + ALERTS_FROM_EMAIL). Solo en el servidor.
 */
import { plainLook, shopinLook, renderMailHtml, renderMailText, type MailBody, type MailLook } from "@/lib/mail/layout";
import { SHOPIN_NAME } from "@/lib/shopin/mode";

const env = (k: string) => process.env[k]?.trim() ?? "";

export function teamEmailReady(): boolean {
  return Boolean(env("RESEND_API_KEY") && env("ALERTS_FROM_EMAIL"));
}

/**
 * `links`: lista opcional de links (por ejemplo, una cita por línea) entre el texto y el botón.
 * `look`: diseño de la marca (logo, colores, firma; ver src/lib/mail). Sin él, diseño neutro con el nombre.
 * `shopin`: línea «¿Quieres tu web gratis? Entra a Shopin» al final (por defecto sí; no en los correos de Shopin).
 */
export type TeamMail = MailBody & { to: string; brand: string; look?: MailLook; shopin?: boolean };

export async function sendTeamEmail(m: TeamMail, idempotencyKey?: string): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!teamEmailReady()) return { ok: false, error: "El correo no está configurado en el servidor." };
  const look = m.look ?? (m.brand === SHOPIN_NAME ? shopinLook() : plainLook(m.brand));
  const opts = { shopin: m.shopin !== false };
  const html = renderMailHtml(look, m, opts);
  try {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: {
        authorization: `Bearer ${env("RESEND_API_KEY")}`,
        "content-type": "application/json",
        ...(idempotencyKey ? { "idempotency-key": idempotencyKey } : {}),
      },
      body: JSON.stringify({
        from: `${m.brand} <${env("ALERTS_FROM_EMAIL")}>`,
        to: [m.to],
        subject: m.subject,
        text: renderMailText(look, m, opts),
        html,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    const json = (await res.json().catch(() => ({}))) as { id?: string; message?: string };
    // Queda en los logs de Vercel: con el id se busca el correo en Resend (si no aparece, la key es de otra cuenta).
    const sender = env("ALERTS_FROM_EMAIL");
    const key = env("RESEND_API_KEY").slice(0, 7);
    if (res.ok) {
      console.info(`[team-email] enviado id=${json.id ?? "?"} from=${sender} key=${key}… subject="${m.subject}"`);
      return { ok: true };
    }
    console.error(`[team-email] Resend ${res.status}: ${json.message ?? "sin detalle"} from=${sender} key=${key}…`);
    return { ok: false, error: json.message ?? `error ${res.status}` };
  } catch (e) {
    console.error(`[team-email] sin respuesta de Resend: ${e instanceof Error ? e.message : e}`);
    return { ok: false, error: e instanceof Error ? e.message : "sin respuesta" };
  }
}
