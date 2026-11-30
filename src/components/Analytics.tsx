import Script from "next/script";

/**
 * Etiqueta de Google Analytics 4 de la marca. Solo la monta la tienda pública (StoreShell):
 * el admin y la página «en construcción» no la cargan. Las visitas entre páginas las cuenta GA4
 * solo (medición mejorada: «cambios de página según el historial del navegador»).
 */
export function Analytics({ id }: { id: string }) {
  return (
    <>
      <Script src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`} strategy="afterInteractive" />
      <Script id="ga4" strategy="afterInteractive">
        {`window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments);}window.gtag=gtag;gtag('js',new Date());gtag('config',${JSON.stringify(id)});`}
      </Script>
    </>
  );
}

/**
 * Contenedor de Google Tag Manager de la marca (script en el <head> + respaldo <noscript>).
 * Igual que GA4, solo lo monta la tienda pública. `__storeGtm` avisa a `track()` que mande
 * los eventos de e-commerce también al dataLayer de GTM.
 */
export function TagManager({ id }: { id: string }) {
  const q = encodeURIComponent(id);
  return (
    <>
      <Script id="gtm" strategy="afterInteractive">
        {`window.__storeGtm=true;(function(w,d,s,l,i){w[l]=w[l]||[];w[l].push({'gtm.start':new Date().getTime(),event:'gtm.js'});var f=d.getElementsByTagName(s)[0],j=d.createElement(s),dl=l!='dataLayer'?'&l='+l:'';j.async=true;j.src='https://www.googletagmanager.com/gtm.js?id='+i+dl;f.parentNode.insertBefore(j,f);})(window,document,'script','dataLayer',${JSON.stringify(id)});`}
      </Script>
      <noscript>
        <iframe src={`https://www.googletagmanager.com/ns.html?id=${q}`} height="0" width="0" style={{ display: "none", visibility: "hidden" }} title="Google Tag Manager" />
      </noscript>
    </>
  );
}
