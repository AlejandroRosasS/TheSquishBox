/**
 * Lectura de DNS público (DNS sobre HTTPS de Google) para la lista de lanzamiento: así Shopin ve solo si
 * ya están los registros de Vercel, Search Console y Resend, sin pedirle nada a la marca. Solo servidor.
 */

type DohAnswer = { name: string; type: number; data: string };
type DohReply = { Status: number; Answer?: DohAnswer[] };

export type DnsRead = { ok: true; values: string[]; types: number[] } | { ok: false };

const TYPE = { A: 1, CNAME: 5, MX: 15, TXT: 16 } as const;
export const DNS_TYPE = TYPE;

/** Registros de un nombre. ok:false = no se pudo consultar (se muestra como «no se pudo comprobar»). */
export async function lookup(name: string, type: keyof typeof TYPE): Promise<DnsRead> {
  try {
    const res = await fetch(`https://dns.google/resolve?name=${encodeURIComponent(name)}&type=${type}`, {
      headers: { accept: "application/dns-json" },
      signal: AbortSignal.timeout(4000),
      cache: "no-store",
    });
    if (!res.ok) return { ok: false };
    return parseDoh((await res.json()) as DohReply);
  } catch {
    return { ok: false };
  }
}

/** Status 3 (NXDOMAIN) cuenta como «no hay registros», no como error. */
export function parseDoh(r: DohReply): DnsRead {
  if (r.Status !== 0 && r.Status !== 3) return { ok: false };
  const answers = r.Answer ?? [];
  return { ok: true, values: answers.map((a) => a.data.replace(/^"|"$/g, "").replace(/" "/g, "")), types: answers.map((a) => a.type) };
}

/** null = no se pudo comprobar. */
export const has = (r: DnsRead, test: (v: string) => boolean): boolean | null => (r.ok ? r.values.some(test) : null);
export const exists = (r: DnsRead): boolean | null => (r.ok ? r.values.length > 0 : null);

export type DnsState = {
  www: boolean | null;
  demo: boolean | null;
  gscTxt: boolean | null;
  resendDkim: boolean | null;
  resendSpf: boolean | null;
};

/** Todo lo que la lista de lanzamiento mira en el DNS de la marca, en paralelo. */
export async function brandDns(base: string): Promise<DnsState> {
  const [www, demo, root, dkim, sendTxt, sendMx] = await Promise.all([
    lookup(`www.${base}`, "A"),
    lookup(`demo.${base}`, "A"),
    lookup(base, "TXT"),
    lookup(`resend._domainkey.${base}`, "TXT"),
    lookup(`send.${base}`, "TXT"),
    lookup(`send.${base}`, "MX"),
  ]);
  const spf = has(sendTxt, (v) => v.startsWith("v=spf1"));
  const mx = exists(sendMx);
  return {
    www: exists(www),
    demo: exists(demo),
    gscTxt: has(root, (v) => v.startsWith("google-site-verification=")),
    // DKIM de Resend: un TXT «p=…» (o el CNAME que algunos paneles muestran, que el resolver ya sigue).
    resendDkim: dkim.ok ? dkim.values.length > 0 : null,
    // Envío de Resend en «send.<dominio>»: MX + TXT de SPF (vale cualquiera de los dos para darlo por puesto).
    resendSpf: spf === null || mx === null ? null : spf || mx,
  };
}
