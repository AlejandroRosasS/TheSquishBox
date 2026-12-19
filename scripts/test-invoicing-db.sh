#!/usr/bin/env bash
# Prueba en un Postgres LOCAL las migraciones 0032 + 0035 (comprobantes): candados, reservas y concurrencia.
# Uso: PGHOST=/tmp/pg PGPORT=5432 PGUSER=postgres scripts/test-invoicing-db.sh
# Crea y borra la base «invoicing_test». Nunca apunta a Supabase.
set -euo pipefail
cd "$(dirname "$0")/.."
DB=invoicing_test
psql -X -q -d postgres -c "set client_min_messages=warning" -c "drop database if exists $DB" -c "create database $DB" >/dev/null
q() { PGOPTIONS='-c client_min_messages=warning' psql -X -q -t -A -v ON_ERROR_STOP=1 -d $DB "$@"; }
q -f scripts/sql/invoicing-stub.sql >/dev/null
q -f supabase/migrations/0032_billing.sql >/dev/null 2>&1 || q -f supabase/migrations/0032_billing.sql
q -f supabase/migrations/0035_invoices.sql >/dev/null 2>&1 || q -f supabase/migrations/0035_invoices.sql
q -f supabase/migrations/0035_invoices.sql >/dev/null   # se puede correr dos veces
# 0043 (servicios) redefine billing_charge_paid(); 0044 (hub de cobros) la redefine encima.
# Todo lo de abajo para Shopin debe seguir igual con el hub encima.
q -f supabase/migrations/0043_services.sql >/dev/null 2>&1 || q -f supabase/migrations/0043_services.sql
q -f supabase/migrations/0044_billing_hub.sql >/dev/null 2>&1 || q -f supabase/migrations/0044_billing_hub.sql
q -f supabase/migrations/0044_billing_hub.sql >/dev/null   # se puede correr dos veces
# 0056 (hub en dólares) redefine billing_charge_paid() con la moneda.
q -f supabase/migrations/0056_billing_hub_usd.sql >/dev/null 2>&1 || q -f supabase/migrations/0056_billing_hub_usd.sql
q -f supabase/migrations/0056_billing_hub_usd.sql >/dev/null   # se puede correr dos veces

fail=0
ok()   { echo "  ✓ $1"; }
bad()  { echo "  ✗ $1"; fail=1; }
eq()   { if [ "$2" == "$3" ]; then ok "$1"; else bad "$1 (esperado «$3», salió «$2»)"; fi; }

q <<'SQL' >/dev/null
insert into auth.users (id, email) values ('00000000-0000-0000-0000-00000000000a', 'contador@x.pe'), ('00000000-0000-0000-0000-00000000000b', 'dueno@x.pe');
insert into public.tenants (id, slug, name) values ('11111111-1111-1111-1111-111111111111', 'uno', 'Marca Uno'), ('22222222-2222-2222-2222-222222222222', 'dos', 'Marca Dos');
insert into public.tenant_accounts (tenant_id, plan) values ('11111111-1111-1111-1111-111111111111', 'pro'), ('22222222-2222-2222-2222-222222222222', 'pro');
insert into public.billing_profiles (tenant_id, live, email, receipt_type, receipt_doc_type, receipt_doc, receipt_name, receipt_address)
  values ('11111111-1111-1111-1111-111111111111', false, 'uno@x.pe', 'factura', '6', '20123456789', 'UNO SAC', 'Av. Lima 123');
SQL
T1=11111111-1111-1111-1111-111111111111
T2=22222222-2222-2222-2222-222222222222
attempt() { q -c "insert into public.billing_charges (tenant_id, kind, plan, period_start, period_end, amount, status, live) values ('$1', '$2', 'pro', '$3', '$4', 19.90, 'processing', false) returning id"; }

echo "1. Alta gratis y pago rechazado: sin comprobante"
A=$(attempt $T1 start 2026-12-01 2027-01-01)
q -c "update public.billing_charges set status = 'failed', error = 'rechazo' where id = $A"
eq "rechazado no crea comprobante" "$(q -c 'select count(*) from public.billing_invoices')" 0

