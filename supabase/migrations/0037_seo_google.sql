-- 0037 · Inteligencia SEO, fase 1: datos de Google Search Console guardados por marca.
--
-- · seo_google: conexión de cada marca con su propiedad de Search Console (la llena el cron de Shopin).
-- · seo_sync_runs: registro de cada sincronización (para ver errores y atrasos).
-- · seo_daily: totales diarios de la tienda (clics, impresiones, posición media). Fuente de los gráficos.
-- · seo_page_daily: totales diarios por página.
-- · seo_query_daily: detalle diario por consulta, página y dispositivo. Google oculta las búsquedas raras,
--   así que la suma de esta tabla es menor que seo_daily: es normal.
-- · seo_keyword_groups / seo_keywords: palabras objetivo de cada marca (las define el equipo).
-- · seo_report(slug, días): todo lo que muestra el panel (admin de la marca y Shopin), ya agregado. El período
--   termina en el último día cubierto por la sincronización y se compara con el período anterior del mismo largo.
--
-- Posición: se guarda la media que da Google y se agrega ponderada por impresiones (nunca promedio simple).
-- CTR agregado = clics / impresiones. Solo escribe el servidor (clave secreta); el equipo de la marca lee lo suyo.
-- Se puede correr más de una vez.

-- Conexión ---------------------------------------------------------------------------------------
create table if not exists public.seo_google (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  site_url text,                       -- 'sc-domain:thesquishbox.com' o 'https://www.ejemplo.com/'
  status text not null default 'pending' check (status in ('pending', 'ok', 'no_access', 'error')),
  last_sync_at timestamptz,
  last_error text,
  data_from date,                      -- primer día ya cargado (la carga inicial va hacia atrás hasta 16 meses)
  data_until date,                     -- último día cubierto por una sincronización exitosa
  updated_at timestamptz not null default now()
);
alter table public.seo_google enable row level security;
drop policy if exists "seo_google: equipo lee" on public.seo_google;
create policy "seo_google: equipo lee" on public.seo_google for select using (public.is_member(tenant_id) or public.is_platform_admin());

create table if not exists public.seo_sync_runs (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  ok boolean,
  day_from date,
  day_to date,
  rows integer not null default 0,
  requests integer not null default 0,
  message text
);
create index if not exists seo_sync_runs_tenant on public.seo_sync_runs (tenant_id, started_at desc);
alter table public.seo_sync_runs enable row level security;
drop policy if exists "seo_sync_runs: plataforma ve" on public.seo_sync_runs;
create policy "seo_sync_runs: plataforma ve" on public.seo_sync_runs for select using (public.is_platform_admin());

-- Datos de Google --------------------------------------------------------------------------------
create table if not exists public.seo_daily (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  day date not null,
  clicks integer not null default 0,
  impressions integer not null default 0,
  position real,                       -- posición media de Google ese día
  primary key (tenant_id, day)
);
alter table public.seo_daily enable row level security;
drop policy if exists "seo_daily: equipo lee" on public.seo_daily;
create policy "seo_daily: equipo lee" on public.seo_daily for select using (public.is_member(tenant_id) or public.is_platform_admin());

create table if not exists public.seo_page_daily (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  day date not null,
  page text not null,
  clicks integer not null default 0,
  impressions integer not null default 0,
  position real,
  primary key (tenant_id, day, page)
);
alter table public.seo_page_daily enable row level security;
drop policy if exists "seo_page_daily: equipo lee" on public.seo_page_daily;
create policy "seo_page_daily: equipo lee" on public.seo_page_daily for select using (public.is_member(tenant_id) or public.is_platform_admin());

create table if not exists public.seo_query_daily (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  day date not null,
  query text not null,
  page text not null,
  device text not null,                -- DESKTOP | MOBILE | TABLET
  clicks integer not null default 0,
  impressions integer not null default 0,
  position real,
  primary key (tenant_id, day, query, page, device)
);
create index if not exists seo_query_daily_query on public.seo_query_daily (tenant_id, query);
alter table public.seo_query_daily enable row level security;
drop policy if exists "seo_query_daily: equipo lee" on public.seo_query_daily;
create policy "seo_query_daily: equipo lee" on public.seo_query_daily for select using (public.is_member(tenant_id) or public.is_platform_admin());

