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

## Lo que viene

Fase 2: oportunidades y diagnóstico por reglas, puntaje SEO propio, recomendaciones con «Ir a editar», informe semanal
(Telegram), candados por plan editables en Shopin, prueba Pro de 14 días. Fase 3: historial de cambios y URL Inspection.
Fase 4: ventas desde Google (GA4).
