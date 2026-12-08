-- 0035 · Comprobantes SUNAT de los planes · fase 1: emisión MANUAL en SUNAT SOL con aviso desde Shopin.
--
-- Solo los cobros de planes que hace Shopin (cuenta Culqi de la empresa, un único RUC emisor).
-- Nunca las ventas de las tiendas.
--
-- · billing_charges: cada intento se guarda ANTES de llamar a Culqi (status 'processing') y su id viaja
--   en la metadata del cargo. Si Culqi no responde, el intento queda «incierto» y no se vuelve a cobrar
--   hasta revisarlo. Un chr_ de Culqi = una sola fila (índice único).
-- · billing_invoices: un comprobante por cobro pagado (único por chr_). Guarda una FOTO de los datos del
--   receptor y del monto: si la marca edita su perfil después, el comprobante pendiente no cambia.
--   Estados: pending → manual (tomado para emitir en SOL) | auto (fase 2) → issued. 'skipped' = no se emite.
-- · Reserva atómica: billing_invoice_claim() cambia de pending a manual/auto en un solo UPDATE.
--   Solo quien consigue el cambio puede seguir. Liberar exige confirmar que NO se emitió.
-- · Numeración: único por (RUC emisor, tipo, serie, correlativo).
-- · platform_admins.role 'accountant' (contador): solo ve Shopin › Comprobantes.
-- Se puede correr más de una vez.

-- ─── Contador ───
alter table public.platform_admins drop constraint if exists platform_admins_role_check;
alter table public.platform_admins add constraint platform_admins_role_check check (role in ('owner', 'support', 'accountant'));
-- El contador no ve datos de marcas por las políticas de lectura (solo entra a Comprobantes por el servidor).
create or replace function public.is_platform_admin()
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.platform_admins a where a.user_id = auth.uid() and a.role in ('owner', 'support'));
$$;

-- ─── Datos del comprobante en el perfil de cobro de la marca ───
alter table public.billing_profiles add column if not exists receipt_type text not null default 'boleta';
alter table public.billing_profiles add column if not exists receipt_doc_type text;  -- catálogo 06 SUNAT: 6 RUC, 1 DNI, 4 CE, 7 pasaporte
alter table public.billing_profiles add column if not exists receipt_doc text;
alter table public.billing_profiles add column if not exists receipt_name text;
alter table public.billing_profiles add column if not exists receipt_address text;
alter table public.billing_profiles drop constraint if exists billing_profiles_receipt_type_check;
alter table public.billing_profiles add constraint billing_profiles_receipt_type_check check (receipt_type in ('boleta', 'factura'));
-- Quien ya había dejado RUC en el pop-up de pago quería factura.
update public.billing_profiles
   set receipt_type = 'factura', receipt_doc_type = '6', receipt_doc = ruc, receipt_name = coalesce(receipt_name, business_name)
 where ruc ~ '^\d{11}$' and receipt_doc is null;

-- ─── Intentos de cobro ───
alter table public.billing_charges drop constraint if exists billing_charges_status_check;
alter table public.billing_charges add constraint billing_charges_status_check check (status in ('processing', 'paid', 'failed', 'void'));
alter table public.billing_charges add column if not exists resolved_by uuid references auth.users(id) on delete set null;
alter table public.billing_charges add column if not exists resolved_note text;
-- Un cargo de Culqi, una fila.
create unique index if not exists billing_charges_charge_id on public.billing_charges (charge_id) where charge_id is not null;
-- Un solo intento abierto por marca: mientras haya uno incierto no se cobra de nuevo.
create unique index if not exists billing_charges_one_open on public.billing_charges (tenant_id) where status = 'processing';

