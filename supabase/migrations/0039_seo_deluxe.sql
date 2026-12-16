-- Inteligencia SEO · fases 3 y 4 (Deluxe): trazabilidad y ventas desde Google.
-- · seo_changes: historial automático de cambios que tocan SEO (productos, líneas, textos SEO, direcciones),
--   más notas a mano del equipo. Se guarda en todos los planes; verlo es de Deluxe (reglas en Shopin › Planes).
-- · seo_url_checks: lo que Google dice de cada página cambiada (URL Inspection, cron de Shopin).
-- · seo_changes_report(slug): cambios con «antes y después» en Search Console y si Google ya los vio.
-- · seo_ga_daily + seo_sales(slug, días): visitas desde Google, carritos, pedidos y soles por página de entrada (GA4).
-- · «Ver como» en Shopin › Ficha: Free, Pro o Deluxe (tenant_accounts.seo_preview).
-- Se puede correr más de una vez.

-- ── «Ver como» ──
alter table public.tenant_accounts add column if not exists seo_preview text;
alter table public.tenant_accounts drop constraint if exists tenant_accounts_seo_preview_check;
alter table public.tenant_accounts add constraint tenant_accounts_seo_preview_check check (seo_preview is null or seo_preview in ('free', 'pro', 'deluxe'));
update public.tenant_accounts set seo_preview = 'free', seo_preview_free = false where seo_preview_free and seo_preview is null;

create or replace function public.seo_effective_plan(tid uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when ta.seo_preview is not null then ta.seo_preview
      when ta.seo_preview_free then 'free'
      when coalesce(ta.plan, 'free') = 'free' and ta.seo_trial_until >= (now() at time zone 'America/Lima')::date then 'pro'
      else coalesce(ta.plan, 'free')
    end
    from public.tenant_accounts ta where ta.tenant_id = tid
  ), 'free');
$$;

