import { NextResponse, type NextRequest } from "next/server";
import { createServerClient } from "@supabase/ssr";
import { cleanHost, isPreviewHost, storeLive } from "@/lib/hosts";
import { shopinMode } from "@/lib/shopin/mode";
import { SUPABASE_KEY, SUPABASE_URL, dbConfigured } from "@/lib/db/env";

/**
 * Mientras la tienda de una marca está en construcción:
 * - su dominio principal (marca.com y www.marca.com) muestra la página "en construcción" (/pronto).
 * - demo.<dominio>, los *.vercel.app y localhost muestran la tienda completa, sin indexar.
 * Sirve para cualquier marca: cada una se despliega en su propio proyecto de Vercel.
 * Para lanzar la tienda en el dominio principal, pon STORE_LIVE=1 en las variables del proyecto.
 * Con la tienda lanzada, demo.<dominio> y *.vercel.app siguen sin indexar para que Google
 * solo vea el dominio principal (sin contenido duplicado).
 * /robots.txt y /sitemap.xml no pasan por aquí (ver matcher): se arman en src/lib/sitemap.ts.
 */
export async function proxy(request: NextRequest) {
  if (shopinMode()) return shopin(request);
  const host = cleanHost(request.headers.get("host"));
  const { pathname } = request.nextUrl;

  const preview = isPreviewHost(host);

  // Links viejos de una línea (/tienda?linea=x) → su página propia (/tienda/x), con redirección permanente para Google.
  const linea = pathname === "/tienda" ? request.nextUrl.searchParams.get("linea") : null;
  if (linea) {
    const to = request.nextUrl.clone();
    to.pathname = `/tienda/${encodeURIComponent(linea)}`;
    to.searchParams.delete("linea");
    return NextResponse.redirect(to, 308);
  }

  if (storeLive() && !preview) return NextResponse.next();

  if (!preview) {
    // /pronto y las rutas del servidor (cron de Instagram, webhooks) siguen funcionando.
    if (pathname === "/pronto" || pathname.startsWith("/api/")) return NextResponse.next();
    // nextUrl conserva la subcarpeta (basePath) de la tienda, si la tiene.
    const soon = request.nextUrl.clone();
    soon.pathname = "/pronto";
    return NextResponse.rewrite(soon);
  }

  const res = NextResponse.next();
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

/**
 * Rutas de Shopin que siguen bajo /shopin: crons de vercel.json, webhooks de Culqi y Telegram, API, y la página
 * de pago del plan (se ve como www.prep4sales.com/shopin/pagar; la autoriza su enlace firmado, sin sesión).
 */
const SHOPIN_SERVER = /^\/shopin\/(cron|culqi|telegram|api|pagar)(\/|$)/;

/** Landing pública de Shopin: vive en la web corporativa (repo prep4sales-web). */
const SHOPIN_LANDING = "https://www.prep4sales.com/shopin";

/**
/** Puertas del panel que se abren sin sesión: la entrada (no se enlaza en ningún lado) y el enlace de clave nueva. */
const SHOPIN_LOGIN_PATH = "/app/ingresar";
const OPEN_WITHOUT_SESSION = new Set([SHOPIN_LOGIN_PATH, "/app/clave"]);

/**
 * Verificación de sitio de Google (Merchant Center, Search Console) para el dominio de Shopin.
 * SHOPIN_SITE_VERIFICATION = el valor de content de <meta name="google-site-verification">
 * (varios separados por coma). Con eso la raíz responde una página mínima con las etiquetas y un
 * enlace a la landing, sin salto automático (el verificador de Google lo sigue y pierde la etiqueta);
 * sin la variable, la raíz redirige como siempre.
 */
function verificationPage(): NextResponse | null {
  const codes = (process.env.SHOPIN_SITE_VERIFICATION ?? "")
    .split(",")
    .map((c) => c.trim())
    .filter((c) => /^[\w-]+$/.test(c));
  if (!codes.length) return null;
  const metas = codes.map((c) => `<meta name="google-site-verification" content="${c}">`).join("");
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><title>Shopin</title>${metas}<meta name="viewport" content="width=device-width,initial-scale=1"><link rel="canonical" href="${SHOPIN_LANDING}"></head><body style="font-family:system-ui,sans-serif;display:grid;place-items:center;min-height:90vh;margin:0"><p><a href="${SHOPIN_LANDING}" style="font-size:1.25rem">Conoce Shopin</a></p></body></html>`;
  return new NextResponse(html, { headers: { "content-type": "text/html; charset=utf-8" } });
}

/**
 * Despliegue de Shopin (SHOPIN=1):
 * - /app es el panel del equipo: no se enlaza desde ninguna web, nunca se indexa y la sesión de
 *   Supabase se refresca aquí (los Server Components no pueden escribir cookies). Sin sesión, todo
 *   /app va al login (/app/ingresar), salvo el propio login y el enlace de clave nueva (/app/clave).
 * - /shopin/cron, /shopin/culqi, /shopin/telegram y /shopin/api siguen donde estaban (crons y webhooks).
 * - Los enlaces viejos del panel (/shopin y /shopin/…) redirigen a /app/… con su query.
 * - La raíz va al login del panel (o muestra las etiquetas de verificación de Google si
 *   SHOPIN_SITE_VERIFICATION está puesta). Todo lo demás va a la landing en www.prep4sales.com/shopin.
 */
async function shopin(request: NextRequest) {
  const { pathname, search } = request.nextUrl;
  if (SHOPIN_SERVER.test(pathname)) return NextResponse.next();
  if (pathname === "/shopin" || pathname.startsWith("/shopin/")) {
    return NextResponse.redirect(new URL(`/app${pathname.slice(7)}${search}`, request.url), 308);
  }
  if (pathname === "/") {
    const page = verificationPage();
    if (page) return page;
    // La raíz muestra el login del panel (como qoti.prep4sales.com), no la landing.
    return NextResponse.redirect(new URL(SHOPIN_LOGIN_PATH, request.url), 307);
  }
  if (pathname !== "/app" && !pathname.startsWith("/app/")) return NextResponse.redirect(SHOPIN_LANDING, 307);

  let res = NextResponse.next({ request });
  if (dbConfigured()) {
    const db = createServerClient(SUPABASE_URL, SUPABASE_KEY, {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (list) => {
          list.forEach(({ name, value }) => request.cookies.set(name, value));
          res = NextResponse.next({ request });
          list.forEach(({ name, value, options }) => res.cookies.set(name, value, options));
        },
      },
    });
    const { data } = await db.auth.getClaims();
    if (!data?.claims?.sub && !OPEN_WITHOUT_SESSION.has(pathname)) return NextResponse.redirect(new URL(SHOPIN_LOGIN_PATH, request.url), 307);
  }
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = {
  // Todo menos los archivos estáticos (JS/CSS de Next, fotos y favicon).
  matcher: ["/((?!_next/|tenants/|favicon\\.ico|.*\\.(?:jpg|jpeg|png|svg|webp|ico|txt|xml)$).*)"],
};
