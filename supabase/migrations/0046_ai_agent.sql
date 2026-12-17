-- 0046 · Asesor IA de SEO y GEO (servicio adicional recurrente, con Claude por API).
--
-- · platform_services.code: el servicio con code = 'ai_agent' es el Asesor IA. Queda APAGADO en el catálogo
--   general (la marca lo contrata desde Admin › SEO › Asesor IA, con packs). Sus pedidos son service_orders
--   normales: se cobran y renuevan con el cobro de servicios que ya existe (0043).
-- · ai_subscriptions: el pack de cada pedido (créditos al mes, modalidad, compromiso del anual, exceso).
-- · ai_usage: cada llamada a Claude con sus tokens reales, costo en US$ y créditos (billable = descuenta).
-- · ai_profiles: bienvenida de la marca (evaluación, preguntas, respuestas, perfil y plan de 30 días).
-- · ai_items: borradores del asesor (textos SEO de productos, informes) con estado nuevo / aplicado / descartado.
-- · platform_settings 'ai_agent': packs, precios, exceso, modelos por acción (lo edita Shopin › Asesor IA).
-- · La llave de Claude va en platform_secrets 'anthropic' = { apiKey } (solo service_role).
-- Todo se lee y escribe desde el servidor (service_role); la plataforma y el equipo de la marca pueden leer.
-- Se puede correr más de una vez. No redefine funciones existentes.

alter table public.platform_services add column if not exists code text;
create unique index if not exists platform_services_code on public.platform_services (code) where code is not null;

insert into public.platform_services (code, name, summary, details, billing, min_months, plans, delivery_label, active, sort)
select 'ai_agent', 'Asesor IA de SEO y GEO',
       'Un asesor con IA que llena e interpreta tu SEO para que Google y las IAs te encuentren.',
       E'Se contrata por packs de créditos desde Admin › SEO › Asesor IA.',
       'monthly', 0, '{free,pro,deluxe}', 'Informe', false, 5
where not exists (select 1 from public.platform_services where code = 'ai_agent');

create table if not exists public.ai_subscriptions (
  order_id bigint primary key references public.service_orders(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  pack text not null check (pack in ('s', 'm', 'l')),
  mode text not null check (mode in ('monthly', 'annual')),
  credits integer not null check (credits > 0),       -- créditos al mes (foto del pack al contratar o cambiar)
  period_start date not null,                         -- inicio del mes de créditos en curso
  commitment_end date,                                -- anual: fin del compromiso (se renueva solo por otro año)
  overage_mode text not null default 'pause' check (overage_mode in ('pause', 'continue')),
  overage_cap numeric(10,2) not null default 0,       -- tope de exceso al mes, con IGV
  overage_billed_for date,                            -- periodo cuyo exceso ya se cobró
  next_pack text check (next_pack in ('s', 'm', 'l')),-- mes a mes: bajar de pack al próximo cobro
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_subscriptions_tenant on public.ai_subscriptions (tenant_id);

create table if not exists public.ai_usage (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  action text not null,
  model text not null,
  input_tokens integer not null default 0,
  output_tokens integer not null default 0,
  cache_read_tokens integer not null default 0,
  cache_write_tokens integer not null default 0,
  web_searches integer not null default 0,
  cost_usd numeric(10,5) not null default 0,
  credits integer not null default 0,
  billable boolean not null default true,             -- false = bienvenida gratis (la paga Shopin)
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists ai_usage_tenant on public.ai_usage (tenant_id, created_at desc);

create table if not exists public.ai_profiles (
  tenant_id uuid primary key references public.tenants(id) on delete cascade,
  status text not null default 'none' check (status in ('none', 'questions', 'ready')),
  evaluation jsonb,
  answers jsonb not null default '{}'::jsonb,
  profile jsonb,
  plan jsonb not null default '[]'::jsonb,
  free_used boolean not null default false,           -- la bienvenida gratis se usa una sola vez por marca
  evaluated_at timestamptz,
  updated_at timestamptz not null default now()
);

create table if not exists public.ai_items (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  kind text not null check (kind in ('product', 'report')),
  target text,                                        -- producto (slug) o periodo del informe
  content jsonb not null,
  status text not null default 'new' check (status in ('new', 'applied', 'discarded')),
  credits integer not null default 0,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists ai_items_tenant on public.ai_items (tenant_id, created_at desc);

-- Cobros del asesor además del mes (diferencia al subir de pack, salida del anual): mismo pedido y mismo día de
-- inicio que un cobro mensual, pero otro fin. El índice de 0043 solo miraba el inicio: ahora mira inicio y fin.
drop index if exists public.billing_charges_service_once;
create unique index if not exists billing_charges_service_once on public.billing_charges (service_order_id, period_start, period_end) where status = 'paid' and kind = 'service';

do $$
declare t text;
begin
  foreach t in array array['ai_subscriptions', 'ai_usage', 'ai_profiles', 'ai_items'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "ia: plataforma ve" on public.%I', t);
    execute format('create policy "ia: plataforma ve" on public.%I for select using (public.is_platform_admin())', t);
    execute format('drop policy if exists "ia: equipo ve" on public.%I', t);
    execute format('create policy "ia: equipo ve" on public.%I for select using (public.is_member(tenant_id))', t);
    execute format('revoke insert, update, delete on public.%I from anon, authenticated', t);
  end loop;
end $$;

insert into public.platform_settings (key, value) values ('ai_agent', '{
  "enabled": false,
  "packs": [
    {"id": "s", "name": "Chico", "credits": 200, "monthly": 39.9, "annual": 32.9},
    {"id": "m", "name": "Mediano", "credits": 500, "monthly": 89.9, "annual": 74.9},
    {"id": "l", "name": "Grande", "credits": 1250, "monthly": 179.9, "annual": 149.9}
  ],
  "overageBlock": 50, "overagePrice": 14.9, "defaultOverageCap": 29.8,
  "exitMonths": 2, "commitmentMonths": 12, "freeOnboarding": true, "fx": 3.65
}'::jsonb)
on conflict (key) do nothing;
