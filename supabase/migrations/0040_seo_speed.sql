-- Inteligencia SEO · velocidad en celular (PageSpeed Insights / Core Web Vitals).
-- · seo_speed: última medición por página (cron semanal de Shopin, lunes 7:00 Lima). Lab (Lighthouse) y, si Google
--   tiene suficientes visitas reales, datos de campo (CrUX).
-- · Regla nueva por plan `speed`: detalle de todas las páginas (Pro y Deluxe). Free ve solo el puntaje del inicio.
-- Se puede correr más de una vez.

create table if not exists public.seo_speed (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  path text not null,
  url text not null,
  strategy text not null default 'mobile' check (strategy in ('mobile', 'desktop')),
  checked_at timestamptz not null default now(),
  score smallint,            -- 0 a 100 (Lighthouse, rendimiento)
  lcp_ms integer,            -- Largest Contentful Paint (lab)
  cls real,                  -- Cumulative Layout Shift (lab)
  tbt_ms integer,            -- Total Blocking Time (lab, reemplaza a INP en laboratorio)
  fcp_ms integer,
  field_lcp_ms integer,      -- datos reales (CrUX, percentil 75); null = pocas visitas
  field_inp_ms integer,
  field_cls real,
  field_category text,       -- FAST | AVERAGE | SLOW
  error text,
  primary key (tenant_id, path, strategy)
);
alter table public.seo_speed enable row level security;
drop policy if exists "seo_speed: equipo lee" on public.seo_speed;
create policy "seo_speed: equipo lee" on public.seo_speed for select using (public.is_member(tenant_id) or public.is_platform_admin());

-- Regla nueva por plan. No pisa lo ya editado.
update public.platform_settings s set value = (
  select jsonb_object_agg(k, case
    when k = 'free' and jsonb_typeof(v) = 'object' then jsonb_build_object('speed', false) || v
    when k in ('pro', 'deluxe') and jsonb_typeof(v) = 'object' then jsonb_build_object('speed', true) || v
    else v end)
  from jsonb_each(s.value) e(k, v)
) where key = 'seo_rules';