echo "2. Cobro inicial y renovación: un comprobante cada uno"
A1=$(attempt $T1 start 2026-12-02 2027-01-02)
q -c "select public.billing_charge_paid($A1, 'chr_test_inicial', 19.90)" >/dev/null
A2=$(attempt $T1 renewal 2027-01-02 2027-02-02)
q -c "select public.billing_charge_paid($A2, 'chr_test_renov', 19.90)" >/dev/null
eq "dos comprobantes" "$(q -c 'select count(*) from public.billing_invoices')" 2
eq "foto: factura con RUC" "$(q -c "select doc_type || ' ' || (customer->>'doc') || ' ' || (customer->>'name') from public.billing_invoices where charge_id = 'chr_test_inicial'")" "factura 20123456789 UNO SAC"
eq "IGV desglosado" "$(q -c "select base || '+' || igv from public.billing_invoices where charge_id = 'chr_test_inicial'")" "16.86+3.04"
q -c "update public.billing_profiles set receipt_name = 'OTRO NOMBRE' where tenant_id = '$T1'"
eq "editar el perfil no cambia el pendiente" "$(q -c "select customer->>'name' from public.billing_invoices where charge_id = 'chr_test_inicial'")" "UNO SAC"
eq "sin perfil: boleta con el nombre de la marca" "$( A3=$(attempt $T2 start 2026-12-02 2027-01-02); q -c "select public.billing_charge_paid($A3, 'chr_test_dos', 19.90)" >/dev/null; q -c "select doc_type || ' ' || (customer->>'name') from public.billing_invoices where charge_id = 'chr_test_dos'")" "boleta Marca Dos"

echo "3. Avisos concurrentes y repetidos del mismo cobro: un solo comprobante"
A4=$(attempt $T1 renewal 2027-02-02 2027-03-02)
for i in $(seq 1 12); do q -c "select public.billing_charge_paid($A4, 'chr_test_doble', 19.90)" >/dev/null 2>&1 & done
wait
q -c "select public.billing_charge_paid($A4, 'chr_test_doble', 19.90)" >/dev/null
eq "un comprobante por chr_" "$(q -c "select count(*) from public.billing_invoices where charge_id = 'chr_test_doble'")" 1
eq "una fila de cobro pagada" "$(q -c "select count(*) from public.billing_charges where charge_id = 'chr_test_doble' and status = 'paid'")" 1
eq "otro chr_ para el mismo intento se rechaza" "$(q -c "select public.billing_charge_paid($A4, 'chr_test_otro', 19.90)" 2>&1 | grep -c 'ya tiene otro cobro')" 1
eq "monto distinto se rechaza" "$(A5=$(attempt $T2 renewal 2027-01-02 2027-02-02); q -c "select public.billing_charge_paid($A5, 'chr_test_monto', 25.00)" 2>&1 | grep -c 'no coincide')" 1
eq "solo un intento abierto por marca" "$(attempt $T2 renewal 2027-01-03 2027-02-03 2>&1 | grep -c 'billing_charges_one_open')" 1

echo "4. Falla el correo y se reintenta: sin otro comprobante"
INV=$(q -c "select id from public.billing_invoices where charge_id = 'chr_test_inicial'")
eq "primer intento toma el envío" "$(q -c "select public.billing_invoice_notice_claim($INV)")" 1
eq "mientras se envía, nadie más lo toma" "$(q -c "select coalesce(public.billing_invoice_notice_claim($INV)::text, 'null')")" null
q -c "update public.billing_invoices set notice_status = 'failed', notice_error = 'Resend caído' where id = $INV"
eq "reintento lo vuelve a tomar" "$(q -c "select public.billing_invoice_notice_claim($INV)")" 2
q -c "update public.billing_invoices set notice_status = 'sent' where id = $INV"
eq "ya enviado no se reenvía solo" "$(q -c "select coalesce(public.billing_invoice_notice_claim($INV)::text, 'null')")" null
eq "sigue habiendo un solo comprobante" "$(q -c "select count(*) from public.billing_invoices where charge_id = 'chr_test_inicial'")" 1

