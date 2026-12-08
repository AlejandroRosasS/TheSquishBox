-- Mínimo de Supabase para probar 0032 + 0035 en un Postgres local (scripts/test-invoicing-db.sh).
-- NO es una migración: nunca se corre en Supabase.
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role; end if;
end $$;
create schema if not exists auth;
create table auth.users (id uuid primary key default gen_random_uuid(), email text);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('test.role', true), ''), 'service_role') $$;
create table public.tenants (id uuid primary key default gen_random_uuid(), slug text not null unique, name text not null);
create table public.tenant_members (tenant_id uuid references public.tenants(id), user_id uuid references auth.users(id), role text, primary key (tenant_id, user_id));
create function public.is_member(t uuid) returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.tenant_members m where m.tenant_id = t and m.user_id = auth.uid()); $$;
create table public.platform_admins (user_id uuid primary key references auth.users(id), role text not null default 'owner' check (role in ('owner', 'support')));
create function public.is_platform_admin() returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid()); $$;
create table public.tenant_accounts (tenant_id uuid primary key references public.tenants(id), status text default 'active', plan text, comped boolean default false,
  monthly_fee numeric(10,2), paid_until date, plan_next text, plan_next_at date);
create table public.platform_settings (key text primary key, value jsonb not null, updated_at timestamptz default now());
