-- 0051_service_quote.sql — Servicios «Por cotizar» (Shopin › Servicios).
-- · platform_services.quote: el servicio no tiene precio fijo; primero hay una reunión para acotar el alcance
--   y luego Shopin pone el precio al aceptar el pedido. Se puede activar sin precio ni paquetes.
-- Se puede correr más de una vez. Requiere 0050.

alter table public.platform_services add column if not exists quote boolean not null default false;
alter table public.platform_services drop constraint if exists platform_services_active_price;
alter table public.platform_services add constraint platform_services_active_price
  check (not active or quote or price is not null or jsonb_array_length(options) > 0);
