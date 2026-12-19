-- Precio por exceso de los planes pagados (decidido por Alejandro, 2026-12-19). Aditiva: se puede aplicar
-- antes de desplegar el código.
--
-- · Pro y Deluxe no se cortan al pasar lo incluido en el mes: lo que pasa se cobra con la próxima renovación
--   (como las mediciones extra de enlaces). Free sigue con sus topes y con el paso de plan.
-- · plan_overages: el exceso de cada mes cerrado, una fila por (marca, mes); billed_at = ya sumado a un cobro.
-- · platform_settings 'overage': precios con IGV (por 1.000 visitas, por 1.000 avisos por correo, por GB de
--   video visto) y GB de video visto incluidos en Deluxe.
-- · tenant_accounts.video_serve_mb pasa a ser solo un freno de seguridad (30 GB): hasta 10 GB está incluido,
--   de ahí al freno se cobra como exceso.

create table if not exists public.plan_overages (
  id bigserial primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  period text not null check (period ~ '^\d{4}-\d{2}$'),
  plan text not null,
  visits_over integer not null default 0,
  emails_over integer not null default 0,
  video_gb_over numeric(10, 2) not null default 0,
  fee_pen numeric(10, 2) not null default 0,   -- lo que paga la marca (con IGV)
  billed_at timestamptz,                       -- cuándo se sumó a un cobro
  created_at timestamptz not null default now(),
  unique (tenant_id, period)
);
alter table public.plan_overages enable row level security;
drop policy if exists "plan_overages: equipo lee" on public.plan_overages;
create policy "plan_overages: equipo lee" on public.plan_overages for select using (public.is_member(tenant_id) or public.is_platform_admin());
revoke all on public.plan_overages from anon;
grant select on public.plan_overages to authenticated;
grant all on public.plan_overages to service_role;
grant usage, select on sequence public.plan_overages_id_seq to service_role;

insert into public.platform_settings (key, value) values ('overage', '{
  "enabled": true,
  "visitsPer1000": 1.5,
  "emailsPer1000": 6,
  "videoPerGb": 1.5,
  "videoIncludedGb": 10
}'::jsonb) on conflict (key) do nothing;

alter table public.tenant_accounts alter column video_serve_mb set default 30720;
update public.tenant_accounts set video_serve_mb = 30720 where video_serve_mb = 10240;

-- tenant_usage: igual que en 0053, más 'overage' (precios de exceso) para mostrarlos en Ajustes › Suscripción.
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
    'rules', (select value from public.platform_settings where key = 'plan_rules'),
    'overage', (select value from public.platform_settings where key = 'overage')
  ) into res
  from (select tid as id) t left join public.tenant_accounts a on a.tenant_id = t.id;
  return res;
end;
$$;
revoke execute on function public.tenant_usage(text) from public, anon;
grant execute on function public.tenant_usage(text) to authenticated, service_role;
