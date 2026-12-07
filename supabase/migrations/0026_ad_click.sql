-- Google Ads: el pedido guarda también el identificador del clic en el anuncio (gclid, o gbraid/wbraid en iPhone),
-- junto al identificador anónimo de Analytics que ya guardaba (0021). Sirve para subir a Google Ads las ventas
-- confirmadas más adelante (conversiones sin conexión) aunque el navegador haya bloqueado Analytics.
-- No es un dato personal: es un código que Google pone en el link del anuncio. Sin columnas nuevas (va en ga_visit).
-- Reemplaza set_order_visit: ahora acepta el clic del anuncio aunque no haya cookies de Analytics.

create or replace function public.set_order_visit(p_order uuid, p_visit jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  cid text := p_visit->>'client_id';
  sid text := p_visit->>'session_id';
  gclid text := p_visit->>'gclid';
  gbraid text := p_visit->>'gbraid';
  wbraid text := p_visit->>'wbraid';
begin
  if cid is not null and cid !~ '^[0-9]{1,20}\.[0-9]{1,20}$' then cid := null; end if;
  if sid is not null and (cid is null or sid !~ '^[0-9]{1,20}$') then sid := null; end if;
  if gclid is not null and gclid !~ '^[A-Za-z0-9_-]{10,200}$' then gclid := null; end if;
  if gbraid is not null and gbraid !~ '^[A-Za-z0-9_-]{10,200}$' then gbraid := null; end if;
  if wbraid is not null and wbraid !~ '^[A-Za-z0-9_-]{10,200}$' then wbraid := null; end if;
  if cid is null and gclid is null and gbraid is null and wbraid is null then return; end if;
  update public.orders
     set ga_visit = jsonb_strip_nulls(jsonb_build_object('client_id', cid, 'session_id', sid, 'gclid', gclid, 'gbraid', gbraid, 'wbraid', wbraid))
   where id = p_order and ga_visit is null and created_at > now() - interval '30 minutes';
end $$;

revoke all on function public.set_order_visit(uuid, jsonb) from public;
grant execute on function public.set_order_visit(uuid, jsonb) to anon, authenticated;