create or replace function public.seo_access(tenant_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tid uuid;
  a record;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;
  select plan, comped, seo_trial_until, seo_preview_free, seo_preview, ga_property_id into a from public.tenant_accounts where tenant_id = tid;
  return jsonb_build_object(
    'plan', coalesce(a.plan, 'free'),
    'comped', coalesce(a.comped, false),
    'trial_until', a.seo_trial_until,
    'preview', coalesce(a.seo_preview, case when a.seo_preview_free then 'free' end),
    'preview_free', coalesce(a.seo_preview = 'free' or a.seo_preview_free, false),
    'effective', public.seo_effective_plan(tid),
    'ga', a.ga_property_id is not null,
    'rules', coalesce((select value from public.platform_settings where key = 'seo_rules'), '{}'::jsonb)
  );
end;
$$;

-- Reglas nuevas por plan: historial de cambios y ventas desde Google (solo Deluxe por defecto). No pisa lo ya editado.
update public.platform_settings s set value = (
  select jsonb_object_agg(k, case
    when k in ('free', 'pro') and jsonb_typeof(v) = 'object' then jsonb_build_object('history', false, 'sales', false) || v
    when k = 'deluxe' and jsonb_typeof(v) = 'object' then jsonb_build_object('history', true, 'sales', true) || v
    else v end)
  from jsonb_each(s.value) e(k, v)
) where key = 'seo_rules';

-- ── Historial de cambios ──
create table if not exists public.seo_changes (
  id bigserial primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  at timestamptz not null default now(),
  kind text not null check (kind in ('product', 'line', 'seo', 'note')),
  path text,                 -- página afectada (/p/<slug>, /tienda/<línea>, /, …); null = nota general
  field text not null,       -- qué cambió (nombre, descripcion, titulo_seo, direccion, …)
  label text not null check (length(label) between 1 and 300),
  before text,
  after text,
  by uuid default auth.uid()
);
create index if not exists seo_changes_tenant_at on public.seo_changes (tenant_id, at desc);
alter table public.seo_changes enable row level security;
drop policy if exists "seo_changes: equipo lee" on public.seo_changes;
drop policy if exists "seo_changes: gerencia anota" on public.seo_changes;
drop policy if exists "seo_changes: gerencia borra notas" on public.seo_changes;
create policy "seo_changes: equipo lee" on public.seo_changes for select using (public.is_member(tenant_id) or public.is_platform_admin());
create policy "seo_changes: gerencia anota" on public.seo_changes for insert with check (public.is_manager(tenant_id) and kind = 'note');
create policy "seo_changes: gerencia borra notas" on public.seo_changes for delete using (public.is_manager(tenant_id) and kind = 'note');

-- Registra un cambio. Si la misma persona vuelve a tocar el mismo campo en 30 minutos, se junta en una sola fila;
-- si lo deja como estaba, la fila desaparece.
create or replace function public.seo_log(tid uuid, k text, p text, f text, l text, b text, a text)
returns void language plpgsql security definer set search_path = public as $$
declare
  prev record;
begin
  b := nullif(left(coalesce(b, ''), 600), '');
  a := nullif(left(coalesce(a, ''), 600), '');
  if b is not distinct from a then return; end if;
  select id, before into prev from public.seo_changes
    where tenant_id = tid and kind = k and path is not distinct from p and field = f
      and by is not distinct from auth.uid() and at > now() - interval '30 minutes'
    order by at desc limit 1;
  if prev.id is not null then
    if prev.before is not distinct from a then
      delete from public.seo_changes where id = prev.id;
    else
      update public.seo_changes set after = a, at = now(), label = left(l, 300) where id = prev.id;
    end if;
    return;
  end if;
  insert into public.seo_changes (tenant_id, kind, path, field, label, before, after) values (tid, k, p, f, left(l, 300), b, a);
end;
$$;
revoke all on function public.seo_log(uuid, text, text, text, text, text, text) from public;

create or replace function public.seo_track_product()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  p text := '/p/' || new.slug;
  nm text := coalesce(new.name, new.slug);
begin
  if tg_op = 'INSERT' then
    if new.status = 'published' then perform public.seo_log(new.tenant_id, 'product', p, 'publicado', format('Producto nuevo «%s»', nm), null, 'publicado'); end if;
    return new;
  end if;
  if old.status is distinct from new.status and 'published' in (old.status, new.status) then
    perform public.seo_log(new.tenant_id, 'product', p, 'publicado', format(case when new.status = 'published' then 'Producto publicado «%s»' else 'Producto ocultado «%s»' end, nm),
      case when old.status = 'published' then 'publicado' else 'oculto' end, case when new.status = 'published' then 'publicado' else 'oculto' end);
  end if;
  if new.status <> 'published' and old.status <> 'published' then return new; end if;
  if old.slug is distinct from new.slug then
    -- La historia del producto sigue a su dirección nueva.
    update public.seo_changes set path = p where tenant_id = new.tenant_id and path = '/p/' || old.slug;
    perform public.seo_log(new.tenant_id, 'product', p, 'direccion', format('Dirección de «%s»', nm), '/p/' || old.slug, p);
  end if;
  if old.name is distinct from new.name then
    perform public.seo_log(new.tenant_id, 'product', p, 'nombre', format('Nombre del producto «%s»', nm), old.name, new.name);
  end if;
  if old.description is distinct from new.description then
    perform public.seo_log(new.tenant_id, 'product', p, 'descripcion', format('Descripción de «%s»', nm), old.description, new.description);
  end if;
  return new;
end;
$$;
drop trigger if exists seo_track_product on public.products;
create trigger seo_track_product after insert or update of name, description, slug, status on public.products
  for each row execute function public.seo_track_product();

create or replace function public.seo_track_line()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    perform public.seo_log(new.tenant_id, 'line', '/tienda/' || new.id, 'nueva', format('Línea nueva «%s»', new.name), null, new.name);
  elsif old.name is distinct from new.name then
    perform public.seo_log(new.tenant_id, 'line', '/tienda/' || new.id, 'nombre', format('Nombre de la línea «%s»', new.name), old.name, new.name);
  end if;
  return new;
end;
$$;
drop trigger if exists seo_track_line on public.product_lines;
create trigger seo_track_line after insert or update of name on public.product_lines
  for each row execute function public.seo_track_line();

-- Textos SEO publicados (Admin › SEO): títulos y descripciones generales, por página, por línea y por producto.
create or replace function public.seo_track_doc()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  o jsonb := coalesce(old.body, '{}'::jsonb);
  n jsonb := coalesce(new.body, '{}'::jsonb);
  k text;
  f text;
  p text;
  what text;
  nm text;
begin
  if new.kind <> 'seo' or new.stage <> 'published' then return new; end if;
  perform public.seo_log(new.tenant_id, 'seo', '/', 'siteTitle', 'Título general de la tienda en Google', o ->> 'siteTitle', n ->> 'siteTitle');
  perform public.seo_log(new.tenant_id, 'seo', '/', 'description', 'Descripción general de la tienda en Google', o ->> 'description', n ->> 'description');
  perform public.seo_log(new.tenant_id, 'seo', '/', 'titleTemplate', 'Plantilla de títulos', o ->> 'titleTemplate', n ->> 'titleTemplate');
  perform public.seo_log(new.tenant_id, 'seo', '/', 'shareImage', 'Imagen al compartir', o ->> 'shareImage', n ->> 'shareImage');
  if (o ->> 'indexing') is distinct from (n ->> 'indexing') then
    perform public.seo_log(new.tenant_id, 'seo', '/', 'indexing', 'Aparecer en Google (indexación)',
      case when o ? 'indexing' then case when (o ->> 'indexing')::boolean then 'sí' else 'no' end end,
      case when (n ->> 'indexing')::boolean then 'sí' else 'no' end);
  end if;
  for k in select jsonb_object_keys(coalesce(o -> 'pages', '{}'::jsonb)) union select jsonb_object_keys(coalesce(n -> 'pages', '{}'::jsonb)) loop
    if k like 'linea:%' then
      p := '/tienda/' || substr(k, 7);
      what := format('la línea «%s»', coalesce((select name from public.product_lines where tenant_id = new.tenant_id and id = substr(k, 7)), substr(k, 7)));
    else
      p := '/' || k;
      what := format('la página %s', p);
    end if;
    foreach f in array array['title', 'description'] loop
      perform public.seo_log(new.tenant_id, 'seo', p, 'seo_' || f, format(case f when 'title' then 'Título SEO de %s' else 'Descripción SEO de %s' end, what),
        o -> 'pages' -> k ->> f, n -> 'pages' -> k ->> f);
    end loop;
  end loop;
  for k in select jsonb_object_keys(coalesce(o -> 'products', '{}'::jsonb)) union select jsonb_object_keys(coalesce(n -> 'products', '{}'::jsonb)) loop
    p := '/p/' || k;
    nm := coalesce((select name from public.products where tenant_id = new.tenant_id and slug = k), k);
    foreach f in array array['title', 'description'] loop
      perform public.seo_log(new.tenant_id, 'seo', p, 'seo_' || f, format(case f when 'title' then 'Título SEO de «%s»' else 'Descripción SEO de «%s»' end, nm),
        o -> 'products' -> k ->> f, n -> 'products' -> k ->> f);
    end loop;
  end loop;
  return new;
end;
$$;
drop trigger if exists seo_track_doc on public.site_docs;
create trigger seo_track_doc after update of body on public.site_docs
  for each row execute function public.seo_track_doc();

-- ── ¿Google ya vio el cambio? (URL Inspection, lo llena el cron de Shopin) ──
create table if not exists public.seo_url_checks (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  path text not null,
  url text not null,
  checked_at timestamptz not null default now(),
  last_crawl timestamptz,
  verdict text,              -- PASS | NEUTRAL | FAIL | …
  coverage text,             -- texto de Google («Enviada e indexada», …)
  indexing text,
  fetch_state text,
  google_canonical text,
  error text,
  primary key (tenant_id, path)
);
alter table public.seo_url_checks enable row level security;
drop policy if exists "seo_url_checks: equipo lee" on public.seo_url_checks;
create policy "seo_url_checks: equipo lee" on public.seo_url_checks for select using (public.is_member(tenant_id) or public.is_platform_admin());

-- Ruta de una URL de Search Console (sin dominio, sin ? ni #, sin / final salvo la portada).
create or replace function public.seo_url_path(u text)
returns text language sql immutable as $$
  select coalesce(nullif(regexp_replace(regexp_replace(regexp_replace(u, '^https?://[^/]+', ''), '[?#].*$', ''), '/+$', ''), ''), '/');
$$;

create or replace function public.seo_changes_report(tenant_slug text, n_days integer default 486)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tid uuid;
  until date;
  res jsonb;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;
  n_days := greatest(1, least(coalesce(n_days, 486), 730));
  select data_until into until from public.seo_google where tenant_id = tid;

  with ch as (
    select c.*, (c.at at time zone 'America/Lima')::date as day
    from public.seo_changes c
    where c.tenant_id = tid and c.at >= now() - make_interval(days => n_days)
    order by c.at desc limit 400
  ),
  win as (
    select ch.*, case when until is null then 0 else greatest(0, least(28, until - ch.day)) end as n from ch
  ),
  imp as (
    select w.id,
      case when w.n < 1 or w.path is null then null
      when w.path = '/' and w.kind = 'seo' then (
        select jsonb_build_object('scope', 'site', 'days', w.n,
          'before', jsonb_build_object('clicks', coalesce(sum(clicks) filter (where day < w.day), 0), 'impressions', coalesce(sum(impressions) filter (where day < w.day), 0),
            'position', round((sum(position * impressions) filter (where day < w.day) / nullif(sum(impressions) filter (where day < w.day), 0))::numeric, 1)),
          'after', jsonb_build_object('clicks', coalesce(sum(clicks) filter (where day > w.day), 0), 'impressions', coalesce(sum(impressions) filter (where day > w.day), 0),
            'position', round((sum(position * impressions) filter (where day > w.day) / nullif(sum(impressions) filter (where day > w.day), 0))::numeric, 1)))
        from public.seo_daily where tenant_id = tid and day between w.day - w.n and w.day + w.n)
      else (
        select jsonb_build_object('scope', 'page', 'days', w.n,
          'before', jsonb_build_object('clicks', coalesce(sum(clicks) filter (where day < w.day), 0), 'impressions', coalesce(sum(impressions) filter (where day < w.day), 0),
            'position', round((sum(position * impressions) filter (where day < w.day) / nullif(sum(impressions) filter (where day < w.day), 0))::numeric, 1)),
          'after', jsonb_build_object('clicks', coalesce(sum(clicks) filter (where day > w.day), 0), 'impressions', coalesce(sum(impressions) filter (where day > w.day), 0),
            'position', round((sum(position * impressions) filter (where day > w.day) / nullif(sum(impressions) filter (where day > w.day), 0))::numeric, 1)))
        from public.seo_page_daily where tenant_id = tid and day between w.day - w.n and w.day + w.n and public.seo_url_path(page) = w.path)
      end as impact
    from win w
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', w.id, 'at', w.at, 'day', w.day, 'kind', w.kind, 'path', w.path, 'field', w.field, 'label', w.label,
    'before', w.before, 'after', w.after, 'by_me', w.by = auth.uid(),
    'impact', i.impact,
    'check', case when u.path is null then null else jsonb_build_object('checked_at', u.checked_at, 'last_crawl', u.last_crawl, 'verdict', u.verdict,
      'coverage', u.coverage, 'url', u.url, 'error', u.error, 'seen', u.last_crawl is not null and u.last_crawl >= w.at) end
  ) order by w.at desc), '[]'::jsonb)
  into res
  from win w join imp i on i.id = w.id
  left join public.seo_url_checks u on u.tenant_id = tid and u.path = w.path;

  return jsonb_build_object('until', until, 'site_url', (select site_url from public.seo_google where tenant_id = tid), 'changes', res);
