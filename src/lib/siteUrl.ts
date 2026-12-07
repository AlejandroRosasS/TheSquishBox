/**
 * SITE_URL de Vercel, solo si es un dominio de verdad. Acepta «demo.marca.com» sin https (lo agrega) y descarta
 * valores a medio llenar («demo», «https://<dominio>»), para que los enlaces de correos y avisos no salgan rotos.
 */
export function envSiteUrl(raw = process.env.SITE_URL): string | null {
  const v = raw?.trim();
  if (!v) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(v) ? v : `https://${v}`);
    if (u.hostname !== "localhost" && !/^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(u.hostname)) return null;
    return u.origin;
  } catch {
    return null;
  }
}
