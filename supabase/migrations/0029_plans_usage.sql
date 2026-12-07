-- 0029 · Planes (Free, Pro, Deluxe) · fase 1: medir el consumo de cada marca, sin cobrar nada.
--
-- · tenant_accounts.plan pasa a ser 'free' | 'pro' | 'deluxe'; tenant_accounts.comped = «gratis por decisión
--   de la plataforma» (pilotos y marcas clave: no se les cobra ni se les manda correos de cobro).
-- · store_traffic: visitas y páginas vistas por marca y día (hora de Lima). Contador propio, sin cookies,
--   para no depender de Google Analytics. La tienda suma con la función store_view().
-- · platform_settings 'plans': precios y topes de cada plan (se editarán en Shopin › Planes).
-- · tenant_usage(slug): consumo del mes (espacio, visitas, pedidos) para Shopin y para el admin de la marca.
-- Se puede correr más de una vez.

-- Plan de cada marca ------------------------------------------------------------------------------
alter table public.tenant_accounts add column if not exists comped boolean not null default false;

-- Las marcas que ya existen (Squish, Bloom, Mini Maquetas) son pilotos: Pro gratis, sin fecha.
update public.tenant_accounts set plan = 'pro', comped = true where plan is null or plan not in ('free', 'pro', 'deluxe');
-- Marca con videos prendidos a mano (PR #99) = Deluxe.
update public.tenant_accounts set plan = 'deluxe' where coalesce(video_enabled, false) and plan <> 'deluxe';

alter table public.tenant_accounts alter column plan set default 'free';
update public.tenant_accounts set plan = 'free' where plan is null;
alter table public.tenant_accounts alter column plan set not null;
alter table public.tenant_accounts drop constraint if exists tenant_accounts_plan_check;
alter table public.tenant_accounts add constraint tenant_accounts_plan_check check (plan in ('free', 'pro', 'deluxe'));

-- Precios y topes (en soles; null = sin límite). Solo se inserta si no existe: Shopin › Planes lo cambia.
insert into public.platform_settings (key, value) values ('plans', '{
  "free":   {"price": 0,     "storageMb": 50,   "visits": 3000,   "orders": 30,   "videoMb": 0},
  "pro":    {"price": 19.9,  "storageMb": 1024, "visits": 30000,  "orders": 300,  "videoMb": 0},
  "deluxe": {"price": 69.9,  "storageMb": 5120, "visits": 100000, "orders": null, "videoMb": 5120}
}'::jsonb) on conflict (key) do nothing;

-- Visitas ----------------------------------------------------------------------------------------
create table if not exists public.store_traffic (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  day date not null,
  visits integer not null default 0,   -- una por persona y pestaña abierta (sessionStorage)
  views integer not null default 0,    -- cada página que se mira
  primary key (tenant_id, day)
);
alter table public.store_traffic enable row level security;
drop policy if exists "tráfico: plataforma ve" on public.store_traffic;
create policy "tráfico: plataforma ve" on public.store_traffic for select using (public.is_platform_admin());

-- La tienda avisa cada página vista. new_visit = primera página de esa visita.
create or replace function public.store_view(tenant_slug text, new_visit boolean)
returns void language plpgsql security definer set search_path = public as $$
declare
  tid uuid;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return; end if;
  insert into public.store_traffic as s (tenant_id, day, visits, views)
    values (tid, (now() at time zone 'America/Lima')::date, case when new_visit then 1 else 0 end, 1)
    on conflict (tenant_id, day) do update
      set visits = s.visits + case when new_visit then 1 else 0 end, views = s.views + 1;
end;
$$;
revoke execute on function public.store_view(text, boolean) from public;
grant execute on function public.store_view(text, boolean) to anon, authenticated;

-- Consumo del mes ---------------------------------------------------------------------------------
-- Lo ven el equipo de la marca y la plataforma. Mes calendario en hora de Lima; «prev» = mes anterior
-- (la regla de «2 meses seguidos sobre el tope» lo necesita).
create or replace function public.tenant_usage(tenant_slug text)
returns jsonb language plpgsql stable security definer set search_path = public, storage as $$
declare
  tid uuid;
  m0 date := date_trunc('month', (now() at time zone 'America/Lima'))::date;
  m1 date := (date_trunc('month', (now() at time zone 'America/Lima')) - interval '1 month')::date;
  res jsonb;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;

  select jsonb_build_object(
    'plan', coalesce(a.plan, 'free'),
    'comped', coalesce(a.comped, false),
    'storage_mb', (select coalesce(round(sum((o.metadata->>'size')::bigint) / 1048576.0, 1), 0)
                     from storage.objects o
                    where o.bucket_id = 'media' and o.name like tenant_slug || '/%' and o.name !~* '\.mp4$'),
    'video_mb', public.video_used_mb(tenant_slug),
    'visits', (select coalesce(sum(visits), 0) from public.store_traffic where tenant_id = tid and day >= m0),
    'views', (select coalesce(sum(views), 0) from public.store_traffic where tenant_id = tid and day >= m0),
    'orders', (select count(*) from public.orders
                where tenant_id = tid and kind = 'store'
                  and status <> 'cancelled' and payment_status not in ('failed', 'refunded')
                  and (created_at at time zone 'America/Lima')::date >= m0),
    'prev_visits', (select coalesce(sum(visits), 0) from public.store_traffic where tenant_id = tid and day >= m1 and day < m0),
    'prev_orders', (select count(*) from public.orders
                     where tenant_id = tid and kind = 'store'
                       and status <> 'cancelled' and payment_status not in ('failed', 'refunded')
                       and (created_at at time zone 'America/Lima')::date >= m1
                       and (created_at at time zone 'America/Lima')::date < m0),
    'counting_since', (select min(day) from public.store_traffic where tenant_id = tid),
    'limits', (select value from public.platform_settings where key = 'plans')
  ) into res
  from (select tid as id) t left join public.tenant_accounts a on a.tenant_id = t.id;
  return res;
end;
$$;
revoke execute on function public.tenant_usage(text) from public, anon;
grant execute on function public.tenant_usage(text) to authenticated, service_role;
