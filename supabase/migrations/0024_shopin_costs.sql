-- Shopin: costos de la plataforma, para saber cuánto cuesta servir cada marca.
-- Los montos los carga el dueño de Shopin (nada viene inventado). Solo el servidor escribe (clave secreta).
--
-- reparto:
--   shared        = costo fijo del mes repartido entre las marcas que no están de baja (Vercel, Supabase, dominio…)
--   per_brand     = monto por cada marca al mes (p. ej. su dominio)
--   per_whatsapp  = por cada aviso de WhatsApp enviado
--   per_email     = por cada correo de aviso enviado

create table if not exists public.platform_costs (
  id bigint generated always as identity primary key,
  label text not null check (length(label) between 1 and 80),
  amount numeric(12,4) not null check (amount >= 0),
  currency text not null default 'PEN' check (currency in ('PEN', 'USD')),
  split text not null default 'shared' check (split in ('shared', 'per_brand', 'per_whatsapp', 'per_email')),
  created_at timestamptz not null default now()
);
alter table public.platform_costs enable row level security;
drop policy if exists "costos: plataforma ve" on public.platform_costs;
create policy "costos: plataforma ve" on public.platform_costs for select using (public.is_platform_admin());

-- Ajustes sueltos de Shopin (p. ej. tipo de cambio usd_pen).
create table if not exists public.platform_settings (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.platform_settings enable row level security;
drop policy if exists "ajustes: plataforma ve" on public.platform_settings;
create policy "ajustes: plataforma ve" on public.platform_settings for select using (public.is_platform_admin());
