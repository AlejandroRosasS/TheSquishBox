-- Shopin (SuperAdmin de la plataforma), fase S1: ver marcas y su salud.
-- Nada de esto cambia la tienda ni el admin de cada marca.
--
-- · platform_admins: quién entra a Shopin. NO da acceso al admin de ninguna marca (is_member() no cambia).
-- · tenant_accounts: estado, plan y cobro de cada marca. Va en tabla aparte porque `tenants` es de
--   lectura pública y su equipo la puede editar; esto solo lo ve la plataforma.
-- · platform_audit: registro de todo lo que se hace desde Shopin. Solo se agrega, nunca se edita ni se borra.
--
-- Shopin lee y escribe desde el servidor con la clave secreta; las políticas de abajo solo dejan
-- que un admin de plataforma lea con su sesión, por si alguna pantalla lo necesita.

create table if not exists public.platform_admins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'owner' check (role in ('owner', 'support')),
  created_at timestamptz not null default now()
);

alter table public.platform_admins enable row level security;
drop policy if exists "plataforma: cada uno se ve" on public.platform_admins;
create policy "plataforma: cada uno se ve" on public.platform_admins for select using (user_id = auth.uid());

create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid());
$$;
grant execute on function public.is_platform_admin() to authenticated;

create table if not exists public.tenant_accounts (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  status text not null default 'pilot' check (status in ('pilot', 'active', 'suspended', 'closed')),
  plan text,                              -- nombre del plan; null = sin plan definido
  monthly_fee numeric(10,2),              -- monto mensual en PEN; null = sin definir (piloto gratis)
  paid_until date,                        -- suscripción pagada hasta esta fecha (hora de Lima)
  launched_at timestamptz,                -- cuando la tienda salió en su dominio
  note text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table public.tenant_accounts enable row level security;
drop policy if exists "cuentas: plataforma ve" on public.tenant_accounts;
create policy "cuentas: plataforma ve" on public.tenant_accounts for select using (public.is_platform_admin());

create table if not exists public.platform_audit (
  id bigint generated always as identity primary key,
  actor uuid references auth.users(id) on delete set null,
  tenant_id uuid references public.tenants(id) on delete set null,
  action text not null,                   -- p. ej. login, tenant.status, support.enter
  detail jsonb not null default '{}',
  at timestamptz not null default now()
);
create index if not exists platform_audit_tenant on public.platform_audit (tenant_id, at desc);

alter table public.platform_audit enable row level security;
drop policy if exists "auditoría: plataforma ve" on public.platform_audit;
create policy "auditoría: plataforma ve" on public.platform_audit for select using (public.is_platform_admin());
-- Sin políticas de insert/update/delete: solo el servidor (clave secreta) agrega filas.
revoke update, delete, truncate on public.platform_audit from anon, authenticated;

-- Último pedido de cada marca (para la lista de Shopin). Solo la usa el servidor.
create or replace function public.shopin_last_orders()
returns table (tenant_id uuid, last_at timestamptz) language sql stable set search_path = public as $$
  select o.tenant_id, max(o.created_at) from public.orders o group by o.tenant_id;
$$;
revoke execute on function public.shopin_last_orders() from public, anon, authenticated;
grant execute on function public.shopin_last_orders() to service_role;

-- Estado inicial de las marcas que ya existen (no pisa lo que se haya cambiado después).
insert into public.tenant_accounts (tenant_id, status, launched_at)
  select id, 'active', '2026-11-12 22:05:00+00' from public.tenants where slug = 'squish'
  on conflict (tenant_id) do nothing;
insert into public.tenant_accounts (tenant_id, status)
  select id, 'pilot' from public.tenants where slug <> 'squish'
  on conflict (tenant_id) do nothing;

-- El primer admin de plataforma se agrega aparte (no va en el repo):
--   insert into public.platform_admins (user_id, role)
--     select id, 'owner' from auth.users where email = '<tu correo>';
