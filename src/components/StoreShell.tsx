import { Suspense } from "react";
import { getTenantBundle } from "@/lib/tenant";
import { storeStyle } from "@/lib/theme";
import { StoreProvider } from "@/components/StoreContext";
import { MediaProvider } from "@/components/Photo";
import { CartProvider } from "@/components/cart/CartProvider";
import { CartDrawer } from "@/components/cart/CartDrawer";
import { PaletteDemo } from "@/components/PaletteDemo";
import { PublishedTheme } from "@/components/PublishedTheme";
import { themeBootScript } from "@/lib/publishedTheme";
import { Analytics, TagManager } from "@/components/Analytics";
import { analyticsIdOf, tagManagerIdOf } from "@/lib/analytics";
import { CustomerReviewsBadge } from "@/components/CustomerReviews";
import { merchantIdOf } from "@/lib/customerReviews";
import { VisitCounter } from "@/components/VisitCounter";
import { dbConfigured } from "@/lib/db/env";

/** Envoltura de la tienda pública: fuentes y tokens de la marca, carrito y tema publicado desde el admin. */
export async function StoreShell({ children }: { children: React.ReactNode }) {
  const bundle = await getTenantBundle();
  const demoTheme = bundle.source === "files";
  const { tenant, storefront } = bundle;
  // Los despliegues de prueba de Vercel (preview) no mandan visitas: ensuciarían las estadísticas.
  const preview = process.env.VERCEL_ENV === "preview";
  const gtmId = preview ? null : tagManagerIdOf(bundle.seo.tagManagerId);
  // Con Tag Manager puesto, Analytics se carga desde ahí: el ID «G-…» queda guardado pero no se carga
  // directo, para no contar cada visita dos veces.
  const gaId = preview || gtmId ? null : analyticsIdOf(bundle.seo.analyticsId);
  // Google Customer Reviews: tampoco en preview (la encuesta de un pedido de prueba llegaría a Google).
  const merchantId = preview ? null : merchantIdOf(bundle.seo.merchantId);
  const live = merchantId || !bundle.seo.merchantId ? bundle : { ...bundle, seo: { ...bundle.seo, merchantId: "" } };
  return (
    <>
      {!preview && dbConfigured() && bundle.source !== "files" && (
        // usePathname dentro: sin Suspense, Next 16 no puede prerenderizar páginas como /pedido/[id] (falló producción tras #101).
        <Suspense fallback={null}>
          <VisitCounter slug={tenant.slug} />
        </Suspense>
      )}
      {gtmId && <TagManager id={gtmId} />}
      {gaId && <Analytics id={gaId} />}
      {merchantId && bundle.seo.merchantBadge && (
        <CustomerReviewsBadge merchantId={merchantId} position={bundle.seo.merchantBadge} region={tenant.locale.split("-")[1] ?? ""} />
      )}
      {tenant.fonts.googleFontsUrl && <link rel="stylesheet" href={tenant.fonts.googleFontsUrl} precedence="default" />}
      {/* Modo demo (sin base de datos): la paleta publicada vive en este navegador y se aplica antes de pintar. */}
      {demoTheme && <script dangerouslySetInnerHTML={{ __html: themeBootScript(tenant.slug) }} />}
      <div className="store" style={storeStyle(tenant, storefront, undefined, bundle.appearance?.tokens)}>
        <StoreProvider value={live} live>
        <MediaProvider slug={tenant.slug} media={bundle.media ?? {}}>
          <CartProvider>
            {children}
            <CartDrawer />
            {demoTheme && <PublishedTheme />}
            {process.env.NEXT_PUBLIC_DEMO === "1" && <PaletteDemo />}
          </CartProvider>
        </MediaProvider>
        </StoreProvider>
      </div>
    </>
  );
}
