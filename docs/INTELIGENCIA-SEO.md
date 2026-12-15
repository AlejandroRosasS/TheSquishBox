# Inteligencia SEO (Google Search Console en el panel)

Fase 1 (monitoreo). Propuesta y decisiones: https://claude.ai/artifact/6aZaw5MyT6kfTiMibNCy2c

## Cómo funciona

- **Credencial:** la cuenta de servicio de Shopin (`GA_SERVICE_ACCOUNT`, `shopin-analytics@shopin-516416.iam.gserviceaccount.com`)
  con permiso «Completo» en la propiedad de Search Console de cada marca. Solo vive en el proyecto Vercel de Shopin.
  Las marcas verificadas con el botón de Shopin ya la tienen como propietaria; a las creadas a mano hay que agregarla
  en Search Console › Ajustes › Usuarios y permisos.
- **Propiedad:** se elige sola por el dominio de la marca: primero `sc-domain:<dominio>`, luego `https://www.<dominio>/`.
- **Sincronización:** cron de Shopin `/shopin/cron/seo` (6:00 Lima). Rehace los últimos 4 días (Google corrige datos
  recientes), recupera huecos y carga hacia atrás hasta 16 meses en tramos de 90 días (si no alcanza el tiempo, sigue
  al día siguiente). Idempotente: borra y reescribe el rango. Cada corrida queda en `seo_sync_runs`.
  Botón «Sincronizar ahora» en Shopin › Ficha.
- **Datos** (migración `0037_seo_google.sql`): `seo_daily` (totales de la tienda), `seo_page_daily`, `seo_query_daily`
  (consulta × página × dispositivo), `seo_google` (estado de la conexión), `seo_keyword_groups`, `seo_keywords`.
  El detalle por consulta y página se borra después de 16 meses; los totales diarios quedan.
- **Informe:** función `seo_report(slug, días)`; el período termina en el último día sincronizado y se compara con el
  período anterior del mismo largo. Posición agregada ponderada por impresiones; CTR = clics / impresiones.
  Grupos sin doble conteo (cada fila de consulta cuenta una vez por grupo).
- **Pantallas:** Admin › SEO › Resumen de Google (`/admin/seo/google`) y Palabras clave (`/admin/seo/palabras`).
  Shopin › Ficha (tarjeta) y análisis completo en `/app/m/<marca>/seo`.

## Cuotas y costos

Search Console API gratis: 1,200 consultas por minuto por sitio, 30 millones al día por proyecto
(https://developers.google.com/webmaster-tools/limits). Una marca usa 3 a 10 consultas al día.

## Fase 2: inteligencia y venta (migración 0038_seo_intel.sql)

- **Qué ve cada plan**: `platform_settings 'seo_rules'` (Shopin › Planes › Inteligencia SEO). Por plan: períodos, búsquedas y
  páginas visibles, palabras clave activas, oportunidades y mejoras con detalle, gráfico/CTR/posición, informe (semanal,
  mensual o ninguno) y alertas. Más umbrales: impresiones mínimas, «página 2», «pocos clics», caídas, prueba de Pro, hora.
  Tipos y valores por defecto en `src/lib/seo/access.ts`.
- **Plan efectivo**: `seo_effective_plan(tenant)` y `seo_access(slug)`. «Ver como Free» (`tenant_accounts.seo_preview_free`)
  manda; la prueba (`seo_trial_until`) abre Pro a una marca Free. Shopin siempre ve todo.
- **Candados**: en el navegador (borroso + «Pasar a Pro», `Locked` en `src/components/seo/SeoReport.tsx`). El único tope que
  la base hace cumplir es el de palabras clave activas (trigger `seo_keywords_limit`, solo para usuarios del admin).
- **Puntaje SEO** (`src/lib/seo/audit.ts`): 0 a 100 con datos propios (indexación, dominio, título y descripción del inicio,
  imagen al compartir, Search Console, Analytics, descripciones de productos y líneas, fotos, categorías de Google, precios).
- **Oportunidades** (`src/lib/seo/insights.ts`): página 2, pocos clics para la posición, búsquedas nuevas, palabras clave
  sin aparecer, Google muestra otra página, caídas. Hecho / por qué / qué hacer por separado.
- **Admin › SEO › Qué mejorar** (`/admin/seo/mejorar`): puntaje + oportunidades + mejoras, con «Ir a editar», «Agregar a
  palabras clave», Hecho y Descartar (`seo_recos`). Franja en Inicio (`SeoHomeBanner`).
- **Telegram** (`src/lib/seo/digest.ts`, desde `/api/alerts/dispatch` de cada marca, una vez al día desde las 8:00 Lima):
  prueba de Pro automática al pasar el tope de impresiones, aviso 2 días antes de que termine, «momento feliz»
  (primera vez que Google muestra una palabra clave, todos los planes), alertas top 10 y caídas (Pro), informe semanal
  (lunes, Pro) o mensual (día 1, Free). Evento «Informe de Google» en Notificaciones. Sin correo (cuota de Resend).
  Cada envío queda en `seo_notices` (clave única).
- **Shopin**: Ficha › Search Console con puntaje, oportunidades, cómo lo ve la marca, «Ver como Free» y dar/quitar prueba;
  `/app/m/<marca>/seo` con todo el detalle.

## Lo que viene

Fase 3: historial de cambios y URL Inspection. Fase 4: ventas desde Google (GA4).