echo "5. Contador y proceso automático reservan a la vez: solo uno sigue"
INV2=$(q -c "select id from public.billing_invoices where charge_id = 'chr_test_renov'")
rm -f /tmp/inv_claims; for ch in sol auto sol auto sol auto; do q -c "select public.billing_invoice_claim($INV2, '00000000-0000-0000-0000-00000000000a', '$ch')" >> /tmp/inv_claims 2>&1 & done
wait
eq "una sola reserva gana" "$(grep -c '^t$' /tmp/inv_claims)" 1
eq "un solo evento de reserva" "$(q -c "select count(*) from public.billing_invoice_events where invoice_id = $INV2 and action = 'claimed'")" 1

echo "6. Numeración: el mismo número en la misma serie no entra dos veces"
q -c "update public.billing_invoices set status = 'pending', channel = null where id in ($INV, $INV2)"
q -c "select public.billing_invoice_claim($INV, '00000000-0000-0000-0000-00000000000a', 'sol')" >/dev/null
q -c "select public.billing_invoice_claim($INV2, '00000000-0000-0000-0000-00000000000a', 'sol')" >/dev/null
rm -f /tmp/inv_issue
q -c "select public.billing_invoice_issue($INV, '00000000-0000-0000-0000-00000000000a', '20999999999', 'factura', 'e001', 7, '2026-12-02')" >> /tmp/inv_issue &
q -c "select public.billing_invoice_issue($INV2, '00000000-0000-0000-0000-00000000000a', '20999999999', 'factura', 'E001', 7, '2026-12-02')" >> /tmp/inv_issue &
wait
eq "uno registra, el otro choca" "$(sort /tmp/inv_issue | tr '\n' ' ')" "duplicate_number ok "
eq "otra serie con el mismo número sí entra" "$(q -c "select public.billing_invoice_issue((select id from public.billing_invoices where status = 'manual'), '00000000-0000-0000-0000-00000000000a', '20999999999', 'factura', 'E002', 7, '2026-12-02')")" ok

echo "7. Sin reserva no se registra; liberar exige motivo"
INV3=$(q -c "select id from public.billing_invoices where charge_id = 'chr_test_dos'")
eq "registrar sin tomar el caso" "$(q -c "select public.billing_invoice_issue($INV3, null, '20999999999', 'boleta', 'EB01', 1, '2026-12-02')")" not_claimed
q -c "select public.billing_invoice_claim($INV3, null, 'auto')" >/dev/null
eq "un caso en emisión automática no se registra como SOL" "$(q -c "select public.billing_invoice_issue($INV3, null, '20999999999', 'boleta', 'EB01', 1, '2026-12-02')")" not_claimed
eq "ni se libera como manual" "$(q -c "select public.billing_invoice_release($INV3, null, 'x')")" f
eq "ni el contador lo puede tomar" "$(q -c "select public.billing_invoice_claim($INV3, null, 'sol')")" f
eq "un emitido no vuelve a pendiente" "$(q -c "select public.billing_invoice_release($INV, null, 'x')")" f
eq "liberar sin motivo falla" "$(q -c "update public.billing_invoices set status = 'manual', channel = 'sol' where id = $INV3"; q -c "select public.billing_invoice_release($INV3, null, '  ')" 2>&1 | grep -c 'falta el motivo')" 1
eq "liberar con motivo vuelve a pendiente" "$(q -c "select public.billing_invoice_release($INV3, null, 'Revisé SOL: no se emitió')")" t

echo "8. Permisos"
eq "anon no puede crear comprobantes" "$(q -c "set role anon; select public.billing_charge_paid(1, 'chr_test_x', 1)" 2>&1 | grep -c 'permission denied')" 1
eq "authenticated no puede reservar" "$(q -c "set role authenticated; select public.billing_invoice_claim(1, null, 'sol')" 2>&1 | grep -c 'permission denied')" 1

echo "9. Hub de cobros: otro producto (Qoti) en la misma cola y la misma numeración"
q <<'SQL' >/dev/null
insert into public.billing_accounts (product, external_id, name, email, receipt_type, receipt_doc_type, receipt_doc, receipt_name, receipt_address)
  values ('qoti', 'emp-1', 'Empresa Uno', 'pagos@emp.pe', 'factura', '6', '20100070970', 'EMPRESA UNO SAC', 'Av. Arequipa 1');
