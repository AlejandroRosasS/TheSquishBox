-- Inteligencia SEO · fase 2: inteligencia y venta.
-- · Qué ve cada plan en Inteligencia SEO (platform_settings 'seo_rules', editable en Shopin › Planes).
-- · Prueba de Pro de 14 días solo para Inteligencia SEO (tenant_accounts.seo_trial_until) y «Ver como Free» (seo_preview_free).
-- · seo_access(slug): plan efectivo de Inteligencia SEO y reglas, para el admin de la marca y Shopin.
-- · Tope de palabras clave activas por plan (trigger en seo_keywords; solo para usuarios del admin).
-- · seo_recos: estado de cada recomendación (Hecho / Descartar). Las recomendaciones se calculan; aquí solo vive el estado.
-- · seo_notices: informes y alertas ya enviados (para no repetirlos).
-- Se puede correr más de una vez.

alter table public.tenant_accounts add column if not exists seo_trial_until date;
alter table public.tenant_accounts add column if not exists seo_preview_free boolean not null default false;

insert into public.platform_settings (key, value) values ('seo_rules', '{
  "free":   {"periods": [28], "queries": 3, "pages": 3, "keywords": 3, "opportunities": 1, "checks": 3, "chart": false, "report": "monthly", "alerts": false},
  "pro":    {"periods": [7, 28, 90, 365], "queries": null, "pages": null, "keywords": 50, "opportunities": null, "checks": null, "chart": true, "report": "weekly", "alerts": true},
  "deluxe": {"periods": [7, 28, 90, 365], "queries": null, "pages": null, "keywords": null, "opportunities": null, "checks": null, "chart": true, "report": "weekly", "alerts": true},
  "minImpressions": 20,
  "page2From": 11,
  "page2To": 20,
  "lowCtrMaxPos": 5,
  "dropPct": 30,
  "dropMinImpressions": 100,
  "trialImpressions": 500,
  "trialDays": 14,
  "reportHour": 8
}'::jsonb) on conflict (key) do nothing;

-- Plan con el que se ve Inteligencia SEO: «Ver como Free» manda; la prueba abre Pro a una marca Free.
create or replace function public.seo_effective_plan(tid uuid)
returns text language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when ta.seo_preview_free then 'free'
      when coalesce(ta.plan, 'free') = 'free' and ta.seo_trial_until >= (now() at time zone 'America/Lima')::date then 'pro'
      else coalesce(ta.plan, 'free')
    end
    from public.tenant_accounts ta where ta.tenant_id = tid
  ), 'free');
$$;
revoke all on function public.seo_effective_plan(uuid) from public;
grant execute on function public.seo_effective_plan(uuid) to authenticated, service_role;

create or replace function public.seo_access(tenant_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tid uuid;
  a record;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;
  select plan, comped, seo_trial_until, seo_preview_free into a from public.tenant_accounts where tenant_id = tid;
  return jsonb_build_object(
    'plan', coalesce(a.plan, 'free'),
    'comped', coalesce(a.comped, false),
    'trial_until', a.seo_trial_until,
    'preview_free', coalesce(a.seo_preview_free, false),
    'effective', public.seo_effective_plan(tid),
    'rules', coalesce((select value from public.platform_settings where key = 'seo_rules'), '{}'::jsonb)
  );
end;
$$;
revoke all on function public.seo_access(text) from public;
grant execute on function public.seo_access(text) to authenticated, service_role;

-- Tope de palabras clave activas. Solo frena al admin de la marca (Shopin y los SQL de carga no tienen tope).
create or replace function public.seo_keywords_limit()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  eff text;
  r jsonb;
  lim numeric;
  n integer;
begin
  if not new.active then return new; end if;
  if tg_op = 'UPDATE' and old.active then return new; end if;
  if coalesce(auth.role(), '') not in ('authenticated', 'anon') then return new; end if;
  if public.is_platform_admin() then return new; end if;
  eff := public.seo_effective_plan(new.tenant_id);
  r := (select value from public.platform_settings where key = 'seo_rules') -> eff;
  if r is null or not (r ? 'keywords') then
    lim := case eff when 'free' then 3 when 'pro' then 50 else null end;
  elsif jsonb_typeof(r -> 'keywords') = 'number' then
    lim := (r ->> 'keywords')::numeric;
  else
    lim := null;
  end if;
  if lim is null then return new; end if;
  select count(*) into n from public.seo_keywords where tenant_id = new.tenant_id and active and id <> new.id;
  if n >= lim then
    raise exception 'Tu plan permite % palabras clave activas. Pausa otra o pasa a un plan mayor.', lim using errcode = 'P0001';
  end if;
  return new;
end;
$$;
drop trigger if exists seo_keywords_limit on public.seo_keywords;
create trigger seo_keywords_limit before insert or update of active on public.seo_keywords
  for each row execute function public.seo_keywords_limit();

-- Estado de las recomendaciones (sin fila = pendiente).
create table if not exists public.seo_recos (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  key text not null check (length(key) between 1 and 300),
  status text not null check (status in ('done', 'dismissed')),
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (tenant_id, key)
);
alter table public.seo_recos enable row level security;
drop policy if exists "seo_recos: equipo lee" on public.seo_recos;
drop policy if exists "seo_recos: gerencia escribe" on public.seo_recos;
create policy "seo_recos: equipo lee" on public.seo_recos for select using (public.is_member(tenant_id) or public.is_platform_admin());
create policy "seo_recos: gerencia escribe" on public.seo_recos for all using (public.is_manager(tenant_id)) with check (public.is_manager(tenant_id));

-- Informes y alertas enviados (clave única: correr dos veces no repite).
create table if not exists public.seo_notices (
  id bigserial primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null,        -- weekly | monthly | trial | first_seen | top10 | drop
  key text not null,         -- semana, mes o palabra
  sent integer not null default 0,
  detail text,
  created_at timestamptz not null default now(),
  unique (tenant_id, kind, key)
);
alter table public.seo_notices enable row level security;
drop policy if exists "seo_notices: plataforma ve" on public.seo_notices;
create policy "seo_notices: plataforma ve" on public.seo_notices for select using (public.is_platform_admin());
