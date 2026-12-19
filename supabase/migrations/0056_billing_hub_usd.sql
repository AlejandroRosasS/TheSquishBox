-- 0056 · Hub de cobros en dólares + aviso al producto (pedido de Qoti, Alejandro 2026-12-19).
--
-- · billing_charges.currency: la moneda en que se cobró (PEN o USD). Todo lo anterior era en soles (default 'PEN').
--   Shopin sigue cobrando solo en soles (check): los dólares son para los productos del hub (Qoti, …).
-- · billing_invoices.currency ya existía (0035) pero siempre quedaba en 'PEN': ahora copia la del cobro. El IGV se
--   separa igual (total / 1.18), en la moneda del cobro. En SOL el contador emite en esa moneda.
-- · billing_charge_paid() recibe la moneda que dice Culqi (p_currency) y la compara con la del intento.
--   Va DESPUÉS de 0044: la misma función con la moneda. La versión de 5 argumentos se borra.
-- · billing_clients.notify_url: si el producto la tiene, el hub le avisa (firmado) cuando un cobro por confirmar
--   se resuelve (webhook de Culqi o revisión en Shopin › Cobros). Opcional: el producto igual puede consultar.
-- · Qué monedas cobra el hub NO va aquí: es el ajuste «billing_hub» de platform_settings (Shopin › Cobros), que
--   se prende solo cuando Culqi habilita dólares en la cuenta de la empresa. Sin él, el hub cobra solo soles.
-- Solo agrega: se puede correr antes del deploy y más de una vez.

alter table public.billing_charges add column if not exists currency text not null default 'PEN';
alter table public.billing_charges drop constraint if exists billing_charges_currency_check;
alter table public.billing_charges add constraint billing_charges_currency_check check (
  currency in ('PEN', 'USD') and (product <> 'shopin' or currency = 'PEN'));

alter table public.billing_invoices drop constraint if exists billing_invoices_currency_check;
alter table public.billing_invoices add constraint billing_invoices_currency_check check (currency in ('PEN', 'USD'));

alter table public.billing_clients add column if not exists notify_url text
  check (notify_url is null or notify_url ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?/[^\s]*$');

-- ─── Cobro confirmado → fila pagada + comprobante pendiente (idempotente), ahora con la moneda ───
drop function if exists public.billing_charge_paid(bigint, text, numeric, uuid, text);
create or replace function public.billing_charge_paid(p_attempt bigint, p_charge_id text, p_amount numeric, p_actor uuid default null, p_note text default null, p_currency text default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  c public.billing_charges;
  pr public.billing_profiles;
  ac public.billing_accounts;
  t_name text;
  product_name text;
  r_type text;
  r_doc_type text;
  r_doc text;
  r_address text;
  r_email text;
  transitioned boolean := false;
  inv_id bigint;
  inv_new boolean := false;
  dtype text;
  cust jsonb;
  base numeric(10,2);
  plan_label text;
begin
  if p_charge_id is null or p_charge_id !~ '^chr_(test|live)_[A-Za-z0-9]+$' then
    raise exception 'cobro inválido';
  end if;
  select * into c from public.billing_charges where id = p_attempt for update;
  if not found then raise exception 'no existe el intento %', p_attempt; end if;
  if abs(c.amount - p_amount) > 0.005 then raise exception 'el monto no coincide (% vs %)', c.amount, p_amount; end if;
  if p_currency is not null and p_currency <> c.currency then raise exception 'la moneda no coincide (% vs %)', c.currency, p_currency; end if;
  if c.status = 'paid' then
    if c.charge_id is distinct from p_charge_id then raise exception 'el intento ya tiene otro cobro'; end if;
  else
    update public.billing_charges
       set status = 'paid', charge_id = p_charge_id, error = null,
           resolved_by = coalesce(p_actor, resolved_by), resolved_note = coalesce(p_note, resolved_note)
     where id = c.id;
    transitioned := true;
  end if;

  if c.product = 'shopin' then
    select * into pr from public.billing_profiles where tenant_id = c.tenant_id;
    select coalesce(nullif(pr.receipt_name, ''), nullif(pr.business_name, ''), t.name) into t_name from public.tenants t where t.id = c.tenant_id;
    r_type := pr.receipt_type; r_doc_type := pr.receipt_doc_type; r_doc := pr.receipt_doc; r_address := pr.receipt_address; r_email := pr.email;
    product_name := 'Shopin';
  else
    select * into ac from public.billing_accounts where id = c.account_id;
    t_name := coalesce(nullif(ac.receipt_name, ''), nullif(ac.name, ''));
    r_type := ac.receipt_type; r_doc_type := ac.receipt_doc_type; r_doc := ac.receipt_doc; r_address := ac.receipt_address; r_email := ac.email;
    select name into product_name from public.billing_clients where id = c.product;
  end if;
  dtype := case when r_type = 'factura' and r_doc ~ '^\d{11}$' then 'factura' else 'boleta' end;
  cust := jsonb_build_object(
    'docType', case when dtype = 'factura' then '6' else coalesce(nullif(r_doc_type, ''), case when r_doc is null then '0' else '1' end) end,
    'doc', coalesce(r_doc, ''),
    'name', coalesce(t_name, ''),
    'address', coalesce(r_address, ''),
    'email', coalesce(r_email, '')
  );
  base := round(c.amount / 1.18, 2);
  plan_label := initcap(replace(coalesce(c.plan, ''), '-', ' '));

  insert into public.billing_invoices (charge_row_id, charge_id, tenant_id, account_id, product, live, currency, doc_type, customer, description, amount, base, igv)
  values (c.id, p_charge_id, c.tenant_id, c.account_id, c.product, c.live, c.currency, dtype, cust,
          case when c.kind = 'service' then
            format('Servicio Shopin · %s%s', coalesce((select o.name from public.service_orders o where o.id = c.service_order_id), 'Servicio adicional'),
                   case when c.period_end > c.period_start then format(' · del %s al %s', to_char(c.period_start, 'DD/MM/YYYY'), to_char(c.period_end, 'DD/MM/YYYY')) else '' end)
          else
            format('Suscripción %s · Plan %s · del %s al %s', coalesce(product_name, c.product), plan_label, to_char(c.period_start, 'DD/MM/YYYY'), to_char(c.period_end, 'DD/MM/YYYY'))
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
                            'product', c.product, 'account_id', c.account_id,
                            'kind', c.kind, 'plan', c.plan, 'service_order_id', c.service_order_id, 'period_start', c.period_start, 'period_end', c.period_end, 'amount', c.amount, 'currency', c.currency, 'live', c.live);
end;
$$;
revoke execute on function public.billing_charge_paid(bigint, text, numeric, uuid, text, text) from public, anon, authenticated;
grant execute on function public.billing_charge_paid(bigint, text, numeric, uuid, text, text) to service_role;
