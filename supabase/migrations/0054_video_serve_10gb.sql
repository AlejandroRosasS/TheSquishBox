-- Tope de video servido al mes: 50 GB → 10 GB por defecto (margen del plan Deluxe ≥65 % en el peor caso).
-- Aditiva en la práctica: solo cambia el default y baja las tiendas que seguían en el default viejo.
-- Un tope puesto a mano en Shopin (distinto de 51200 o 20480) se respeta.
alter table public.tenant_accounts alter column video_serve_mb set default 10240;
update public.tenant_accounts set video_serve_mb = 10240 where video_serve_mb in (51200, 20480);