-- Palabras objetivo ------------------------------------------------------------------------------
create table if not exists public.seo_keyword_groups (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 60),
  is_brand boolean not null default false,   -- búsquedas de la marca (se separan de las genéricas)
  sort integer not null default 0,
  created_at timestamptz not null default now()
);
create index if not exists seo_keyword_groups_tenant on public.seo_keyword_groups (tenant_id);
alter table public.seo_keyword_groups enable row level security;
drop policy if exists "seo_groups: equipo lee" on public.seo_keyword_groups;
drop policy if exists "seo_groups: gerencia escribe" on public.seo_keyword_groups;
create policy "seo_groups: equipo lee" on public.seo_keyword_groups for select using (public.is_member(tenant_id) or public.is_platform_admin());
create policy "seo_groups: gerencia escribe" on public.seo_keyword_groups for all using (public.is_manager(tenant_id)) with check (public.is_manager(tenant_id));

create table if not exists public.seo_keywords (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  group_id uuid references public.seo_keyword_groups(id) on delete set null,
  phrase text not null check (length(trim(phrase)) between 1 and 120),
  match text not null default 'contains' check (match in ('exact', 'contains')),
  priority smallint not null default 2 check (priority between 1 and 3),   -- 1 alta, 2 media, 3 baja
  target_url text,
  active boolean not null default true,
  source text not null default 'manual' check (source in ('manual', 'suggested')),
  created_at timestamptz not null default now()
);
create unique index if not exists seo_keywords_phrase on public.seo_keywords (tenant_id, lower(trim(phrase)));
alter table public.seo_keywords enable row level security;
drop policy if exists "seo_keywords: equipo lee" on public.seo_keywords;
drop policy if exists "seo_keywords: gerencia escribe" on public.seo_keywords;
create policy "seo_keywords: equipo lee" on public.seo_keywords for select using (public.is_member(tenant_id) or public.is_platform_admin());
create policy "seo_keywords: gerencia escribe" on public.seo_keywords for all using (public.is_manager(tenant_id)) with check (public.is_manager(tenant_id));

-- ¿La consulta cuenta para la palabra objetivo? Sin distinguir mayúsculas.
create or replace function public.seo_kw_match(q text, phrase text, how text)
returns boolean language sql immutable as $$
  select case when how = 'exact' then lower(q) = lower(trim(phrase))
              else strpos(lower(q), lower(trim(phrase))) > 0 end;
$$;

