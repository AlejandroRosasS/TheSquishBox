import type { Metadata, Viewport } from "next";
import "./store.css";
import { getFileBundle, getTenantBundle } from "@/lib/tenant";
import { siteMetadata } from "@/lib/seo";
import { SHOPIN_NAME, shopinMode } from "@/lib/shopin/mode";
import { SHOPIN_LOGOS } from "@/lib/shopin/brand";

export async function generateMetadata(): Promise<Metadata> {
  // El despliegue de Shopin no es de ninguna marca: no lleva sus textos, íconos ni SEO.
  if (shopinMode()) return { title: SHOPIN_NAME, robots: { index: false, follow: false }, icons: { icon: SHOPIN_LOGOS.favicon, apple: SHOPIN_LOGOS.favicon } };
  return siteMetadata(await getTenantBundle());
}

export async function generateViewport(): Promise<Viewport> {
  if (shopinMode()) return { themeColor: "#1F2A22" };
  const { tenant, appearance } = await getTenantBundle();
  return { themeColor: appearance?.tokens.primary ?? tenant.palettes[tenant.defaultPalette]?.primary };
}

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  // El idioma no cambia con lo que se publica: se lee de los archivos para no esperar a la base.
  const lang = shopinMode() ? "es-PE" : getFileBundle().tenant.locale;
  return (
    <html lang={lang}>
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
      </head>
      <body>{children}</body>
    </html>
  );
}
