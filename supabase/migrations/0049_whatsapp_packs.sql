-- 0049 · Paquetes de avisos por WhatsApp (servicio adicional recurrente, mismo modelo que el Asesor IA de 0046).
--
-- · WhatsApp nunca viene incluido en un plan: cualquier marca (Free incluido) compra un paquete aparte.
-- · platform_services: el servicio con code = 'wa_alerts' es «Avisos por WhatsApp». Queda APAGADO en el catálogo
--   general (la marca lo contrata desde Admin › Notificaciones › WhatsApp). Sus pedidos son service_orders
--   normales: se cobran y renuevan con el cobro de servicios que ya existe (0043).
-- · wa_subscriptions: el paquete de cada pedido (avisos al mes, modalidad, compromiso del anual, exceso).
--   El consumo se cuenta en alert_outbox (channel = 'whatsapp', status = 'sent') desde period_start.
-- · platform_settings 'wa_packs': paquetes, precios, exceso, costo de Meta (lo edita Shopin › WhatsApp).
-- Todo se escribe desde el servidor (service_role); la plataforma y el equipo de la marca pueden leer.
-- Se puede correr más de una vez. No redefine funciones existentes. Requiere 0043 y 0046.

insert into public.platform_services (code, name, summary, details, billing, min_months, plans, delivery_label, active, sort)
select 'wa_alerts', 'Avisos por WhatsApp',
       'Avisos de pedidos por WhatsApp al celular de tu equipo.',
       E'Se contrata por paquetes de avisos desde Admin › Notificaciones › WhatsApp.',
       'monthly', 0, '{free,pro,deluxe}', 'Avisos', false, 6
where not exists (select 1 from public.platform_services where code = 'wa_alerts');

create table if not exists public.wa_subscriptions (
  order_id bigint primary key references public.service_orders(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  pack text not null check (pack in ('s', 'm', 'l')),
  mode text not null check (mode in ('monthly', 'annual')),
  messages integer not null check (messages > 0),     -- avisos al mes (foto del paquete al contratar o cambiar)
  period_start date not null,                         -- inicio del mes de avisos en curso
  commitment_end date,                                -- anual: fin del compromiso (se renueva solo por otro año)
  overage_mode text not null default 'pause' check (overage_mode in ('pause', 'continue')),
  overage_cap numeric(10,2) not null default 0,       -- tope de exceso al mes, con IGV
  overage_billed_for date,                            -- periodo cuyo exceso ya se cobró
  next_pack text check (next_pack in ('s', 'm', 'l')),-- bajar de paquete al próximo cobro
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists wa_subscriptions_tenant on public.wa_subscriptions (tenant_id);

-- Conteo rápido de avisos de WhatsApp entregados por marca.
create index if not exists alert_outbox_wa_sent on public.alert_outbox (tenant_id, sent_at) where channel = 'whatsapp' and status = 'sent';

alter table public.wa_subscriptions enable row level security;
drop policy if exists "wa: plataforma ve" on public.wa_subscriptions;
create policy "wa: plataforma ve" on public.wa_subscriptions for select using (public.is_platform_admin());
drop policy if exists "wa: equipo ve" on public.wa_subscriptions;
create policy "wa: equipo ve" on public.wa_subscriptions for select using (public.is_member(tenant_id));
revoke insert, update, delete on public.wa_subscriptions from anon, authenticated;

insert into public.platform_settings (key, value) values ('wa_packs', '{
  "enabled": false,
  "packs": [
    {"id": "s", "name": "Chico", "messages": 50, "monthly": 39.9, "annual": 32.9},
    {"id": "m", "name": "Mediano", "messages": 150, "monthly": 109.9, "annual": 89.9},
    {"id": "l", "name": "Grande", "messages": 400, "monthly": 279.9, "annual": 229.9}
  ],
  "overageBlock": 25, "overagePrice": 24.9, "defaultOverageCap": 49.8,
  "exitMonths": 2, "commitmentMonths": 12,
  "metaPrice": 0.0998, "metaIgvIsCost": true, "minMargin": 0.7
}'::jsonb)
on conflict (key) do nothing;
