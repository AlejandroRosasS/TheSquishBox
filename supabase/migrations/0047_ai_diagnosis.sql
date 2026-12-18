-- 0047 · Diagnóstico de tienda del Asesor IA (pago único, cualquier plan).
--
-- · platform_services code = 'ai_diagnosis': servicio oculto del catálogo; se compra desde Admin › SEO › Asesor IA.
--   Cada compra es un service_orders de pago único (billing 'once') cobrado con la tarjeta guardada.
-- · ai_profiles.diagnosis_*: la compra habilita la bienvenida (evaluación + preguntas + perfil + plan de 30 días)
--   sin tener un pack. Si la marca contrata un pack dentro de los días que fija Shopin, se le descuenta del
--   primer mes una sola vez (diagnosis_credited).
-- · Precio, descuento y días se editan en Shopin › Asesor IA (platform_settings 'ai_agent').
-- Se puede correr más de una vez. No redefine funciones existentes.

insert into public.platform_services (code, name, summary, details, billing, min_months, plans, delivery_label, active, sort)
select 'ai_diagnosis', 'Diagnóstico de tienda con IA',
       'Evaluación completa de tu tienda, preguntas, perfil de tu marca y plan de 30 días.',
       E'Se compra desde Admin › SEO › Asesor IA. Incluido si contratas un pack del Asesor IA.',
       'once', 0, '{free,pro,deluxe}', 'Diagnóstico', false, 6
where not exists (select 1 from public.platform_services where code = 'ai_diagnosis');

alter table public.ai_profiles add column if not exists diagnosis_order_id bigint references public.service_orders(id) on delete set null;
alter table public.ai_profiles add column if not exists diagnosis_paid_at timestamptz;
alter table public.ai_profiles add column if not exists diagnosis_price numeric(10,2);
alter table public.ai_profiles add column if not exists diagnosis_credited boolean not null default false;
