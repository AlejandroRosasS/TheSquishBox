-- Videos en la galería de productos: MÓDULO PAGADO que se activa por marca desde Shopin.
--
-- · tenant_accounts.video_enabled / video_quota_mb: solo la plataforma lo cambia (la marca no puede
--   activarse sola: tenant_accounts no es editable por el equipo de la marca).
-- · Los videos viven en el bucket "media": <slug>/video/<uuid>.mp4 (subidos) y <slug>/ig/<id>.mp4 (reels).
--   Lo usado se mide sumando el tamaño de los .mp4 de la carpeta de la marca.
-- · ig_posts.videos: los videos que se copiaron de cada post [{id, src, poster}].
-- · video_usage: reproducciones por día y bytes servidos (estimado: tamaño del video × reproducciones),
--   para que Shopin vea cuánto cuesta servir los videos de cada marca y lo cobre.
-- · Política de storage: sin el módulo, o con el cupo lleno, el equipo no puede subir .mp4.

alter table public.tenant_accounts
  add column if not exists video_enabled boolean not null default false,
  add column if not exists video_quota_mb integer not null default 500 check (video_quota_mb between 0 and 100000);

alter table public.ig_posts
  add column if not exists videos jsonb not null default '[]';

-- Megas de video que ocupa una marca.
create or replace function public.video_used_mb(tenant_slug text)
returns numeric language sql stable security definer set search_path = public, storage as $$
  select coalesce(round(sum((o.metadata->>'size')::bigint) / 1048576.0, 1), 0)
    from storage.objects o
   where o.bucket_id = 'media' and o.name like tenant_slug || '/%' and o.name ~* '\.mp4$';
$$;
revoke execute on function public.video_used_mb(text) from public, anon, authenticated;
grant execute on function public.video_used_mb(text) to service_role;

-- Lo que la tienda y el admin necesitan saber (público: no expone montos ni datos de cobro).
create or replace function public.video_plan(tenant_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'enabled', coalesce(a.video_enabled, false),
    'quota_mb', coalesce(a.video_quota_mb, 0),
    'used_mb', public.video_used_mb(tenant_slug)
  )
  from public.tenants t left join public.tenant_accounts a on a.tenant_id = t.id
  where t.slug = tenant_slug;
$$;
grant execute on function public.video_plan(text) to anon, authenticated, service_role;

-- El equipo solo sube .mp4 si la marca tiene el módulo y le queda cupo.
create or replace function public.video_upload_ok(tenant_slug text)
returns boolean language sql stable security definer set search_path = public as $$
  select coalesce(a.video_enabled, false) and public.video_used_mb(tenant_slug) < coalesce(a.video_quota_mb, 0)
  from public.tenants t left join public.tenant_accounts a on a.tenant_id = t.id
  where t.slug = tenant_slug;
$$;
grant execute on function public.video_upload_ok(text) to authenticated;

drop policy if exists "media: videos solo con el módulo" on storage.objects;
create policy "media: videos solo con el módulo" on storage.objects as restrictive for insert to authenticated
  with check (bucket_id <> 'media' or name !~* '\.mp4$' or coalesce(public.video_upload_ok((storage.foldername(name))[1]), false));

-- Reproducciones (para cobrar y ver costos). Solo la plataforma las ve.
create table if not exists public.video_usage (
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  day date not null,
  plays integer not null default 0,
  bytes bigint not null default 0,
  primary key (tenant_id, day)
);
alter table public.video_usage enable row level security;
drop policy if exists "videos: plataforma ve" on public.video_usage;
create policy "videos: plataforma ve" on public.video_usage for select using (public.is_platform_admin());

-- La tienda avisa cada vez que alguien da play. Solo cuenta videos que existen en la carpeta de la marca.
create or replace function public.video_play(tenant_slug text, video_path text)
returns void language plpgsql security definer set search_path = public, storage as $$
declare
  tid uuid;
  sz bigint;
begin
  if video_path is null or video_path not like tenant_slug || '/%' or video_path !~* '\.mp4$' then return; end if;
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return; end if;
  select (o.metadata->>'size')::bigint into sz from storage.objects o where o.bucket_id = 'media' and o.name = video_path;
  if sz is null then return; end if;
  insert into public.video_usage as u (tenant_id, day, plays, bytes)
    values (tid, (now() at time zone 'America/Lima')::date, 1, sz)
    on conflict (tenant_id, day) do update set plays = u.plays + 1, bytes = u.bytes + excluded.bytes;
end;
$$;
grant execute on function public.video_play(text, text) to anon, authenticated;

-- Costos de Shopin: nuevo reparto «por GB de video servido».
alter table public.platform_costs drop constraint if exists platform_costs_split_check;
alter table public.platform_costs add constraint platform_costs_split_check
  check (split in ('shared', 'per_brand', 'per_whatsapp', 'per_email', 'per_video_gb'));
