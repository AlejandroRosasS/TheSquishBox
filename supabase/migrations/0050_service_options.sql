-- 0050_service_options.sql — Paquetes por servicio adicional (Shopin › Servicios).
-- · platform_services.options: lista de paquetes [{ id, name, price, details }] con precio con IGV.
--   Si un servicio tiene paquetes, la marca elige uno al pedirlo («Lo quiero») y ese precio es el que se cobra.
--   Un servicio activo necesita precio o al menos un paquete.
-- · service_orders.option_name: el paquete elegido (foto al pedir). El nombre del pedido queda «Servicio · Paquete».
-- · tenant_services(): el catálogo trae los paquetes y deja fuera los servicios con code (Asesor IA, Diagnóstico,
--   WhatsApp), que se contratan desde su propia pantalla del admin.
-- Se puede correr más de una vez. Requiere 0043 y 0046.

alter table public.platform_services add column if not exists options jsonb not null default '[]'::jsonb;
alter table public.platform_services drop constraint if exists platform_services_options_array;
alter table public.platform_services add constraint platform_services_options_array check (jsonb_typeof(options) = 'array' and jsonb_array_length(options) <= 8);
alter table public.platform_services drop constraint if exists platform_services_active_price;
alter table public.platform_services add constraint platform_services_active_price
  check (not active or price is not null or jsonb_array_length(options) > 0);

alter table public.service_orders add column if not exists option_name text;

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
                          'included', pl = any(s.included_in), 'deliveryLabel', s.delivery_label, 'monthlyTarget', s.monthly_target,
                          'options', s.options) order by s.sort, s.name)
                         from public.platform_services s where s.active and s.code is null and pl = any(s.plans)), '[]'::jsonb),
    'orders', coalesce((select jsonb_agg(jsonb_build_object('id', o.id, 'serviceId', o.service_id, 'name', o.name, 'option', o.option_name,
                          'price', o.price, 'billing', o.billing,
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