-- Informe ----------------------------------------------------------------------------------------
-- Todo agregado en la base: el panel no descarga filas sueltas. El período anterior tiene el mismo largo.
create or replace function public.seo_report(tenant_slug text, n_days integer)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tid uuid;
  d_to date;
  d_from date;
  p_to date;
  p_from date;
  res jsonb;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;
  n_days := greatest(1, least(coalesce(n_days, 28), 486));
  select coalesce(g.data_until, ((now() at time zone 'America/Lima')::date - 1)) into d_to
    from (select 1) x left join public.seo_google g on g.tenant_id = tid;
  d_from := d_to - (n_days - 1);
  p_to := d_from - 1;
  p_from := p_to - (n_days - 1);

  with
  tot as (
    select
      coalesce(sum(clicks) filter (where day between d_from and d_to), 0) as c,
      coalesce(sum(impressions) filter (where day between d_from and d_to), 0) as i,
      sum(position * impressions) filter (where day between d_from and d_to) as pw,
      count(*) filter (where day between d_from and d_to) as days,
      coalesce(sum(clicks) filter (where day between p_from and p_to), 0) as pc,
      coalesce(sum(impressions) filter (where day between p_from and p_to), 0) as pi,
      sum(position * impressions) filter (where day between p_from and p_to) as ppw,
      count(*) filter (where day between p_from and p_to) as pdays
    from public.seo_daily where tenant_id = tid and day between p_from and d_to
  ),
  qrows as (
    select * from public.seo_query_daily where tenant_id = tid and day between p_from and d_to
  ),
  qagg as (
    select query,
      sum(clicks) filter (where day >= d_from) as c,
      sum(impressions) filter (where day >= d_from) as i,
      sum(position * impressions) filter (where day >= d_from) as pw,
      sum(clicks) filter (where day <= p_to) as pc,
      sum(impressions) filter (where day <= p_to) as pi,
      sum(position * impressions) filter (where day <= p_to) as ppw
    from qrows group by query
  ),
  qfirst as (
    select query, min(day) as first_day from public.seo_query_daily
    where tenant_id = tid and query in (select query from qagg where coalesce(i, 0) > 0) group by query
  ),
  kws as (
    select k.*, g.name as group_name, coalesce(g.is_brand, false) as is_brand
    from public.seo_keywords k left join public.seo_keyword_groups g on g.id = k.group_id
    where k.tenant_id = tid
  ),
  kstats as (
    select k.id,
      coalesce(sum(r.clicks) filter (where r.day >= d_from), 0) as c,
      coalesce(sum(r.impressions) filter (where r.day >= d_from), 0) as i,
      sum(r.position * r.impressions) filter (where r.day >= d_from) as pw,
      coalesce(sum(r.impressions) filter (where r.day <= p_to), 0) as pi,
      sum(r.position * r.impressions) filter (where r.day <= p_to) as ppw
    from kws k left join qrows r on public.seo_kw_match(r.query, k.phrase, k.match)
    group by k.id
  ),
  kseen as (
    select k.id, min(r.day) as first_day, max(r.day) as last_day
    from kws k join public.seo_query_daily r
      on r.tenant_id = tid and r.impressions > 0 and public.seo_kw_match(r.query, k.phrase, k.match)
    group by k.id
  ),
  kpage as (
    select distinct on (k.id) k.id, r.page
    from kws k join qrows r on r.day >= d_from and public.seo_kw_match(r.query, k.phrase, k.match)
    group by k.id, r.page order by k.id, sum(r.impressions) desc
  ),
  -- Grupos: cada fila de consulta cuenta una sola vez aunque coincida con varias palabras del grupo.
  gstats as (
    select g.id,
      coalesce(sum(r.clicks) filter (where r.day >= d_from), 0) as c,
      coalesce(sum(r.impressions) filter (where r.day >= d_from), 0) as i,
      sum(r.position * r.impressions) filter (where r.day >= d_from) as pw,
      coalesce(sum(r.impressions) filter (where r.day <= p_to), 0) as pi
    from public.seo_keyword_groups g
    left join qrows r on exists (
      select 1 from public.seo_keywords k
      where k.group_id = g.id and k.active and public.seo_kw_match(r.query, k.phrase, k.match))
    where g.tenant_id = tid
    group by g.id
  ),
  brand as (
    select
      coalesce(sum(r.impressions) filter (where b), 0) as bi,
      coalesce(sum(r.clicks) filter (where b), 0) as bc,
      coalesce(sum(r.impressions) filter (where not b), 0) as gi,
      coalesce(sum(r.clicks) filter (where not b), 0) as gc
    from (
      select r.*, exists (
        select 1 from kws k where k.is_brand and k.active and public.seo_kw_match(r.query, k.phrase, k.match)) as b
      from qrows r where r.day >= d_from
    ) r
  ),
  pages as (
    select page,
      sum(clicks) filter (where day >= d_from) as c,
      sum(impressions) filter (where day >= d_from) as i,
      sum(position * impressions) filter (where day >= d_from) as pw,
      sum(impressions) filter (where day <= p_to) as pi
    from public.seo_page_daily where tenant_id = tid and day between p_from and d_to
    group by page
  )
  select jsonb_build_object(
    'from', d_from, 'to', d_to, 'prev_from', p_from, 'prev_to', p_to,
    'google', (select to_jsonb(s) - 'tenant_id' from public.seo_google s where s.tenant_id = tid),
    'history_from', (select min(day) from public.seo_daily where tenant_id = tid),
    'totals', (select jsonb_build_object(
        'clicks', c, 'impressions', i, 'position', case when i > 0 then round((pw / i)::numeric, 1) end, 'days', days,
        'prev_clicks', pc, 'prev_impressions', pi, 'prev_position', case when pi > 0 then round((ppw / pi)::numeric, 1) end, 'prev_days', pdays)
      from tot),
    'series', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'clicks', clicks, 'impressions', impressions, 'position', round(position::numeric, 1)) order by day)
      from public.seo_daily where tenant_id = tid and day between d_from and d_to), '[]'::jsonb),
    'query_count', (select count(*) from qagg where coalesce(i, 0) > 0),
    'queries', coalesce((select jsonb_agg(x order by (x->>'impressions')::int desc) from (
        select jsonb_build_object('query', q.query, 'clicks', coalesce(q.c, 0), 'impressions', coalesce(q.i, 0),
          'position', case when q.i > 0 then round((q.pw / q.i)::numeric, 1) end,
          'prev_impressions', coalesce(q.pi, 0), 'prev_position', case when q.pi > 0 then round((q.ppw / q.pi)::numeric, 1) end,
          'first_day', f.first_day,
          'targeted', exists (select 1 from kws k where k.active and public.seo_kw_match(q.query, k.phrase, k.match))) as x
        from qagg q left join qfirst f on f.query = q.query
        where coalesce(q.i, 0) > 0 order by q.i desc limit 200) t), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(jsonb_build_object('page', page, 'clicks', coalesce(c, 0), 'impressions', coalesce(i, 0),
          'position', case when i > 0 then round((pw / i)::numeric, 1) end, 'prev_impressions', coalesce(pi, 0)) order by i desc nulls last)
      from (select * from pages where coalesce(i, 0) > 0 order by i desc limit 50) p), '[]'::jsonb),
    'brand', (select jsonb_build_object('impressions', bi, 'clicks', bc, 'generic_impressions', gi, 'generic_clicks', gc,
        'has_brand_group', exists (select 1 from kws where is_brand and active)) from brand),
    'groups', coalesce((select jsonb_agg(jsonb_build_object('id', g.id, 'name', g.name, 'is_brand', g.is_brand, 'sort', g.sort,
          'clicks', s.c, 'impressions', s.i, 'position', case when s.i > 0 then round((s.pw / s.i)::numeric, 1) end,
          'prev_impressions', s.pi) order by g.sort, g.name)
      from public.seo_keyword_groups g join gstats s on s.id = g.id), '[]'::jsonb),
    'keywords', coalesce((select jsonb_agg(jsonb_build_object('id', k.id, 'phrase', k.phrase, 'match', k.match, 'priority', k.priority,
          'group_id', k.group_id, 'group', k.group_name, 'is_brand', k.is_brand, 'target_url', k.target_url, 'active', k.active,
          'source', k.source, 'created_at', k.created_at,
          'clicks', s.c, 'impressions', s.i, 'position', case when s.i > 0 then round((s.pw / s.i)::numeric, 1) end,
          'prev_impressions', s.pi, 'prev_position', case when s.pi > 0 then round((s.ppw / s.pi)::numeric, 1) end,
          'first_day', e.first_day, 'last_day', e.last_day, 'page', p.page) order by k.priority, s.i desc, k.phrase)
      from kws k join kstats s on s.id = k.id left join kseen e on e.id = k.id left join kpage p on p.id = k.id), '[]'::jsonb)
  ) into res;
  return res;
end;
$$;
revoke execute on function public.seo_report(text, integer) from public, anon;
grant execute on function public.seo_report(text, integer) to authenticated, service_role;
