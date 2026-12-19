-- Tope de video servido al mes: 50 GB → 20 GB por defecto (margen del plan Deluxe al máximo).
-- Aditiva en la práctica: solo cambia el default y baja las tiendas que seguían en el default viejo.
-- Un tope puesto a mano en Shopin (distinto de 51200) se respeta.
alter table public.tenant_accounts alter column video_serve_mb set default 20480;
update public.tenant_accounts set video_serve_mb = 20480 where video_serve_mb = 51200;
