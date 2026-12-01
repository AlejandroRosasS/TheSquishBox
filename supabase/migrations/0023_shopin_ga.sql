-- Shopin: tráfico de Google Analytics por marca.
-- Solo guarda el ID de PROPIEDAD de GA4 (número, no el G-…). La clave de la cuenta de servicio
-- que lee los datos va en las variables del proyecto Vercel «shopin» (GA_SERVICE_ACCOUNT), nunca en la base.

alter table public.tenant_accounts add column if not exists ga_property_id text;

alter table public.tenant_accounts drop constraint if exists tenant_accounts_ga_property_id_check;
alter table public.tenant_accounts
  add constraint tenant_accounts_ga_property_id_check check (ga_property_id is null or ga_property_id ~ '^[0-9]{6,15}$');