insert into public.billing_accounts (product, external_id, name, email) values ('qoti', 'emp-2', 'Empresa Dos', 'dos@emp.pe');
SQL
AC1=$(q -c "select id from public.billing_accounts where external_id = 'emp-1'")
AC2=$(q -c "select id from public.billing_accounts where external_id = 'emp-2'")
qattempt() { q -c "insert into public.billing_charges (product, account_id, kind, plan, period_start, period_end, amount, status, live) values ('qoti', $1, '$2', 'full', '$3', '$4', 118.00, 'processing', false) returning id"; }
H1=$(qattempt $AC1 start 2026-12-10 2027-01-10)
q -c "select public.billing_charge_paid($H1, 'chr_test_qoti1', 118.00)" >/dev/null
eq "el cobro de Qoti crea su comprobante" "$(q -c "select count(*) from public.billing_invoices where product = 'qoti' and account_id = $AC1 and tenant_id is null")" 1
eq "descripción con el producto" "$(q -c "select description from public.billing_invoices where charge_id = 'chr_test_qoti1'")" "Suscripción Qoti · Plan Full · del 10/12/2026 al 10/01/2027"
eq "receptor desde la cuenta de Qoti" "$(q -c "select doc_type || ' ' || (customer->>'doc') || ' ' || (customer->>'name') from public.billing_invoices where charge_id = 'chr_test_qoti1'")" "factura 20100070970 EMPRESA UNO SAC"
eq "IGV separado" "$(q -c "select base || ' ' || igv from public.billing_invoices where charge_id = 'chr_test_qoti1'")" "100.00 18.00"
H2=$(qattempt $AC2 start 2026-12-10 2027-01-10)
q -c "select public.billing_charge_paid($H2, 'chr_test_qoti2', 118.00)" >/dev/null
eq "sin RUC, boleta sin documento" "$(q -c "select doc_type || ' ' || (customer->>'docType') || ' ' || (customer->>'name') from public.billing_invoices where charge_id = 'chr_test_qoti2'")" "boleta 0 Empresa Dos"
eq "repetir el aviso no duplica" "$(q -c "select public.billing_charge_paid($H1, 'chr_test_qoti1', 118.00)->>'invoice_new'")" "false"
eq "un solo intento abierto por cuenta" "$(qattempt $AC1 renewal 2027-01-10 2027-02-10 >/dev/null; qattempt $AC1 renewal 2027-01-10 2027-02-10 2>&1 | grep -c one_open_account)" 1
eq "un cobro no puede ser de marca y de cuenta a la vez" "$(q -c "insert into public.billing_charges (product, tenant_id, account_id, kind, plan, period_start, period_end, amount, status) values ('qoti', '$T2', $AC2, 'start', 'full', '2026-12-01', '2027-01-01', 10, 'failed')" 2>&1 | grep -c owner_check)" 1
eq "Shopin sigue exigiendo pro o deluxe" "$(q -c "insert into public.billing_charges (tenant_id, kind, plan, period_start, period_end, amount, status) values ('$T2', 'start', 'full', '2026-12-01', '2027-01-01', 10, 'failed')" 2>&1 | grep -c plan_check)" 1
eq "producto desconocido no entra" "$(q -c "insert into public.billing_accounts (product, external_id) values ('nadie', 'x')" 2>&1 | grep -c 'foreign key')" 1
QI=$(q -c "select id from public.billing_invoices where charge_id = 'chr_test_qoti1'")
q -c "select public.billing_invoice_claim($QI, null, 'sol')" >/dev/null
eq "el número de Shopin no se repite en Qoti (mismo RUC y serie)" "$(q -c "select public.billing_invoice_issue($QI, null, '20999999999', 'factura', 'E001', 7, '2026-12-10')")" "duplicate_number"
eq "otro número sí entra" "$(q -c "select public.billing_invoice_issue($QI, null, '20999999999', 'factura', 'E001', 9, '2026-12-10')")" "ok"
T3=33333333-3333-3333-3333-333333333333
q -c "insert into public.tenants (id, slug, name) values ('$T3', 'tres', 'Marca Tres')" >/dev/null
SO=$(q -c "insert into public.service_orders (tenant_id, name, price, billing) values ('$T3', 'Fotos de producto', 59.00, 'once') returning id")
S1=$(q -c "insert into public.billing_charges (tenant_id, kind, plan, service_order_id, period_start, period_end, amount, status, live) values ('$T3', 'service', null, $SO, '2026-12-10', '2026-12-10', 59.00, 'processing', false) returning id")
q -c "select public.billing_charge_paid($S1, 'chr_test_servicio1', 59.00)" >/dev/null
eq "los servicios de Shopin siguen con su descripción (0043)" "$(q -c "select product || ' · ' || description from public.billing_invoices where charge_id = 'chr_test_servicio1'")" "shopin · Servicio Shopin · Fotos de producto"
eq "otro producto no cobra servicios de Shopin" "$(q -c "insert into public.billing_charges (product, account_id, kind, plan, service_order_id, period_start, period_end, amount, status) values ('qoti', $AC2, 'service', null, $SO, '2026-12-01', '2026-12-01', 10, 'failed')" 2>&1 | grep -c plan_check)" 1
eq "anon no ve cuentas de otros productos" "$(q -c "set role anon; select count(*) from public.billing_accounts" 2>&1 | grep -c 'permission denied')" 1