end;
$$;
revoke all on function public.seo_changes_report(text, integer) from public;
grant execute on function public.seo_changes_report(text, integer) to authenticated, service_role;

-- ── Ventas desde Google (GA4, lo llena el cron de Shopin) ──
alter table public.seo_google add column if not exists ga_status text;
alter table public.seo_google add column if not exists ga_error text;
alter table public.seo_google add column if not exists ga_from date;
alter table public.seo_google add column if not exists ga_until date;
alter table public.seo_google add column if not exists ga_synced_at timestamptz;

create table if not exists public.seo_ga_daily (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  day date not null,
  landing text not null,     -- página de entrada (ruta)
  channel text not null,     -- Organic Search | Organic Shopping
  sessions integer not null default 0,
  carts integer not null default 0,
  checkouts integer not null default 0,
  orders integer not null default 0,     -- pedidos hechos (add_payment_info)
  whatsapp integer not null default 0,   -- clics a WhatsApp
  purchases integer not null default 0,  -- pagos confirmados (purchase)
  revenue numeric(12, 2) not null default 0,
  primary key (tenant_id, day, landing, channel)
);
alter table public.seo_ga_daily enable row level security;
drop policy if exists "seo_ga_daily: equipo lee" on public.seo_ga_daily;
create policy "seo_ga_daily: equipo lee" on public.seo_ga_daily for select using (public.is_member(tenant_id) or public.is_platform_admin());

