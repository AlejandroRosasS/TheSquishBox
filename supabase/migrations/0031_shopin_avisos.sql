-- 0031 · Avisos de Shopin: un bot de Telegram (y correo opcional) que avisa a cada usuario de Shopin
-- lo que necesita atención en la plataforma. Cada usuario elige qué recibe y dónde.
--
-- · platform_alert_prefs: preferencias de cada usuario de Shopin (canales, destinatarios y tipos de aviso).
-- · platform_tg_codes: códigos para vincular un chat o grupo de Telegram a un usuario (/start <código>).
-- · platform_alert_state: cada situación detectada (tienda caída, reclamo vencido, marca nueva...), abierta
--   o cerrada. Sirve para avisar una sola vez y volver a avisar cuando se arregla.
-- · platform_alert_sends: registro de cada aviso enviado (o que falló), para la pantalla Shopin › Avisos.
-- Solo el servidor (clave secreta) escribe. Se puede correr más de una vez.

create table if not exists public.platform_alert_prefs (
  user_id uuid primary key references auth.users(id) on delete cascade,
  body jsonb not null default '{}',
  updated_at timestamptz not null default now()
);
alter table public.platform_alert_prefs enable row level security;
drop policy if exists "avisos shopin: cada uno ve lo suyo" on public.platform_alert_prefs;
create policy "avisos shopin: cada uno ve lo suyo" on public.platform_alert_prefs for select using (user_id = auth.uid() and public.is_platform_admin());

create table if not exists public.platform_tg_codes (
  code text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  linked_label text,
  created_at timestamptz not null default now()
);
alter table public.platform_tg_codes enable row level security;

create table if not exists public.platform_alert_state (
  key text primary key,                  -- p. ej. down:<tenant_id>, complaint:<id>, brand_new:<tenant_id>
  kind text not null,                    -- tipo de aviso (ver src/lib/shopin/avisos/config.ts)
  tenant_id uuid references public.tenants(id) on delete cascade,
  open boolean not null default true,
  strikes integer not null default 1,    -- revisiones seguidas en que se vio (la tienda caída avisa a la 2.ª)
  title text not null default '',
  detail jsonb not null default '{}',
  notified_at timestamptz,               -- cuándo se avisó que empezó (null = todavía no)
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists platform_alert_state_open on public.platform_alert_state (open, kind);
alter table public.platform_alert_state enable row level security;
drop policy if exists "estado avisos: plataforma ve" on public.platform_alert_state;
create policy "estado avisos: plataforma ve" on public.platform_alert_state for select using (public.is_platform_admin());

create table if not exists public.platform_alert_sends (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete cascade,
  kind text not null,
  channel text not null check (channel in ('telegram', 'email')),
  recipient text not null,
  title text not null,
  ok boolean not null,
  error text,
  created_at timestamptz not null default now()
);
create index if not exists platform_alert_sends_user on public.platform_alert_sends (user_id, created_at desc);
alter table public.platform_alert_sends enable row level security;
drop policy if exists "envios avisos: cada uno ve lo suyo" on public.platform_alert_sends;
create policy "envios avisos: cada uno ve lo suyo" on public.platform_alert_sends for select using (user_id = auth.uid() and public.is_platform_admin());
