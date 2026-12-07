-- 0030 · Planes · fase 2: reglas configurables, cambio de plan programado y avisos por correo.
--
-- · platform_settings 'plan_rules': meses seguidos sobre el tope para pasar de plan (arranca en 2),
--   días de aviso antes del cambio, % para «estás cerca» y correo que recibe copia de cada aviso.
-- · tenant_accounts.plan_next / plan_next_at: cambio de plan programado (la revisión diaria lo aplica ese día).
-- · plan_months: foto de cada mes cerrado (visitas, pedidos, si pasó el tope) para contar meses seguidos.
-- · plan_notices: cada correo de aviso enviado (uno por tipo y periodo: nunca se repite).
-- Se puede correr más de una vez.

insert into public.platform_settings (key, value) values ('plan_rules', '{
  "overMonths": 2, "noticeDays": 30, "nearPct": 80, "copyEmail": "contacto@prep4sales.com"
}'::jsonb) on conflict (key) do nothing;

alter table public.tenant_accounts add column if not exists plan_next text;
alter table public.tenant_accounts add column if not exists plan_next_at date;
alter table public.tenant_accounts drop constraint if exists tenant_accounts_plan_next_check;
alter table public.tenant_accounts add constraint tenant_accounts_plan_next_check check (plan_next is null or plan_next in ('free', 'pro', 'deluxe'));

create table if not exists public.plan_months (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  period text not null,                 -- 'AAAA-MM' (hora de Lima)
  plan text not null,
  visits integer not null default 0,
  orders integer not null default 0,
  over boolean not null default false,  -- pasó el tope de visitas o de pedidos de su plan
  created_at timestamptz not null default now(),
  primary key (tenant_id, period)
);
alter table public.plan_months enable row level security;
drop policy if exists "meses: plataforma ve" on public.plan_months;
create policy "meses: plataforma ve" on public.plan_months for select using (public.is_platform_admin());

create table if not exists public.plan_notices (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null,                   -- near, over, scheduled, remind7, remind1, changed
  period text not null,                 -- 'AAAA-MM' o la fecha del cambio: evita repetir el mismo aviso
  sent_to text[] not null default '{}',
  ok boolean not null default true,
  error text,
  created_at timestamptz not null default now(),
  unique (tenant_id, kind, period)
);
alter table public.plan_notices enable row level security;
drop policy if exists "avisos de plan: plataforma ve" on public.plan_notices;
create policy "avisos de plan: plataforma ve" on public.plan_notices for select using (public.is_platform_admin());

-- tenant_usage suma el cambio programado y las reglas (para la franja del admin).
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