-- ─── Comprobantes ───
create table if not exists public.billing_invoices (
  id bigint generated always as identity primary key,
  charge_row_id bigint not null unique references public.billing_charges(id) on delete restrict,
  charge_id text not null unique,                 -- chr_… de Culqi (ID canónico del cobro)
  tenant_id uuid not null references public.tenants(id) on delete restrict,
  live boolean not null default false,            -- false = cobro de prueba: NO se emite en SOL
  paid_at timestamptz not null default now(),
  doc_type text not null check (doc_type in ('factura', 'boleta')),  -- lo que pidió la marca al pagar
  customer jsonb not null,                        -- foto: {docType, doc, name, address, email}
  description text not null,
  amount numeric(10,2) not null,                  -- total con IGV
  base numeric(10,2) not null,                    -- valor de venta (sin IGV)
  igv numeric(10,2) not null,
  currency text not null default 'PEN',
  status text not null default 'pending' check (status in ('pending', 'manual', 'auto', 'issued', 'skipped')),
  channel text check (channel in ('sol', 'auto')),
  claimed_by uuid references auth.users(id) on delete set null,
  claimed_at timestamptz,
  -- Resultado (lo registra el contador con lo que le dio SOL, o la fase 2):
  issuer_ruc text,
  issued_type text check (issued_type in ('factura', 'boleta')),
  series text,
  number integer check (number between 1 and 99999999),
  issued_on date,
  issued_by uuid references auth.users(id) on delete set null,
  issued_at timestamptz,
  skip_reason text,
  -- Aviso por correo al contador:
  notice_status text not null default 'pending' check (notice_status in ('pending', 'sending', 'sent', 'failed')),
  notice_attempts integer not null default 0,
  notice_error text,
  notice_at timestamptz,
  created_at timestamptz not null default now(),
  constraint billing_invoices_issued_complete check (status <> 'issued' or (issuer_ruc is not null and issued_type is not null and series is not null and number is not null and issued_on is not null))
);
create index if not exists billing_invoices_status on public.billing_invoices (status, created_at desc);
create index if not exists billing_invoices_tenant on public.billing_invoices (tenant_id, created_at desc);
-- Sin colisión de numeración: un número por RUC, tipo y serie.
create unique index if not exists billing_invoices_number on public.billing_invoices (issuer_ruc, issued_type, series, number) where series is not null;
alter table public.billing_invoices enable row level security;
drop policy if exists "comprobantes: equipo ve" on public.billing_invoices;
create policy "comprobantes: equipo ve" on public.billing_invoices for select using (public.is_member(tenant_id));
revoke insert, update, delete on public.billing_invoices from anon, authenticated;

create table if not exists public.billing_invoice_events (
  id bigint generated always as identity primary key,
  invoice_id bigint not null references public.billing_invoices(id) on delete cascade,
  actor uuid references auth.users(id) on delete set null,
  action text not null,
  detail jsonb not null default '{}'::jsonb,
  at timestamptz not null default now()
);
create index if not exists billing_invoice_events_inv on public.billing_invoice_events (invoice_id, at);
alter table public.billing_invoice_events enable row level security;
revoke all on public.billing_invoice_events from anon, authenticated;

insert into public.platform_settings (key, value) values ('invoicing', '{
  "issuerRuc": "", "issuerName": "", "accountantEmails": [], "autoSeries": {"factura": "", "boleta": ""}
}'::jsonb) on conflict (key) do nothing;

-- ─── Cobro confirmado → fila pagada + comprobante pendiente (idempotente) ───
-- La llaman todas las vías que confirman un cobro (respuesta de Culqi, webhook, revisión manual).
-- La fila del intento se bloquea (FOR UPDATE): dos avisos a la vez del mismo cobro terminan en un solo comprobante.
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
          format('Suscripción Shopin · Plan %s · del %s al %s', initcap(c.plan), to_char(c.period_start, 'DD/MM/YYYY'), to_char(c.period_end, 'DD/MM/YYYY')),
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
                            'kind', c.kind, 'plan', c.plan, 'period_start', c.period_start, 'period_end', c.period_end, 'amount', c.amount, 'live', c.live);
end;
$$;

-- ─── Reserva atómica: pending → manual (SOL) o auto (fase 2). Devuelve true solo a quien la consigue. ───
create or replace function public.billing_invoice_claim(p_id bigint, p_actor uuid, p_channel text)
returns boolean language plpgsql security definer set search_path = public as $$
declare ok bigint;
begin
  if p_channel not in ('sol', 'auto') then raise exception 'canal inválido'; end if;
  update public.billing_invoices
     set status = case when p_channel = 'sol' then 'manual' else 'auto' end,
         channel = p_channel, claimed_by = p_actor, claimed_at = now()
   where id = p_id and status = 'pending'
  returning id into ok;
  if ok is null then return false; end if;
  insert into public.billing_invoice_events (invoice_id, actor, action, detail) values (p_id, p_actor, 'claimed', jsonb_build_object('channel', p_channel));
  return true;