echo "10. Hub en dólares (0056)"
eq "lo anterior quedó en soles" "$(q -c "select count(*) from public.billing_charges where currency <> 'PEN'")" 0
eq "los comprobantes anteriores, en soles" "$(q -c "select currency from public.billing_invoices where charge_id = 'chr_test_qoti1'")" "PEN"
U1=$(q -c "insert into public.billing_charges (product, account_id, kind, plan, period_start, period_end, amount, currency, status, live) values ('qoti', $AC2, 'renewal', 'full', '2027-01-10', '2027-02-10', 35.40, 'USD', 'processing', false) returning id")
eq "la moneda de Culqi distinta a la del intento no entra" "$(q -c "select public.billing_charge_paid($U1, 'chr_test_usd1', 35.40, null, null, 'PEN')" 2>&1 | grep -c 'moneda no coincide')" 1
eq "el intento sigue por confirmar" "$(q -c "select status from public.billing_charges where id = $U1")" "processing"
eq "con la misma moneda, se paga" "$(q -c "select public.billing_charge_paid($U1, 'chr_test_usd1', 35.40, null, null, 'USD')->>'currency'")" "USD"
eq "comprobante en dólares con IGV separado" "$(q -c "select currency || ' ' || amount || ' ' || base || ' ' || igv from public.billing_invoices where charge_id = 'chr_test_usd1'")" "USD 35.40 30.00 5.40"
eq "sin moneda (Shopin y llamadas viejas) sigue funcionando" "$(q -c "select public.billing_charge_paid($U1, 'chr_test_usd1', 35.40)->>'invoice_new'")" "false"
eq "Shopin no cobra en dólares" "$(q -c "insert into public.billing_charges (tenant_id, kind, plan, period_start, period_end, amount, currency, status) values ('$T2', 'start', 'pro', '2027-03-01', '2027-04-01', 10, 'USD', 'failed')" 2>&1 | grep -c currency_check)" 1
eq "ninguna moneda fuera de PEN y USD" "$(q -c "insert into public.billing_charges (product, account_id, kind, plan, period_start, period_end, amount, currency, status) values ('qoti', $AC2, 'start', 'full', '2027-03-01', '2027-04-01', 10, 'EUR', 'failed')" 2>&1 | grep -c currency_check)" 1
eq "notify_url solo https" "$(q -c "update public.billing_clients set notify_url = 'http://qoti.x/aviso' where id = 'qoti'" 2>&1 | grep -c notify_url_check)" 1
eq "notify_url https entra" "$(q -c "update public.billing_clients set notify_url = 'https://qoti.prep4sales.com/api/hub/aviso' where id = 'qoti' returning notify_url")" "https://qoti.prep4sales.com/api/hub/aviso"
eq "solo existe la versión con moneda" "$(q -c "select count(*) from pg_proc where proname = 'billing_charge_paid'")" 1
eq "authenticated no la ejecuta" "$(q -c "set role authenticated; select public.billing_charge_paid(1, 'chr_test_x', 1)" 2>&1 | grep -c 'permission denied')" 1

psql -q -d postgres -c "drop database $DB" >/dev/null
if [ $fail = 0 ]; then echo "Todo OK"; else echo "HAY FALLAS"; exit 1; fi
