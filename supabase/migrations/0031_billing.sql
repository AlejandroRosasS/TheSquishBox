-- 0031 · Planes · fase 3: cobro automático con tarjeta guardada (cuenta Culqi de la PLATAFORMA, no de la marca).
--
-- · platform_secrets: llaves de la cuenta Culqi de la empresa. Solo el servidor (service_role) las lee.
-- · platform_settings 'billing': interruptor general (arranca APAGADO), días de gracia y reintentos.
-- · billing_profiles: cliente y tarjeta guardada de cada marca en Culqi (solo últimos 4 dígitos y marca).
-- · billing_charges: cada cobro (alta, cambio de plan, renovación), aprobado o rechazado, con su recibo.
-- · tenant_accounts: billing_state (none | active | grace | lapsed) y grace_until. paid_until ya existía.
-- Se puede correr más de una vez.

create table if not exists public.platform_secrets (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.platform_secrets enable row level security;
revoke all on public.platform_secrets from anon, authenticated;

insert into public.platform_settings (key, value) values ('billing', '{
  "enabled": false, "graceDays": 7, "retryDays": [1, 3, 5]
}'::jsonb) on conflict (key) do nothing;

alter table public.tenant_accounts add column if not exists billing_state text not null default 'none';
alter table public.tenant_accounts add column if not exists grace_until date;
alter table public.tenant_accounts drop constraint if exists tenant_accounts_billing_state_check;
alter table public.tenant_accounts add constraint tenant_accounts_billing_state_check
  check (billing_state in ('none', 'active', 'grace', 'lapsed'));

create table if not exists public.billing_profiles (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  live boolean not null default false,          -- llaves de producción o de prueba
  customer_id text,                             -- cus_… en Culqi
  card_id text,                                 -- crd_… en Culqi
  card_brand text,
  card_last4 text,
  email text,                                   -- a quién va el recibo
  ruc text,                                     -- para la factura (opcional: sin RUC, boleta)
  business_name text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);
alter table public.billing_profiles enable row level security;
drop policy if exists "perfil de cobro: plataforma ve" on public.billing_profiles;
create policy "perfil de cobro: plataforma ve" on public.billing_profiles for select using (public.is_platform_admin());
drop policy if exists "perfil de cobro: equipo ve" on public.billing_profiles;
create policy "perfil de cobro: equipo ve" on public.billing_profiles for select using (public.is_member(tenant_id));
revoke insert, update, delete on public.billing_profiles from anon, authenticated;

create table if not exists public.billing_charges (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null check (kind in ('start', 'upgrade', 'renewal')),
  plan text not null check (plan in ('pro', 'deluxe')),
  period_start date not null,
  period_end date not null,
  amount numeric(10,2) not null,                -- con IGV
  status text not null check (status in ('paid', 'failed')),
  charge_id text,                               -- chr_… en Culqi
  error text,
  live boolean not null default false,
  receipt_url text,                             -- comprobante electrónico, cuando exista
  created_at timestamptz not null default now()
);
create index if not exists billing_charges_tenant on public.billing_charges (tenant_id, created_at desc);
-- Una sola renovación aprobada por periodo: correr el cobro dos veces no cobra dos veces.
create unique index if not exists billing_charges_once on public.billing_charges (tenant_id, kind, period_start) where status = 'paid' and kind = 'renewal';
alter table public.billing_charges enable row level security;
drop policy if exists "cobros: plataforma ve" on public.billing_charges;
create policy "cobros: plataforma ve" on public.billing_charges for select using (public.is_platform_admin());
drop policy if exists "cobros: equipo ve" on public.billing_charges;
create policy "cobros: equipo ve" on public.billing_charges for select using (public.is_member(tenant_id));
revoke insert, update, delete on public.billing_charges from anon, authenticated;

-- tenant_billing: estado de cobro, tarjeta y recibos de la marca (para Ajustes › Suscripción).
create or replace function public.tenant_billing(tenant_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tid uuid;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;
  return (
    select jsonb_build_object(
      'enabled', coalesce((select (value->>'enabled')::boolean from public.platform_settings where key = 'billing'), false),
      'state', coalesce(a.billing_state, 'none'),
      'paid_until', a.paid_until,
      'grace_until', a.grace_until,
      'card', case when p.card_id is null then null else jsonb_build_object('brand', p.card_brand, 'last4', p.card_last4) end,
      'email', p.email,
      'ruc', p.ruc,
      'business_name', p.business_name,
      'charges', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'plan', c.plan, 'amount', c.amount,
                              'status', c.status, 'period_start', c.period_start, 'period_end', c.period_end,
                              'receipt_url', c.receipt_url, 'created_at', c.created_at) order by c.created_at desc)
                           from (select * from public.billing_charges where tenant_id = tid order by created_at desc limit 24) c), '[]'::jsonb)
    )
    from (select tid as id) t
    left join public.tenant_accounts a on a.tenant_id = t.id
    left join public.billing_profiles p on p.tenant_id = t.id
  );
end;
$$;
revoke execute on function public.tenant_billing(text) from public, anon;
grant execute on function public.tenant_billing(text) to authenticated, service_role;
