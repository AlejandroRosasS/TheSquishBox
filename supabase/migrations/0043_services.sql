-- 0043 · Servicios adicionales de Shopin (Google anual, diseño, fotos, Plan de autoridad…).
--
-- · platform_services: catálogo que configura Shopin › Servicios (nombre, descripción, precio con IGV o «desde»,
--   cobro único / mensual / anual, mínimo de meses, en qué planes se ve y en cuáles viene incluido,
--   qué oportunidades lo sugieren y cómo se llaman sus entregas, p. ej. «Mención»).
-- · service_orders: cada servicio que pide una marca. Guarda una FOTO del nombre, precio y cobro al pedirlo.
--   Estados: requested → active (en curso) → done (entregado, solo cobro único) | paused | cancelled | rejected.
-- · service_deliveries: lo entregado (menciones, fotos, piezas…), con link y fecha. La marca lo ve en su admin.
-- · billing_charges: kind 'service' (plan vacío) + service_order_id. El comprobante sale por la misma cola.
-- · tenant_services(slug): lo que ve la marca en Ajustes › Suscripción (catálogo de su plan + sus servicios).
-- Se puede correr más de una vez. OJO: redefine billing_charge_paid() y tenant_billing() (versión de 0035 +
-- servicios). Si después se corre otra migración que las redefine (p. ej. 0037 del hub de cobros), hay que
-- juntar ambas versiones.

-- ─── Catálogo ───
create table if not exists public.platform_services (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  summary text not null default '',             -- una línea, la que lee la marca en la tarjeta
  details text not null default '',             -- qué incluye y qué no (texto largo, párrafos con saltos de línea)
  price numeric(10,2),                          -- con IGV; null = sin precio (no se puede activar)
  price_from boolean not null default false,    -- «desde»: el precio final se confirma al aceptar
  billing text not null default 'once' check (billing in ('once', 'monthly', 'yearly')),
  min_months integer not null default 0 check (min_months between 0 and 36),
  plans text[] not null default '{free,pro,deluxe}',     -- planes que lo ven
  included_in text[] not null default '{}',              -- planes que lo tienen sin costo
  opportunities text[] not null default '{}',            -- reglas de Shopin › Oportunidades que lo sugieren
  delivery_label text not null default 'Entrega',        -- cómo se llama cada entrega (p. ej. «Mención»)
  monthly_target integer check (monthly_target is null or monthly_target between 1 and 1000),  -- entregas por mes prometidas
  active boolean not null default false,
  sort integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null,
  constraint platform_services_active_price check (not active or price is not null)
);
alter table public.platform_services enable row level security;
drop policy if exists "servicios: plataforma ve" on public.platform_services;
create policy "servicios: plataforma ve" on public.platform_services for select using (public.is_platform_admin());
revoke insert, update, delete on public.platform_services from anon, authenticated;

