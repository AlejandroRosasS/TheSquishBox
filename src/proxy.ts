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
    return NextResponse.rewrite(new URL("/pronto", request.url));
  }

  const res = NextResponse.next();
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

/**
 * Despliegue de Shopin (SHOPIN=1): todo lo que no sea /shopin va a /shopin, nunca se indexa,
 * y la sesión de Supabase se refresca aquí (los Server Components no pueden escribir cookies).
 * Los cron de vercel.json también rebotan: Shopin no sincroniza Instagram ni manda alertas de ninguna marca.
 */
async function shopin(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (pathname !== "/shopin" && !pathname.startsWith("/shopin/")) {
    return NextResponse.redirect(new URL("/shopin", request.url));
  }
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
    await db.auth.getClaims();
  }
  res.headers.set("X-Robots-Tag", "noindex, nofollow");
  return res;
}

export const config = {
  // Todo menos los archivos estáticos (JS/CSS de Next, fotos y favicon).
  matcher: ["/((?!_next/|tenants/|favicon\\.ico|.*\\.(?:jpg|jpeg|png|svg|webp|ico|txt|xml)$).*)"],
};
