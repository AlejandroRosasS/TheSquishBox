-- Inteligencia SEO · autoridad (enlaces de otras webs hacia la tienda).
-- · Checklist «Fuera de tu web» (todos los planes): usa seo_recos con claves off:<paso>; no necesita tabla.
-- · seo_links: mediciones de enlaces. source = 'bing' (Bing Webmaster Tools, gratis, referencia; Pro) o
--   'dataforseo' (pago por uso; Deluxe, activable por marca desde Shopin).
-- · seo_links_usage: cada medición de DataForSEO con su costo y, si pasó lo incluido en el mes, la tarifa de exceso
--   (se suma al próximo cobro del plan; en marcas con plan gratis queda en 0).
-- · tenant_accounts.links_enabled: Shopin activa DataForSEO para la marca.
-- · platform_settings 'links': precios, incluidas por mes, exceso y tope de gasto (Shopin › Planes).
-- · Regla nueva por plan `links`: 'none' | 'bing' | 'full'.
-- Se puede correr más de una vez.

alter table public.tenant_accounts add column if not exists links_enabled boolean not null default false;

create table if not exists public.seo_links (
  id bigserial primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  source text not null check (source in ('bing', 'dataforseo')),
  checked_at timestamptz not null default now(),
  backlinks integer,            -- enlaces que apuntan a la tienda
  referring_domains integer,    -- webs distintas que la enlazan
  rank integer,                 -- autoridad de DataForSEO (0 a 1000)
  spam_score integer,           -- 0 a 100 (DataForSEO)
  new_domains integer,          -- dominios nuevos desde la medición anterior
  lost_domains integer,         -- dominios perdidos desde la medición anterior
  top jsonb not null default '[]'::jsonb,    -- [{domain, backlinks, rank, first_seen}] o [{url, count}] en Bing
  error text
);
create index if not exists seo_links_tenant on public.seo_links (tenant_id, source, checked_at desc);
alter table public.seo_links enable row level security;
drop policy if exists "seo_links: equipo lee" on public.seo_links;
create policy "seo_links: equipo lee" on public.seo_links for select using (public.is_member(tenant_id) or public.is_platform_admin());

create table if not exists public.seo_links_usage (
  id bigserial primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('auto', 'included', 'extra')),
  cost_usd numeric(8, 4) not null default 0,   -- lo que costó en DataForSEO
  fee_pen numeric(8, 2) not null default 0,    -- tarifa de exceso que paga la marca (con IGV)
  billed_at timestamptz,                       -- cuándo se sumó a un cobro
  by uuid
);
create index if not exists seo_links_usage_tenant on public.seo_links_usage (tenant_id, at desc);
alter table public.seo_links_usage enable row level security;
drop policy if exists "seo_links_usage: equipo lee" on public.seo_links_usage;
create policy "seo_links_usage: equipo lee" on public.seo_links_usage for select using (public.is_member(tenant_id) or public.is_platform_admin());

insert into public.platform_settings (key, value) values ('links', '{
  "usdPerCheck": 0.06,
  "includedPerMonth": 2,
  "overagePen": 3,
  "capUsd": 1
}'::jsonb) on conflict (key) do nothing;

-- Regla nueva por plan. No pisa lo ya editado.
update public.platform_settings s set value = (
  select jsonb_object_agg(k, case
    when k = 'free' and jsonb_typeof(v) = 'object' then jsonb_build_object('links', 'none') || v
    when k = 'pro' and jsonb_typeof(v) = 'object' then jsonb_build_object('links', 'bing') || v
    when k = 'deluxe' and jsonb_typeof(v) = 'object' then jsonb_build_object('links', 'full') || v
    else v end)
  from jsonb_each(s.value) e(k, v)
) where key = 'seo_rules';

-- seo_access devuelve también si DataForSEO está activo para la marca.
create or replace function public.seo_links_enabled(tenant_slug text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(a.links_enabled, false)
  from public.tenants t left join public.tenant_accounts a on a.tenant_id = t.id
  where t.slug = tenant_slug and (public.is_member(t.id) or public.is_platform_admin());
$$;
grant execute on function public.seo_links_enabled(text) to authenticated;
