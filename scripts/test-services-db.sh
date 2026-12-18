#!/usr/bin/env bash
# Prueba en un Postgres LOCAL la migración 0043 (servicios adicionales) encima de 0032 + 0035.
# Uso: PGHOST=/tmp/pg PGPORT=5432 PGUSER=postgres scripts/test-services-db.sh
# Crea y borra la base «services_test». Nunca apunta a Supabase.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=services_test
psql -X -q -d postgres -c "set client_min_messages=warning" -c "drop database if exists $DB" -c "create database $DB" >/dev/null
q() { PGOPTIONS='-c client_min_messages=warning' psql -X -q -t -A -v ON_ERROR_STOP=1 -d $DB "$@"; }
q -f scripts/sql/invoicing-stub.sql >/dev/null
q -f supabase/migrations/0032_billing.sql >/dev/null
q -f supabase/migrations/0035_invoices.sql >/dev/null
q -f supabase/migrations/0043_services.sql >/dev/null
q -f supabase/migrations/0043_services.sql >/dev/null   # se puede correr dos veces

fail=0
ok()   { echo "  ✓ $1"; }
bad()  { echo "  ✗ $1"; fail=1; }
eq()   { if [ "$2" == "$3" ]; then ok "$1"; else bad "$1 (esperado «$3», salió «$2»)"; fi; }

T1=11111111-1111-1111-1111-111111111111
U=00000000-0000-0000-0000-00000000000b
q <<SQL >/dev/null
insert into auth.users (id, email) values ('$U', 'dueno@x.pe'), ('00000000-0000-0000-0000-00000000000c', 'otro@x.pe');
insert into public.tenants (id, slug, name) values ('$T1', 'uno', 'Marca Uno');
insert into public.tenant_members values ('$T1', '$U', 'owner');
insert into public.tenant_accounts (tenant_id, plan) values ('$T1', 'pro');
SQL

echo "1. Catálogo sugerido"
eq "7 servicios sembrados una sola vez" "$(q -c 'select count(*) from public.platform_services')" 7
eq "todos apagados y sin precio" "$(q -c 'select count(*) from public.platform_services where active or price is not null')" 0
eq "activar sin precio no se puede" "$(q -c "update public.platform_services set active = true where name = 'Plan de autoridad'" 2>&1 | grep -c active_price)" 1
q -c "update public.platform_services set price = 299, active = true where name = 'Plan de autoridad'"
q -c "update public.platform_services set price = 150, active = true, plans = '{deluxe}' where name = 'SEO de la tienda'"
q -c "update public.platform_services set price = 500, active = true, included_in = '{pro}' where name = 'Google anual'"
S=$(q -c "select id from public.platform_services where name = 'Plan de autoridad'")

echo "2. Lo que ve la marca (tenant_services)"
as_owner() { q -c "set test.uid = '$U'; set test.role = 'authenticated'; $1"; }
eq "el dueño ve solo lo activo de su plan" "$(as_owner "select jsonb_array_length(public.tenant_services('uno')->'catalog')")" 2
eq "Google anual incluido en Pro" "$(as_owner "select e->>'included' from jsonb_array_elements(public.tenant_services('uno')->'catalog') e where e->>'name' = 'Google anual'")" true
eq "otro usuario no ve nada" "$(q -c "set test.uid = '00000000-0000-0000-0000-00000000000c'; set test.role = 'authenticated'; select coalesce(public.tenant_services('uno')::text, 'null')")" null

echo "3. Pedido, cobro de servicio y comprobante"
O=$(q -c "insert into public.service_orders (tenant_id, service_id, name, price, billing, min_months, requested_by) values ('$T1', '$S', 'Plan de autoridad', 299, 'monthly', 3, '$U') returning id")
eq "mismo servicio abierto dos veces no entra" "$(q -c "insert into public.service_orders (tenant_id, service_id, name, price, billing) values ('$T1', '$S', 'Plan de autoridad', 299, 'monthly')" 2>&1 | grep -c one_open)" 1
eq "cobro de servicio sin pedido no entra" "$(q -c "insert into public.billing_charges (tenant_id, kind, period_start, period_end, amount, status) values ('$T1', 'service', '2026-12-16', '2027-01-16', 299, 'processing')" 2>&1 | grep -c plan_check)" 1
A=$(q -c "insert into public.billing_charges (tenant_id, kind, service_order_id, period_start, period_end, amount, status) values ('$T1', 'service', $O, '2026-12-16', '2027-01-16', 299, 'processing') returning id")
eq "billing_charge_paid devuelve el pedido" "$(q -c "select public.billing_charge_paid($A, 'chr_test_srv', 299)->>'service_order_id'")" "$O"
eq "comprobante con el nombre del servicio" "$(q -c "select description from public.billing_invoices where charge_id = 'chr_test_srv'")" "Servicio Shopin · Plan de autoridad · del 16/12/2026 al 16/01/2027"
eq "IGV desglosado" "$(q -c "select base || '+' || igv from public.billing_invoices where charge_id = 'chr_test_srv'")" "253.39+45.61"
eq "los planes siguen igual" "$(B=$(q -c "insert into public.billing_charges (tenant_id, kind, plan, period_start, period_end, amount, status) values ('$T1', 'renewal', 'pro', '2026-12-16', '2027-01-16', 19.90, 'processing') returning id"); q -c "select public.billing_charge_paid($B, 'chr_test_plan', 19.90)" >/dev/null; q -c "select description from public.billing_invoices where charge_id = 'chr_test_plan'")" "Suscripción Shopin · Plan Pro · del 16/12/2026 al 16/01/2027"
eq "un cobro pagado por servicio y periodo" "$(q -c "insert into public.billing_charges (tenant_id, kind, service_order_id, period_start, period_end, amount, status, charge_id) values ('$T1', 'service', $O, '2026-12-16', '2027-01-16', 299, 'paid', 'chr_test_srv2')" 2>&1 | grep -c service_once)" 1

