# Alta automática de marcas (Vercel y Google)

Shopin › Ficha de cada marca crea y maneja el proyecto de Vercel y la medición de Google sin entrar a esas consolas.

## Lo que se configura una sola vez

**Vercel (team):** Settings › Environment Variables › variables compartidas, enlazadas a cada proyecto de tienda y a shopin:
`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SECRET_KEY`, `META_APP_ID`, `META_APP_SECRET`,
`META_CONFIG_ID`, `RESEND_API_KEY`, `ALERTS_FROM_EMAIL`, `NEXT_PUBLIC_GOOGLE_MAPS_EMBED_KEY` (mapa de /locales; en Google Cloud la clave debe permitir el dominio de cada marca). Si un proyecto tiene su propia copia con el mismo nombre, gana la del proyecto:
bórrala para que mande la compartida.

**Proyecto shopin:** `VERCEL_TOKEN` (token con alcance al team) y `VERCEL_TEAM_ID`. Opcional: `GA_ACCOUNT_ID` si la cuenta de servicio ve
más de una cuenta de Analytics.

**Google Cloud (proyecto de la cuenta de servicio `GA_SERVICE_ACCOUNT`):** activar Google Analytics Admin API, Google Analytics Data API,
Site Verification API, Google Search Console API y Merchant API. En Analytics, la cuenta de servicio debe ser **Editor** a nivel de cuenta.

**Reseñas en Google (Places API):** activar **Places API (New)** en el mismo proyecto (necesita facturación activa) y crear una
llave restringida a esa API como `GOOGLE_PLACES_API_KEY` en el proyecto shopin. Sin llave, Shopin prueba con la cuenta de servicio.
Con eso, la Ficha busca la ficha de la marca en Google Maps y guarda el link de reseñas en Textos › Reseñas (paso «gbp-reviews»).
Para que cada marca revise la ficha de sus locales (Admin › Tiendas físicas › «Revisar mi ficha de Google»), la llave va como
**variable compartida** del team, enlazada a los proyectos de tienda (la cuenta de servicio solo está en shopin). La revisión solo lee la
ficha pública (dirección, teléfono, sitio web, horario, fotos, reseñas) y la compara con la web; no edita el Perfil de Empresa
(eso pide la Business Profile API, con aprobación de Google). Cuando todos los locales tienen ficha elegida, el paso «gbp» se marca solo.

**Merchant Center:** una cuenta «Shopin» convertida a **cuenta avanzada** (store builder), con la cuenta de servicio como
**Administrador**, y `MERCHANT_ACCOUNT_ID` (su ID) en el proyecto shopin. La primera vez, el botón registra el proyecto de Google Cloud
en la Merchant API con el correo de quien lo toca (Google tarda ~5 min en activarlo). Squish sigue en su propia cuenta, aparte.
Para verificar shopin.prep4sales.com en esa cuenta: «Add an HTML tag», copiar el valor de `content` a `SHOPIN_SITE_VERIFICATION`
en el proyecto shopin (varios separados por coma), Redeploy y luego Verify: la raíz muestra la etiqueta y un enlace a la landing (sin salto automático).

## Lo que hace cada botón

| Botón (Ficha) | Qué hace |
| --- | --- |
| Crear proyecto en Vercel | Proyecto conectado al repo con `TENANT`, `SITE_URL`, `INSTAGRAM_REDIRECT_URI`, `CRON_SECRET`, `STORE_LIVE`; enlaza compartidas; agrega demo/www/raíz (raíz → www); despliega. |
| Vincular | Para marcas creadas antes: guarda qué proyecto es (revisa su `TENANT`). Queda en `platform_settings` (`vercel:<marca>`). |
| Poner variables de la marca | Vuelve a escribir las variables propias según el estado (piloto o producción) y despliega. |
| Token de Telegram | Revisa el token con Telegram y lo guarda como `TELEGRAM_BOT_TOKEN` en el proyecto. |
| Pasar a producción | Además de lo de antes: `STORE_LIVE=1`, `SITE_URL` con www y redeploy. |
| Crear cron de avisos | El `CRON_SECRET` nuevo también va solo a Vercel. |
| Crear Analytics automáticamente | Propiedad (Lima, PEN), flujo web, G- en SEO, secreto de Measurement Protocol, eventos clave `purchase` y `generate_lead`, retención 14 meses. Se puede repetir. |
| Verificar Search Console | Etiqueta META en el SEO de la marca, refresca la tienda (`/api/store/refresh` con su `CRON_SECRET`), verifica `https://www.<dominio>/`, deja como propietario a quien tocó el botón y agrega la propiedad. |
| Enviar sitemap | Con la marca en producción. |
| Crear Merchant Center | Subcuenta de la marca en la cuenta avanzada (hereda las condiciones aceptadas): negocio, sitio (y lo reclama si Search Console ya está verificado), envío con la tarifa para Google, devoluciones de Textos › Envíos y cambios, feed diario `/feeds/google.xml` y listados gratis. Vínculo en `platform_settings` (`merchant:<marca>`). Se puede repetir. |

## Sigue a mano

DNS en el registrador (los valores salen en la tarjeta Vercel), enlazar Search Console con Analytics, Google Ads (y su enlace con
Merchant Center), y Customer Reviews: activarlo en la subcuenta y pegar su Merchant ID en Admin › SEO › Avanzado.