end;
$$;

-- ─── El contador registra lo que emitió en SOL (solo si el caso está tomado para SOL). ───
create or replace function public.billing_invoice_issue(p_id bigint, p_actor uuid, p_issuer_ruc text, p_type text, p_series text, p_number integer, p_issued_on date)
returns text language plpgsql security definer set search_path = public as $$
declare ok bigint;
begin
  update public.billing_invoices
     set status = 'issued', issuer_ruc = p_issuer_ruc, issued_type = p_type, series = upper(p_series), number = p_number,
         issued_on = p_issued_on, issued_by = p_actor, issued_at = now()
   where id = p_id and status = 'manual' and channel = 'sol'
  returning id into ok;
  if ok is null then return 'not_claimed'; end if;
  insert into public.billing_invoice_events (invoice_id, actor, action, detail)
  values (p_id, p_actor, 'issued', jsonb_build_object('type', p_type, 'series', upper(p_series), 'number', p_number, 'issued_on', p_issued_on));
  return 'ok';
exception when unique_violation then
  return 'duplicate_number';
end;
$$;

-- ─── Liberar una reserva manual: solo después de verificar en SOL que NO se emitió. ───
create or replace function public.billing_invoice_release(p_id bigint, p_actor uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = public as $$
declare ok bigint;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'falta el motivo'; end if;
  update public.billing_invoices
     set status = 'pending', channel = null, claimed_by = null, claimed_at = null
   where id = p_id and status = 'manual'
  returning id into ok;
  if ok is null then return false; end if;
  insert into public.billing_invoice_events (invoice_id, actor, action, detail) values (p_id, p_actor, 'released', jsonb_build_object('reason', p_reason, 'checked_sol', true));
  return true;
end;
$$;

-- ─── No emitir (p. ej. cobro de prueba o devuelto). Solo desde pendiente. ───
create or replace function public.billing_invoice_skip(p_id bigint, p_actor uuid, p_reason text)
returns boolean language plpgsql security definer set search_path = public as $$
declare ok bigint;
begin
  if coalesce(trim(p_reason), '') = '' then raise exception 'falta el motivo'; end if;
  update public.billing_invoices set status = 'skipped', skip_reason = p_reason where id = p_id and status = 'pending' returning id into ok;
  if ok is null then return false; end if;
  insert into public.billing_invoice_events (invoice_id, actor, action, detail) values (p_id, p_actor, 'skipped', jsonb_build_object('reason', p_reason));
  return true;
end;
$$;

-- ─── Aviso al contador: toma el envío (un solo envío a la vez; si quedó colgado 10 min, se puede retomar). ───
create or replace function public.billing_invoice_notice_claim(p_id bigint)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.billing_invoices
     set notice_status = 'sending', notice_attempts = notice_attempts + 1, notice_at = now()
   where id = p_id
     and (notice_status in ('pending', 'failed') or (notice_status = 'sending' and notice_at < now() - interval '10 minutes'))
  returning notice_attempts into n;
  return n;  -- null = otro proceso lo está enviando o ya se envió
end;
$$;

revoke execute on function public.billing_charge_paid(bigint, text, numeric, uuid, text) from public, anon, authenticated;
revoke execute on function public.billing_invoice_claim(bigint, uuid, text) from public, anon, authenticated;
revoke execute on function public.billing_invoice_issue(bigint, uuid, text, text, text, integer, date) from public, anon, authenticated;
revoke execute on function public.billing_invoice_release(bigint, uuid, text) from public, anon, authenticated;
revoke execute on function public.billing_invoice_skip(bigint, uuid, text) from public, anon, authenticated;
revoke execute on function public.billing_invoice_notice_claim(bigint) from public, anon, authenticated;
grant execute on function public.billing_charge_paid(bigint, text, numeric, uuid, text) to service_role;
grant execute on function public.billing_invoice_claim(bigint, uuid, text) to service_role;
grant execute on function public.billing_invoice_issue(bigint, uuid, text, text, text, integer, date) to service_role;
grant execute on function public.billing_invoice_release(bigint, uuid, text) to service_role;
grant execute on function public.billing_invoice_skip(bigint, uuid, text) to service_role;
grant execute on function public.billing_invoice_notice_claim(bigint) to service_role;

-- ─── Ajustes › Suscripción: datos del comprobante y comprobante emitido por cobro ───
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
