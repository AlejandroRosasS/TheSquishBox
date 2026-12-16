-- 0044 · Hub de cobros de Prep4Sales: los cobros y comprobantes de Shopin sirven también a otros productos (Qoti, …).
--
-- Decisión (Alejandro, 2026-12-10): se facturan solo las suscripciones que cobra Prep4Sales (un único RUC emisor,
-- la misma cuenta Culqi de la empresa). Nada cambia para Shopin: sus filas quedan con product = 'shopin' y siguen
-- colgando de public.tenants como hasta hoy.
--
-- · billing_clients: productos que usan el hub por la API (/shopin/api/billing). La llave de firma de cada producto
--   NO está en la base: vive en la variable BILLING_CLIENT_KEYS del proyecto Vercel de Shopin.
-- · billing_accounts: el cliente que paga en otro producto, identificado por (product, external_id). Es el equivalente
--   de billing_profiles para quien no es una marca de Shopin.
-- · billing_charges y billing_invoices suman product y account_id. Una fila es de Shopin (tenant_id) o de una cuenta
--   de otro producto (account_id), nunca de las dos.
-- · La numeración sigue única por (RUC emisor, tipo, serie, correlativo), sin importar el producto.
-- · billing_api_nonces: cada pedido firmado se acepta una sola vez (contra repeticiones).
-- Va DESPUÉS de 0043 (servicios): redefine billing_charge_paid() con los servicios de Shopin intactos.
-- Se puede correr más de una vez.

-- ─── Productos clientes del hub ───
create table if not exists public.billing_clients (
  id text primary key check (id ~ '^[a-z][a-z0-9-]{1,30}$' and id <> 'shopin'),
  name text not null,                              -- va en la descripción del comprobante: «Suscripción <name> · …»
  enabled boolean not null default true,
  created_at timestamptz not null default now()
);
alter table public.billing_clients enable row level security;
revoke all on public.billing_clients from anon, authenticated;
insert into public.billing_clients (id, name) values ('qoti', 'Qoti') on conflict (id) do nothing;

-- ─── Cuentas de cobro de otros productos ───
create table if not exists public.billing_accounts (
  id bigint generated always as identity primary key,
  product text not null references public.billing_clients(id) on delete restrict,
  external_id text not null check (length(external_id) between 1 and 100),
  name text not null default '',
  email text,
  live boolean not null default false,
  customer_id text,                                -- cus_… en Culqi (cuenta de la empresa)
  card_id text,                                    -- crd_…
  card_brand text,
  card_last4 text,
  receipt_type text not null default 'boleta' check (receipt_type in ('boleta', 'factura')),
  receipt_doc_type text,                           -- catálogo 06 SUNAT: 6 RUC, 1 DNI, 4 CE, 7 pasaporte
  receipt_doc text,
  receipt_name text,
  receipt_address text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (product, external_id)
);
alter table public.billing_accounts enable row level security;
revoke all on public.billing_accounts from anon, authenticated;
drop policy if exists "cuentas de cobro: plataforma ve" on public.billing_accounts;
create policy "cuentas de cobro: plataforma ve" on public.billing_accounts for select using (public.is_platform_admin());
grant select on public.billing_accounts to authenticated;

-- ─── Cobros: producto y cuenta ───
alter table public.billing_charges add column if not exists product text not null default 'shopin';
alter table public.billing_charges add column if not exists account_id bigint references public.billing_accounts(id) on delete restrict;
alter table public.billing_charges alter column tenant_id drop not null;
alter table public.billing_charges drop constraint if exists billing_charges_owner_check;
alter table public.billing_charges add constraint billing_charges_owner_check check (
  (product = 'shopin' and tenant_id is not null and account_id is null)
  or (product <> 'shopin' and tenant_id is null and account_id is not null));
-- Shopin igual que en 0043 (planes pro y deluxe, o servicio sin plan); otro producto cobra planes con su propio id.
alter table public.billing_charges drop constraint if exists billing_charges_plan_check;
alter table public.billing_charges add constraint billing_charges_plan_check check (
  (product = 'shopin' and ((kind = 'service' and plan is null and service_order_id is not null) or (kind <> 'service' and plan in ('pro', 'deluxe'))))
  or (product <> 'shopin' and kind <> 'service' and service_order_id is null and plan ~ '^[a-z0-9-]{1,30}$'));
create unique index if not exists billing_charges_one_open_account on public.billing_charges (account_id) where status = 'processing' and account_id is not null;
create unique index if not exists billing_charges_once_account on public.billing_charges (account_id, kind, period_start) where status = 'paid' and kind = 'renewal' and account_id is not null;
create index if not exists billing_charges_account on public.billing_charges (account_id, created_at desc) where account_id is not null;

-- ─── Comprobantes: producto y cuenta ───
alter table public.billing_invoices add column if not exists product text not null default 'shopin';
alter table public.billing_invoices add column if not exists account_id bigint references public.billing_accounts(id) on delete restrict;
alter table public.billing_invoices alter column tenant_id drop not null;
alter table public.billing_invoices drop constraint if exists billing_invoices_owner_check;
alter table public.billing_invoices add constraint billing_invoices_owner_check check (
  (product = 'shopin' and tenant_id is not null and account_id is null)
  or (product <> 'shopin' and tenant_id is null and account_id is not null));
create index if not exists billing_invoices_account on public.billing_invoices (account_id, created_at desc) where account_id is not null;

-- ─── Pedidos firmados ya usados ───
create table if not exists public.billing_api_nonces (
  product text not null,
  nonce text not null check (length(nonce) between 16 and 100),
  at timestamptz not null default now(),
  primary key (product, nonce)
);
alter table public.billing_api_nonces enable row level security;
revoke all on public.billing_api_nonces from anon, authenticated;

-- ─── Cobro confirmado → fila pagada + comprobante pendiente (idempotente) ───
-- Igual que en 0043 para Shopin (planes y servicios adicionales). Para otro producto, el receptor sale de billing_accounts y la descripción
-- lleva el nombre del producto.
create or replace function public.billing_charge_paid(p_attempt bigint, p_charge_id text, p_amount numeric, p_actor uuid default null, p_note text default null)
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

  insert into public.billing_invoices (charge_row_id, charge_id, tenant_id, account_id, product, live, doc_type, customer, description, amount, base, igv)
  values (c.id, p_charge_id, c.tenant_id, c.account_id, c.product, c.live, dtype, cust,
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
                            'kind', c.kind, 'plan', c.plan, 'service_order_id', c.service_order_id, 'period_start', c.period_start, 'period_end', c.period_end, 'amount', c.amount, 'live', c.live);
end;
$$;
revoke execute on function public.billing_charge_paid(bigint, text, numeric, uuid, text) from public, anon, authenticated;
grant execute on function public.billing_charge_paid(bigint, text, numeric, uuid, text) to service_role;