-- ─── Pedidos de servicio de cada marca ───
create table if not exists public.service_orders (
  id bigint generated always as identity primary key,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  service_id uuid references public.platform_services(id) on delete set null,
  name text not null,                           -- foto del catálogo al pedirlo
  price numeric(10,2) not null default 0,       -- con IGV; lo confirma Shopin al aceptar si era «desde»
  billing text not null check (billing in ('once', 'monthly', 'yearly')),
  min_months integer not null default 0,
  included boolean not null default false,      -- viene con su plan: no se cobra
  status text not null default 'requested' check (status in ('requested', 'active', 'done', 'paused', 'cancelled', 'rejected')),
  pay_method text check (pay_method in ('card', 'manual', 'included')),
  pay_state text not null default 'none' check (pay_state in ('none', 'ok', 'failed')),
  paid_until date,                              -- mensual/anual: cubierto hasta (se renueva ese día)
  cancel_at_end boolean not null default false, -- no renovar al terminar el periodo
  note text,                                    -- lo que escribió la marca al pedirlo
  admin_note text,                              -- nota de Shopin (la marca la ve)
  requested_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default now(),
  accepted_at timestamptz,
  closed_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists service_orders_tenant on public.service_orders (tenant_id, requested_at desc);
create index if not exists service_orders_due on public.service_orders (paid_until) where status = 'active' and billing <> 'once';
-- Un mismo servicio abierto una sola vez por marca.
create unique index if not exists service_orders_one_open on public.service_orders (tenant_id, service_id) where status in ('requested', 'active', 'paused');
alter table public.service_orders enable row level security;
drop policy if exists "pedidos de servicio: plataforma ve" on public.service_orders;
create policy "pedidos de servicio: plataforma ve" on public.service_orders for select using (public.is_platform_admin());
drop policy if exists "pedidos de servicio: equipo ve" on public.service_orders;
create policy "pedidos de servicio: equipo ve" on public.service_orders for select using (public.is_member(tenant_id));
revoke insert, update, delete on public.service_orders from anon, authenticated;

create table if not exists public.service_deliveries (
  id bigint generated always as identity primary key,
  order_id bigint not null references public.service_orders(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  title text not null,
  url text,
  delivered_on date not null default (now() at time zone 'America/Lima')::date,
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists service_deliveries_order on public.service_deliveries (order_id, delivered_on desc);
alter table public.service_deliveries enable row level security;
drop policy if exists "entregas: plataforma ve" on public.service_deliveries;
create policy "entregas: plataforma ve" on public.service_deliveries for select using (public.is_platform_admin());
drop policy if exists "entregas: equipo ve" on public.service_deliveries;
create policy "entregas: equipo ve" on public.service_deliveries for select using (public.is_member(tenant_id));
revoke insert, update, delete on public.service_deliveries from anon, authenticated;

-- ─── Cobros de servicios en la misma tabla de cobros ───
alter table public.billing_charges add column if not exists service_order_id bigint references public.service_orders(id) on delete set null;
alter table public.billing_charges alter column plan drop not null;
alter table public.billing_charges drop constraint if exists billing_charges_kind_check;
alter table public.billing_charges add constraint billing_charges_kind_check check (kind in ('start', 'upgrade', 'renewal', 'service'));
alter table public.billing_charges drop constraint if exists billing_charges_plan_check;
alter table public.billing_charges add constraint billing_charges_plan_check
  check ((kind = 'service' and plan is null and service_order_id is not null) or (kind <> 'service' and plan in ('pro', 'deluxe')));
-- Un solo cobro aprobado por servicio y periodo.
create unique index if not exists billing_charges_service_once on public.billing_charges (service_order_id, period_start) where status = 'paid' and kind = 'service';

-- ─── Servicios sugeridos (APAGADOS y sin precio: Shopin › Servicios pone el precio y los activa) ───
insert into public.platform_services (name, summary, details, billing, min_months, opportunities, delivery_label, monthly_target, sort)
select * from (values
  ('Google anual', 'Dejamos tu tienda lista en Google y la cuidamos todo el año.',
   E'Incluye: Search Console, Google Analytics, Merchant Center (tus productos gratis en Google Shopping) y perfil de Google Business, conectados y revisados cada mes.\nAvisamos y corregimos los errores que marque Google.\nNo incluye: anuncios pagados (Google Ads).',
   'yearly', 0, '{seo}'::text[], 'Revisión', null::integer, 10),
  ('Diseño de logo y portada', 'Logo, colores y portada de tu tienda, listos para Instagram.',
   E'Incluye: logo en versión larga y cuadrada, paleta de colores cargada en tu tienda, portada y círculos de Inicio.\nDos rondas de cambios.',
   'once', 0, '{home}'::text[], 'Pieza', null, 20),
  ('Sesión de fotos de producto', 'Fotos profesionales de tus productos para la tienda y redes.',
   E'Incluye: fotos con fondo limpio y fotos de ambiente, editadas y subidas a tus productos.\nLa cantidad de productos y el lugar se coordinan antes.',
   'once', 0, '{photos}'::text[], 'Foto', null, 30),
  ('Campañas en Meta o Google Ads', 'Armamos y cuidamos tus anuncios para traer más compradores.',
   E'Incluye: armado de campañas, públicos y anuncios, revisión semanal y reporte mensual.\nNo incluye: el presupuesto de los anuncios, que pagas directo a Meta o Google.',
   'monthly', 1, '{ads}'::text[], 'Reporte', null, 40),
  ('SEO de la tienda', 'Ordenamos tus textos para que Google te encuentre.',
   E'Incluye: títulos, descripciones y textos SEO de productos y líneas, palabras objetivo y revisión de errores de Google.',
   'once', 0, '{seo}'::text[], 'Ajuste', null, 50),
  ('WhatsApp Business', 'Catálogo, respuestas rápidas y etiquetas en tu WhatsApp Business.',
   E'Incluye: configuración del perfil, catálogo con tus productos, respuestas rápidas y mensajes de bienvenida y ausencia.',
   'once', 0, '{whatsapp,carts}'::text[], 'Ajuste', null, 60),
  ('Plan de autoridad', 'Conseguimos que otros sitios hablen de tu marca para que Google confíe más en ella.',
   E'Qué significa: Google confía más en una tienda cuando otros sitios hablan de ella. Nosotros conseguimos esas menciones y enlaces; es el trabajo «fuera de la web» que complementa el SEO de tu tienda.\n\nIncluye cada mes:\n• Alta y revisión de tus perfiles con el mismo nombre, dirección y teléfono: Google Business, Bing Places, Apple Maps y directorios peruanos de negocios.\n• Directorios y marketplaces de tu rubro.\n• Menciones y enlaces en blogs, medios locales, ferias o aliados.\n• Que tus redes (Instagram, TikTok, Facebook) apunten a tu tienda.\n• Reporte mensual con cada mención conseguida (sitio, link y fecha).\n\nNo incluye: compra de enlaces, redes de blogs ni spam. Google castiga esas prácticas y pueden hundir tu tienda. No garantizamos una posición en Google: garantizamos el trabajo entregado. Los resultados suelen verse después de 2 o 3 meses.',
   'monthly', 3, '{seo}'::text[], 'Mención', null, 70)
) v(name, summary, details, billing, min_months, opportunities, delivery_label, monthly_target, sort)
where not exists (select 1 from public.platform_services);

-- ─── Cobro confirmado → fila pagada + comprobante pendiente (0035 + servicios) ───
create or replace function public.billing_charge_paid(p_attempt bigint, p_charge_id text, p_amount numeric, p_actor uuid default null, p_note text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.billing_charges;
  pr public.billing_profiles;
  t_name text;
  transitioned boolean := false;
  inv_id bigint;
  inv_new boolean := false;
  dtype text;
  cust jsonb;
  base numeric(10,2);
begin
  if p_charge_id is null or p_charge_id !~ '^chr_(test|live)_[A-Za-z0-9]+$' then
    raise exception 'cobro inválido';
  end if;
  select * into c from public.billing_charges where id = p_attempt for update;
  if not found then raise exception 'no existe el intento %', p_attempt; end if;
  if abs(c.amount - p_amount) > 0.005 then raise exception 'el monto no coincide (% vs %)', c.amount, p_amount; end if;
  if c.status = 'paid' then
    if c.charge_id is distinct from p_charge_id then raise exception 'el intento ya tiene otro cobro'; end if;
  else
    update public.billing_charges
       set status = 'paid', charge_id = p_charge_id, error = null,
           resolved_by = coalesce(p_actor, resolved_by), resolved_note = coalesce(p_note, resolved_note)
     where id = c.id;
    transitioned := true;
  end if;

  select * into pr from public.billing_profiles where tenant_id = c.tenant_id;
  select coalesce(nullif(pr.receipt_name, ''), nullif(pr.business_name, ''), t.name) into t_name from public.tenants t where t.id = c.tenant_id;
  dtype := case when pr.receipt_type = 'factura' and pr.receipt_doc ~ '^\d{11}$' then 'factura' else 'boleta' end;
  cust := jsonb_build_object(
    'docType', case when dtype = 'factura' then '6' else coalesce(nullif(pr.receipt_doc_type, ''), case when pr.receipt_doc is null then '0' else '1' end) end,
    'doc', coalesce(pr.receipt_doc, ''),
    'name', coalesce(t_name, ''),
    'address', coalesce(pr.receipt_address, ''),
    'email', coalesce(pr.email, '')
  );
  base := round(c.amount / 1.18, 2);

  insert into public.billing_invoices (charge_row_id, charge_id, tenant_id, live, doc_type, customer, description, amount, base, igv)
  values (c.id, p_charge_id, c.tenant_id, c.live, dtype, cust,
          case when c.kind = 'service' then
            format('Servicio Shopin · %s%s', coalesce((select o.name from public.service_orders o where o.id = c.service_order_id), 'Servicio adicional'),
                   case when c.period_end > c.period_start then format(' · del %s al %s', to_char(c.period_start, 'DD/MM/YYYY'), to_char(c.period_end, 'DD/MM/YYYY')) else '' end)
          else
            format('Suscripción Shopin · Plan %s · del %s al %s', initcap(c.plan), to_char(c.period_start, 'DD/MM/YYYY'), to_char(c.period_end, 'DD/MM/YYYY'))
          end,
          c.amount, base, c.amount - base)
  on conflict (charge_id) do nothing
  returning id into inv_id;
  if inv_id is not null then
    inv_new := true;
    insert into public.billing_invoice_events (invoice_id, actor, action, detail) values (inv_id, p_actor, 'created', jsonb_build_object('charge_id', p_charge_id));
  else
    select id into inv_id from public.billing_invoices where charge_id = p_charge_id;
  end if;
  return jsonb_build_object('transitioned', transitioned, 'invoice_id', inv_id, 'invoice_new', inv_new, 'tenant_id', c.tenant_id,
                            'kind', c.kind, 'plan', c.plan, 'service_order_id', c.service_order_id, 'period_start', c.period_start, 'period_end', c.period_end, 'amount', c.amount, 'live', c.live);
end;
$$;

-- ─── Ajustes › Suscripción: cobros con el nombre del servicio (0035 + servicios) ───
create or replace function public.tenant_billing(tenant_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tid uuid;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;
  return (
    select jsonb_build_object(
      'enabled', coalesce((select (value->>'enabled')::boolean from public.platform_settings where key = 'billing'), false),
      'state', coalesce(a.billing_state, 'none'),
      'paid_until', a.paid_until,
      'grace_until', a.grace_until,
      'card', case when p.card_id is null then null else jsonb_build_object('brand', p.card_brand, 'last4', p.card_last4) end,
      'email', p.email,
      'ruc', p.ruc,
      'business_name', p.business_name,
      'receipt', case when p.tenant_id is null then null else jsonb_build_object('type', p.receipt_type, 'docType', p.receipt_doc_type, 'doc', p.receipt_doc, 'name', p.receipt_name, 'address', p.receipt_address) end,
      'charges', coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'kind', c.kind, 'plan', c.plan, 'amount', c.amount,
                              'status', c.status, 'period_start', c.period_start, 'period_end', c.period_end,
                              'receipt_url', c.receipt_url, 'created_at', c.created_at,
                              'service', (select o.name from public.service_orders o where o.id = c.service_order_id),
                              'invoice', (select jsonb_build_object('status', i.status, 'type', coalesce(i.issued_type, i.doc_type), 'series', i.series, 'number', i.number, 'issued_on', i.issued_on)
                                            from public.billing_invoices i where i.charge_row_id = c.id)) order by c.created_at desc)
                           from (select * from public.billing_charges where tenant_id = tid and status <> 'void' order by created_at desc limit 24) c), '[]'::jsonb)
    )
    from (select tid as id) t
    left join public.tenant_accounts a on a.tenant_id = t.id
    left join public.billing_profiles p on p.tenant_id = t.id
  );
end;
$$;
revoke execute on function public.tenant_billing(text) from public, anon;
grant execute on function public.tenant_billing(text) to authenticated, service_role;

-- ─── Lo que ve la marca: catálogo de su plan + sus servicios con entregas ───
create or replace function public.tenant_services(tenant_slug text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  tid uuid;
  pl text;
begin
  select id into tid from public.tenants where slug = tenant_slug;
  if tid is null then return null; end if;
  if not (public.is_platform_admin() or public.is_member(tid) or auth.role() = 'service_role') then return null; end if;
  select coalesce(plan, 'free') into pl from public.tenant_accounts where tenant_id = tid;
  pl := coalesce(pl, 'free');
  return jsonb_build_object(
    'plan', pl,
    'catalog', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'summary', s.summary, 'details', s.details,
                          'price', s.price, 'priceFrom', s.price_from, 'billing', s.billing, 'minMonths', s.min_months,
                          'included', pl = any(s.included_in), 'deliveryLabel', s.delivery_label, 'monthlyTarget', s.monthly_target) order by s.sort, s.name)
                         from public.platform_services s where s.active and pl = any(s.plans)), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'serviceId', o.service_id, 'name', o.name, 'price', o.price, 'billing', o.billing,
                          'minMonths', o.min_months, 'included', o.included, 'status', o.status, 'payMethod', o.pay_method, 'payState', o.pay_state,
                          'paidUntil', o.paid_until, 'cancelAtEnd', o.cancel_at_end, 'note', o.note, 'adminNote', o.admin_note,
                          'requestedAt', o.requested_at, 'acceptedAt', o.accepted_at, 'closedAt', o.closed_at,
                          'deliveryLabel', coalesce(s.delivery_label, 'Entrega'), 'monthlyTarget', s.monthly_target,
                          'deliveries', coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'title', d.title, 'url', d.url, 'on', d.delivered_on, 'note', d.note) order by d.delivered_on desc, d.id desc)
                                                  from public.service_deliveries d where d.order_id = o.id), '[]'::jsonb)
                        ) order by o.requested_at desc)
                       from public.service_orders o left join public.platform_services s on s.id = o.service_id
                       where o.tenant_id = tid and (o.status <> 'rejected' or o.closed_at > now() - interval '30 days')), '[]'::jsonb)
  );
end;
$$;
revoke execute on function public.tenant_services(text) from public, anon;
grant execute on function public.tenant_services(text) to authenticated, service_role;
