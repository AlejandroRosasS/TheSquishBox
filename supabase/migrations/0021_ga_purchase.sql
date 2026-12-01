-- Google Analytics: la compra (`purchase`) se cuenta cuando el pago queda CONFIRMADO, no al registrar el pedido.
-- La manda el servidor (Measurement Protocol de GA4): Yape cuando el equipo marca «pago recibido», tarjeta cuando
-- Culqi cobra. Para unirla a la visita del cliente (origen: Instagram, Google, anuncios…) la tienda guarda con el
-- pedido el identificador anónimo de Analytics (cookies _ga). No es un dato personal.

alter table public.orders
  add column if not exists ga_visit jsonb,               -- {client_id, session_id?} de las cookies _ga
  add column if not exists ga_purchase_at timestamptz;   -- cuándo se mandó la compra a Analytics (evita duplicados)

-- Los pedidos de antes ya se contaron desde el navegador al registrarse: no se vuelven a mandar.
update public.orders set ga_purchase_at = now() where ga_purchase_at is null;

create index if not exists orders_ga_pending on public.orders (tenant_id, created_at)
  where ga_purchase_at is null and payment_status = 'paid' and kind = 'store';

-- La tienda (sin sesión) guarda la visita justo después de crear el pedido. Solo una vez, solo en los primeros
-- 30 minutos, y solo con la forma de los identificadores de Analytics. El id del pedido (uuid) no se puede adivinar.
create or replace function public.set_order_visit(p_order uuid, p_visit jsonb)
returns void language plpgsql security definer set search_path = public as $$
declare
  cid text := p_visit->>'client_id';
  sid text := p_visit->>'session_id';
begin
  if cid is null or cid !~ '^[0-9]{1,20}\.[0-9]{1,20}$' then return; end if;
  if sid is not null and sid !~ '^[0-9]{1,20}$' then sid := null; end if;
  update public.orders
     set ga_visit = jsonb_strip_nulls(jsonb_build_object('client_id', cid, 'session_id', sid))
   where id = p_order and ga_visit is null and created_at > now() - interval '30 minutes';
end $$;

revoke all on function public.set_order_visit(uuid, jsonb) from public;
grant execute on function public.set_order_visit(uuid, jsonb) to anon, authenticated;

-- «API secret» de Measurement Protocol de cada marca (Analytics › Flujos de datos › tu web).
-- Solo lo lee el servidor; el equipo solo ve si está puesto.
create table if not exists public.analytics_secrets (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  ga_api_secret text not null,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.analytics_secrets enable row level security;
revoke all on public.analytics_secrets from anon, authenticated;

-- Guardar desde Admin › SEO. Vacío = se borra (el servidor deja de mandar compras).
create or replace function public.save_ga_api_secret(tenant_slug text, p_secret text)
returns void language plpgsql security definer set search_path = public as $$
declare t uuid;
begin
  select id into t from public.tenants where slug = tenant_slug;
  if t is null or not public.is_member(t) then raise exception 'Sin acceso'; end if;
  if coalesce(trim(p_secret), '') = '' then
    delete from public.analytics_secrets where tenant_id = t;
    return;
  end if;
  if trim(p_secret) !~ '^[A-Za-z0-9_-]{10,64}$' then raise exception 'Revisa el secreto: son letras, números, guiones y guiones bajos'; end if;
  insert into public.analytics_secrets (tenant_id, ga_api_secret, updated_by) values (t, trim(p_secret), auth.uid())
    on conflict (tenant_id) do update set ga_api_secret = excluded.ga_api_secret, updated_at = now(), updated_by = excluded.updated_by;
end $$;

-- ¿Ya está puesto? (para mostrarlo en el admin sin revelar el valor)
create or replace function public.ga_api_secret_set(tenant_slug text)
returns timestamptz language plpgsql stable security definer set search_path = public as $$
declare t uuid; at timestamptz;
begin
  select id into t from public.tenants where slug = tenant_slug;
  if t is null or not public.is_member(t) then raise exception 'Sin acceso'; end if;
  select updated_at into at from public.analytics_secrets where tenant_id = t;
  return at;
end $$;

revoke all on function public.save_ga_api_secret(text, text) from public;
revoke all on function public.ga_api_secret_set(text) from public;
grant execute on function public.save_ga_api_secret(text, text) to authenticated;
grant execute on function public.ga_api_secret_set(text) to authenticated;