echo "3b. Paquetes (0050)"
q -c "alter table public.platform_services add column if not exists code text" # lo agrega 0046
q -f supabase/migrations/0050_service_options.sql >/dev/null
q -f supabase/migrations/0050_service_options.sql >/dev/null   # se puede correr dos veces
eq "activar sin precio ni paquetes no se puede" "$(q -c "update public.platform_services set active = true where name = 'Sesión de fotos de producto'" 2>&1 | grep -c active_price)" 1
q -c "update public.platform_services set active = true, options = '[{\"id\":\"a\",\"name\":\"10 productos\",\"price\":290,\"details\":\"\"},{\"id\":\"b\",\"name\":\"20 productos\",\"price\":490,\"details\":\"\"}]' where name = 'Sesión de fotos de producto'"
eq "la marca ve los 2 paquetes" "$(as_owner "select jsonb_array_length(e->'options') from jsonb_array_elements(public.tenant_services('uno')->'catalog') e where e->>'name' = 'Sesión de fotos de producto'")" 2
q -c "insert into public.platform_services (code, name, price, active, plans) values ('ai_agent', 'Asesor IA', 39.9, true, '{free,pro,deluxe}')"
eq "servicios con pantalla propia no salen en el catálogo" "$(as_owner "select count(*) from jsonb_array_elements(public.tenant_services('uno')->'catalog') e where e->>'name' = 'Asesor IA'")" 0
eq "el pedido trae el paquete" "$(as_owner "select o->>'option' is null from jsonb_array_elements(public.tenant_services('uno')->'orders') o limit 1")" t
eq "más de 8 paquetes no entra" "$(q -c "update public.platform_services set options = (select jsonb_agg(jsonb_build_object('id', g, 'name', g, 'price', 1)) from generate_series(1,9) g) where name = 'Sesión de fotos de producto'" 2>&1 | grep -c options_array)" 1

echo "3c. Por cotizar (0051)"
q -f supabase/migrations/0051_service_quote.sql >/dev/null
q -f supabase/migrations/0051_service_quote.sql >/dev/null
eq "activar sin precio sigue bloqueado si no es por cotizar" "$(q -c "update public.platform_services set active = true where name = 'WhatsApp Business'" 2>&1 | grep -c active_price)" 1
q -c "update public.platform_services set active = true, quote = true where name = 'Diseño de logo y portada'"
eq "por cotizar se activa sin precio y la marca lo ve" "$(as_owner "select count(*) from jsonb_array_elements(public.tenant_services('uno')->'catalog') e where e->>'name' = 'Diseño de logo y portada' and e->'price' = 'null'::jsonb")" 1

echo "4. Entregas y cobros en el admin"
q -c "insert into public.service_deliveries (order_id, tenant_id, title, url, delivered_on) values ($O, '$T1', 'Directorio Perú', 'https://ejemplo.pe/uno', '2026-12-20')"
eq "la marca ve su entrega" "$(as_owner "select o->'deliveries'->0->>'title' from jsonb_array_elements(public.tenant_services('uno')->'orders') o")" "Directorio Perú"
eq "tenant_billing nombra el servicio" "$(as_owner "select c->>'service' from jsonb_array_elements(public.tenant_billing('uno')->'charges') c where c->>'kind' = 'service'")" "Plan de autoridad"

echo "5. Permisos"
eq "authenticated no escribe pedidos" "$(q -c "set role authenticated; insert into public.service_orders (tenant_id, name, billing) values ('$T1', 'x', 'once')" 2>&1 | grep -c 'permission denied')" 1
eq "anon no lee el catálogo" "$(q -c "set role anon; select count(*) from public.platform_services" 2>&1 | grep -c 'permission denied')" 1

psql -X -q -d postgres -c "drop database $DB" >/dev/null
[ $fail = 0 ] && echo "Todo OK" || { echo "HAY FALLAS"; exit 1; }
