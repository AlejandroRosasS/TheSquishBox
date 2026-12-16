-- Clientes y recompras.
-- · El permiso para promociones se marca en el checkout (todos los planes) y se guarda en orders.customer.marketing
--   (place_order ya copia el objeto customer completo: no hace falta tocarla).
-- · Admin › Clientes (lista armada con los pedidos, «Escribir» por WhatsApp, exportar .vcf y CSV para Meta,
--   recordatorio de recompra): qué plan habilita cada función se configura en Shopin › Planes (platform_settings 'crm_rules').
-- · Shopin › Ficha puede dar días gratis de Clientes a una marca (tenant_accounts.crm_trial_until), p. ej. para migrar.
-- · crm_contacts: lo que la marca agrega o cambia de un cliente (clientes de Instagram/WhatsApp, permiso dado por
--   WhatsApp, baja de promociones, último mensaje enviado, nota).
-- Se puede correr más de una vez.

alter table public.tenant_accounts add column if not exists crm_trial_until date;

insert into public.platform_settings (key, value) values ('crm_rules', '{
  "list": "pro", "write": "pro", "export": "pro", "reminder": "pro", "reminderDays": 45, "trialDays": 30
}'::jsonb) on conflict (key) do nothing;

-- ── Datos propios de cada cliente (por celular) ──
create table if not exists public.crm_contacts (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  phone text not null check (phone ~ '^[0-9]{6,15}$'),   -- solo dígitos; los de Perú sin el 51
  name text check (name is null or length(name) <= 120),
  email text check (email is null or length(email) <= 160),
  source text check (source is null or source in ('manual', 'import')), -- null = solo existe por sus pedidos web
  consent_at timestamptz,     -- permiso para promociones dado fuera de la web (WhatsApp, en persona)
  opt_out_at timestamptz,     -- pidió no recibir más promociones
  contacted_at timestamptz,   -- último «Escribir» desde Clientes
  note text check (note is null or length(note) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (tenant_id, phone)
);
alter table public.crm_contacts enable row level security;
drop policy if exists "clientes: equipo" on public.crm_contacts;
create policy "clientes: equipo" on public.crm_contacts for all
  using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));

-- Mensaje, cupón y días del recordatorio de cada marca.
create table if not exists public.crm_settings (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  message text check (message is null or length(message) <= 1000),
  coupon text check (coupon is null or length(coupon) <= 40),
  reminder_days integer check (reminder_days is null or reminder_days between 7 and 365),
  updated_at timestamptz not null default now()
);
alter table public.crm_settings enable row level security;
drop policy if exists "clientes: equipo" on public.crm_settings;
create policy "clientes: equipo" on public.crm_settings for all
  using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));

-- ── Plan con el que la marca usa Clientes: días gratis de Shopin = todo abierto ──
create or replace function public.crm_effective_plan(tid uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when ta.crm_trial_until >= (now() at time zone 'America/Lima')::date then 'deluxe'
      else coalesce(ta.plan, 'free')
    end
    from public.tenant_accounts ta where ta.tenant_id = tid
  ), 'free');
$$;

create or replace function public.crm_access(tenant_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tid uuid;
  a record;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;
  select plan, comped, crm_trial_until into a from public.tenant_accounts where tenant_id = tid;
  return jsonb_build_object(
    'plan', coalesce(a.plan, 'free'),
    'comped', coalesce(a.comped, false),
    'trial_until', case when a.crm_trial_until >= (now() at time zone 'America/Lima')::date then a.crm_trial_until end,
    'effective', public.crm_effective_plan(tid),
    'rules', coalesce((select value from public.platform_settings where key = 'crm_rules'), '{}'::jsonb)
  );
end;
$$;

-- ── Lista de clientes: pedidos web (no anulados) agrupados por celular + los agregados a mano ──
-- Solo si el plan de la marca abre la lista (o Shopin).
create or replace function public.crm_customers(tenant_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tid uuid;
  need text;
  eff text;
  rank_of constant jsonb := '{"free": 0, "pro": 1, "deluxe": 2}';
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;
  if not public.is_platform_admin() and auth.role() <> 'service_role' then
    need := coalesce((select value ->> 'list' from public.platform_settings where key = 'crm_rules'), 'pro');
    eff := public.crm_effective_plan(tid);
    if coalesce((rank_of ->> eff)::int, 0) < coalesce((rank_of ->> need)::int, 1) then
      raise exception 'crm_plan' using hint = need;
    end if;
  end if;
  return coalesce((
    with o as (
      select regexp_replace(coalesce(customer ->> 'phone', ''), '\D', '', 'g') as d, customer, items, total, created_at
      from public.orders
      where tenant_id = tid and kind = 'store' and status <> 'cancelled'
    ), n as (
      select case when length(d) = 11 and d like '51%' then substr(d, 3) else d end as phone, customer, items, total, created_at
      from o where length(d) >= 6
    ), g as (
      select phone,
        (array_agg(nullif(trim(customer ->> 'name'), '') order by created_at desc) filter (where nullif(trim(customer ->> 'name'), '') is not null))[1] as name,
        (array_agg(nullif(trim(customer ->> 'email'), '') order by created_at desc) filter (where nullif(trim(customer ->> 'email'), '') is not null))[1] as email,
        count(*)::int as orders,
        sum(total) as spent,
        min(created_at) as first_at,
        max(created_at) as last_at,
        max(created_at) filter (where (customer ->> 'marketing') = 'true') as web_consent_at
      from n group by phone
    ), p as (
      select n.phone, jsonb_agg(distinct it ->> 'name') filter (where coalesce(it ->> 'name', '') <> '') as products
      from n cross join lateral jsonb_array_elements(case when jsonb_typeof(n.items) = 'array' then n.items else '[]'::jsonb end) it
      group by n.phone
    ), allp as (
      select phone from g
      union
      select phone from public.crm_contacts where tenant_id = tid
    )
    select jsonb_agg(jsonb_build_object(
      'phone', a.phone,
      'name', coalesce(c.name, g.name),
      'email', coalesce(c.email, g.email),
      'orders', coalesce(g.orders, 0),
      'spent', coalesce(g.spent, 0),
      'first_at', g.first_at,
      'last_at', g.last_at,
      'products', coalesce(p.products, '[]'::jsonb),
      'web_consent_at', g.web_consent_at,
      'consent_at', c.consent_at,
      'opt_out_at', c.opt_out_at,
      'contacted_at', c.contacted_at,
      'note', c.note,
      'source', c.source
    ) order by g.last_at desc nulls last, c.created_at desc)
    from allp a
    left join g on g.phone = a.phone
    left join p on p.phone = a.phone
    left join public.crm_contacts c on c.tenant_id = tid and c.phone = a.phone
  ), '[]'::jsonb);
end;
$$;

grant execute on function public.crm_access(text) to authenticated;
grant execute on function public.crm_customers(text) to authenticated;