create or replace function public.seo_sales(tenant_slug text, n_days integer)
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
  select coalesce(g.ga_until, ((now() at time zone 'America/Lima')::date - 1)) into d_to
    from (select 1) x left join public.seo_google g on g.tenant_id = tid;
  d_from := d_to - (n_days - 1);
  p_to := d_from - 1;
  p_from := p_to - (n_days - 1);

  with rows as (select * from public.seo_ga_daily where tenant_id = tid and day between p_from and d_to),
  cur as (select * from rows where day >= d_from),
  prev as (select * from rows where day <= p_to),
  sc as (
    select public.seo_url_path(page) as path, sum(clicks) as clicks, sum(impressions) as impressions
    from public.seo_page_daily where tenant_id = tid and day between d_from and d_to group by 1
  )
  select jsonb_build_object(
    'from', d_from, 'to', d_to, 'prev_from', p_from, 'prev_to', p_to,
    'ga', (select jsonb_build_object('status', ga_status, 'error', ga_error, 'from', ga_from, 'until', ga_until, 'synced_at', ga_synced_at) from public.seo_google where tenant_id = tid),
    'connected', (select ga_property_id is not null from public.tenant_accounts where tenant_id = tid),
    'totals', (select jsonb_build_object(
      'sessions', coalesce(sum(sessions), 0), 'carts', coalesce(sum(carts), 0), 'checkouts', coalesce(sum(checkouts), 0), 'orders', coalesce(sum(orders), 0),
      'whatsapp', coalesce(sum(whatsapp), 0), 'purchases', coalesce(sum(purchases), 0), 'revenue', coalesce(sum(revenue), 0)) from cur),
    'prev', (select jsonb_build_object(
      'sessions', coalesce(sum(sessions), 0), 'orders', coalesce(sum(orders), 0), 'whatsapp', coalesce(sum(whatsapp), 0),
      'purchases', coalesce(sum(purchases), 0), 'revenue', coalesce(sum(revenue), 0)) from prev),
    'channels', coalesce((select jsonb_agg(jsonb_build_object('channel', channel, 'sessions', s, 'orders', o, 'purchases', pu, 'revenue', rv) order by s desc)
      from (select channel, sum(sessions) s, sum(orders) o, sum(purchases) pu, sum(revenue) rv from cur group by channel) c), '[]'::jsonb),
    'series', coalesce((select jsonb_agg(jsonb_build_object('day', day, 'sessions', s, 'orders', o, 'revenue', rv) order by day)
      from (select day, sum(sessions) s, sum(orders) + sum(whatsapp) o, sum(revenue) rv from cur group by day) d), '[]'::jsonb),
    'pages', coalesce((select jsonb_agg(x order by (x ->> 'revenue')::numeric desc, (x ->> 'sessions')::int desc) from (
      select jsonb_build_object('path', a.landing, 'sessions', a.s, 'carts', a.ca, 'orders', a.o, 'whatsapp', a.w, 'purchases', a.pu, 'revenue', a.rv,
        'clicks', coalesce(sc.clicks, 0), 'impressions', coalesce(sc.impressions, 0)) as x
      from (select landing, sum(sessions) s, sum(carts) ca, sum(orders) o, sum(whatsapp) w, sum(purchases) pu, sum(revenue) rv from cur group by landing) a
      left join sc on sc.path = public.seo_url_path(a.landing)
      order by a.rv desc, a.s desc limit 40) t), '[]'::jsonb)
  ) into res;
  return res;
end;
$$;
revoke all on function public.seo_sales(text, integer) from public;
grant execute on function public.seo_sales(text, integer) to authenticated, service_role;
