-- Bajar lo que cuesta servir cada tienda (2026-12-18). Lo caro no es guardar fotos, es el tráfico de
-- cada visita. Aditiva: se puede aplicar antes de desplegar el código.
--
-- 1) media.variants: anchos (px) de las copias livianas WebP que hay junto a cada foto del bucket
--    «media» («…/abc.jpg» → «…/abc.w480.webp»). La tienda las ofrece con srcset; el admin las genera
--    al subir y, para las fotos de antes y las de Instagram, en segundo plano al abrir el admin.
--    Las copias no cuentan para el espacio de fotos del plan: son un ahorro nuestro, no del cliente.
--
-- 2) tenant_accounts.video_serve_mb: tope de MB de video servidos al mes (tamaño × reproducciones,
--    lo que ya cuenta video_usage). Pasado el tope, la tienda muestra solo las fotos hasta el mes
--    siguiente. 0 = sin tope. Default 50 GB.

alter table public.media
  add column if not exists variants smallint[];

alter table public.tenant_accounts
  add column if not exists video_serve_mb integer not null default 51200 check (video_serve_mb between 0 and 10000000);

-- MB de video servidos este mes (hora de Lima).
create or replace function public.video_served_mb_month(tid uuid)
returns numeric language sql stable security definer set search_path = public as $$
  select coalesce(round(sum(bytes) / 1048576.0, 1), 0)
    from public.video_usage
   where tenant_id = tid and day >= date_trunc('month', (now() at time zone 'America/Lima'))::date;
$$;
revoke execute on function public.video_served_mb_month(uuid) from public, anon, authenticated;
grant execute on function public.video_served_mb_month(uuid) to service_role;

-- video_plan suma «serving»: false cuando la marca pasó su tope de video servido del mes.
create or replace function public.video_plan(tenant_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enabled', coalesce(a.video_enabled, false),
    'quota_mb', coalesce(a.video_quota_mb, 0),
    'used_mb', public.video_used_mb(tenant_slug),
    'serving', coalesce(a.video_serve_mb, 0) = 0 or public.video_served_mb_month(t.id) < a.video_serve_mb
  )
  from public.tenants t left join public.tenant_accounts a on a.tenant_id = t.id
  where t.slug = tenant_slug;
$$;
grant execute on function public.video_plan(text) to anon, authenticated, service_role;

-- tenant_usage: igual que en 0030, pero sin contar las copias livianas (*.w<ancho>.webp).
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
    'plan_next', a.plan_next,
    'plan_next_at', a.plan_next_at,
    'storage_mb', (select coalesce(round(sum((o.metadata->>'size')::bigint) / 1048576.0, 1), 0)
                     from storage.objects o
                    where o.bucket_id = 'media' and o.name like tenant_slug || '/%' and o.name !~* '\.mp4$'
                      and o.name !~* '\.w[0-9]+\.webp$'),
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
    -- Avisos del mes: enviados + cortados por el tope del plan (cuentan para pasar de plan).
    'emails', (select count(*) from public.alert_outbox where tenant_id = tid and channel = 'email'
                and (status = 'sent' or last_error like 'Tope del plan%')
                and (coalesce(sent_at, created_at) at time zone 'America/Lima')::date >= m0),
    'telegram', (select count(*) from public.alert_outbox where tenant_id = tid and channel = 'telegram'
                and (status = 'sent' or last_error like 'Tope del plan%')
                and (coalesce(sent_at, created_at) at time zone 'America/Lima')::date >= m0),
    'prev_emails', (select count(*) from public.alert_outbox where tenant_id = tid and channel = 'email'
                and (status = 'sent' or last_error like 'Tope del plan%')
                and (coalesce(sent_at, created_at) at time zone 'America/Lima')::date >= m1
                and (coalesce(sent_at, created_at) at time zone 'America/Lima')::date < m0),
    'prev_telegram', (select count(*) from public.alert_outbox where tenant_id = tid and channel = 'telegram'
                and (status = 'sent' or last_error like 'Tope del plan%')
                and (coalesce(sent_at, created_at) at time zone 'America/Lima')::date >= m1
                and (coalesce(sent_at, created_at) at time zone 'America/Lima')::date < m0),
    -- Meses cerrados seguidos sobre el tope (los más recientes, hasta el último mes que no pasó).
    'over_months', (select count(*) from public.plan_months
                     where tenant_id = tid and over
                       and period > coalesce((select max(period) from public.plan_months where tenant_id = tid and not over), '')),
    'counting_since', (select min(day) from public.store_traffic where tenant_id = tid),
    'limits', (select value from public.platform_settings where key = 'plans'),
    'rules', (select value from public.platform_settings where key = 'plan_rules')
  ) into res
  from (select tid as id) t left join public.tenant_accounts a on a.tenant_id = t.id;
  return res;
end;
$$;
revoke execute on function public.tenant_usage(text) from public, anon;
grant execute on function public.tenant_usage(text) to authenticated, service_role;
