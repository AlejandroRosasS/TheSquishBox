-- Pago adelantado de citas (fase 5 de tiendas físicas y citas). Todas las marcas.
--
-- Cada tipo de cita de una agenda puede pedir un adelanto (agendas.types[].deposit, en soles).
-- Al reservar un tipo con adelanto, la cita queda «por confirmar» con el pago pendiente y su pedido R- lleva
-- total = adelanto. El cliente paga en su link /cita/<token>: con tarjeta (Culqi de la marca) o con Yape (manual).
-- Cuando el pedido queda pagado (Culqi o «Marcar pago recibido» del equipo), la cita se confirma sola si la agenda
-- confirma automáticamente. Tarjeta: la hora queda separada 30 minutos; si no se paga, se libera sola.
--
-- Correr UNA vez en Supabase › SQL Editor (después de 0033). Seguro antes del merge: las citas sin adelanto siguen igual.

begin;

alter table public.appointments add column if not exists deposit numeric(10,2) not null default 0;
alter table public.appointments add column if not exists pay_status text not null default 'none';
alter table public.appointments add column if not exists pay_method text;
alter table public.appointments add column if not exists pay_deadline timestamptz;
alter table public.appointments drop constraint if exists appointments_pay_status_check;
alter table public.appointments add constraint appointments_pay_status_check check (pay_status in ('none','pending','paid','refunded'));
create index if not exists appointments_pay_pending on public.appointments (pay_deadline) where pay_status = 'pending';

-- ───────── Público: horas ocupadas (una hora separada con tarjeta y sin pagar a tiempo ya no ocupa) ─────────
create or replace function public.agenda_busy(tenant_slug text, p_agenda uuid, p_from timestamptz, p_to timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz) language sql stable security definer set search_path = public as $$
  select ap.starts_at, ap.ends_at
  from public.appointments ap
  join public.agendas a on a.id = ap.agenda_id
  join public.tenants t on t.id = a.tenant_id
  where t.slug = tenant_slug and a.id = p_agenda and a.active
    and ap.status in ('pending','confirmed')
    and not (ap.pay_status = 'pending' and ap.pay_deadline is not null and ap.pay_deadline < now())
    and ap.ends_at > p_from and ap.starts_at < least(p_to, p_from + interval '400 days')
  order by ap.starts_at;
$$;

-- ───────── Reservar (público) ─────────
-- p: { agenda_id, type_id, starts_at (ISO), customer: {name, phone, email}, note, product?: {id, name}, consent: {data, marketing, at},
--      pay_method?: 'yape' | 'tarjeta' (solo si el tipo de cita pide adelanto) }
-- Con adelanto (types[].deposit > 0) la cita queda «por confirmar» y el pedido R- con total = adelanto y pago pendiente.
-- Tarjeta: la hora queda separada 30 minutos; si no se paga, se libera sola. Yape: queda separada hasta que el equipo decida.
create or replace function public.book_appointment(tenant_slug text, p jsonb)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  t public.tenants;
  a public.agendas;
  ty jsonb;
  mins integer;
  st timestamptz;
  en timestamptz;
  lima timestamp;
  day_key text;
  tod integer;
  ok boolean := false;
  r jsonb;
  f integer;
  e integer;
  cap integer;
  used integer;
  num integer;
  new_order uuid;
  new_id uuid;
  tok text;
  status text;
  dep numeric(10,2);
  pm text;
  deadline timestamptz;
  c jsonb := coalesce(p->'customer', '{}');
  nm text := btrim(coalesce(c->>'name', ''));
  ph text := regexp_replace(coalesce(c->>'phone', ''), '\D', '', 'g');
  em text := btrim(coalesce(c->>'email', ''));
begin
  select * into t from public.tenants where slug = tenant_slug;
  if t.id is null then raise exception 'Marca no encontrada'; end if;
  if length(nm) < 3 then raise exception 'Escribe tu nombre'; end if;
  if length(ph) <> 9 then raise exception 'Escribe un celular de 9 dígitos'; end if;
  if em !~ '^\S+@\S+\.\S+$' then raise exception 'Escribe un correo válido'; end if;
  if coalesce((p->'consent'->>'data')::boolean, false) is not true then raise exception 'Falta tu autorización para usar tus datos'; end if;

  -- Bloquea la agenda: dos reservas a la vez se atienden una detrás de otra (sin choques).
  select * into a from public.agendas where id = (p->>'agenda_id')::uuid and tenant_id = t.id and active for update;
  if a.id is null then raise exception 'Agenda no disponible'; end if;

  select x into ty from jsonb_array_elements(a.types) x where x->>'id' = p->>'type_id' limit 1;
  if ty is null then raise exception 'Tipo de cita no disponible'; end if;
  mins := (ty->>'minutes')::integer;
  if mins is null or mins < 5 or mins > 480 then raise exception 'Tipo de cita no disponible'; end if;

  st := (p->>'starts_at')::timestamptz;
  en := st + make_interval(mins => mins);
  if st < now() + make_interval(hours => a.notice_hours) then raise exception 'Esa hora ya no está disponible'; end if;
  if st > now() + make_interval(days => a.days_ahead) then raise exception 'Esa fecha todavía no está abierta'; end if;

  -- Dentro del horario de la agenda (hora de Lima) y alineada a los turnos.
  lima := st at time zone 'America/Lima';
  day_key := (array['sun','mon','tue','wed','thu','fri','sat'])[extract(dow from lima)::integer + 1];
  tod := extract(hour from lima)::integer * 60 + extract(minute from lima)::integer;
  if exists (select 1 from jsonb_array_elements(a.closures) cl where cl->>'date' = to_char(lima, 'YYYY-MM-DD')) then
    raise exception 'Ese día no hay atención';
  end if;
  for r in select * from jsonb_array_elements(coalesce(a.hours->day_key, '[]')) loop
    f := split_part(r->>'from', ':', 1)::integer * 60 + split_part(r->>'from', ':', 2)::integer;
    e := split_part(r->>'to', ':', 1)::integer * 60 + split_part(r->>'to', ':', 2)::integer;
    if tod >= f and tod + mins <= e and (tod - f) % a.slot_step = 0 then ok := true; end if;
  end loop;
  if not ok then raise exception 'Esa hora está fuera del horario'; end if;

  if exists (
    select 1 from public.appointments ap
    where ap.agenda_id = a.id and ap.status in ('pending','confirmed')
      and not (ap.pay_status = 'pending' and ap.pay_deadline is not null and ap.pay_deadline < now())
      and ap.starts_at < en + make_interval(mins => a.buffer_min)
      and ap.ends_at + make_interval(mins => a.buffer_min) > st
  ) then
    raise exception 'Esa hora se acaba de ocupar';
  end if;

  cap := public.appointments_cap(t.id);
  if cap is not null then
    -- (con alias: «status» también es una variable de esta función; en 0033 chocaba y fallaba en el plan Free)
    select count(*) into used from public.appointments x
      where x.tenant_id = t.id and x.status <> 'cancelled'
        and x.created_at >= date_trunc('month', now() at time zone 'America/Lima') at time zone 'America/Lima';
    if used >= cap then raise exception 'Por ahora no hay más citas disponibles este mes. Escríbenos por WhatsApp'; end if;
  end if;

  dep := round(coalesce(nullif(ty->>'deposit', '')::numeric, 0), 2);
  if dep < 0 or dep > 100000 then dep := 0; end if;
  pm := case when p->>'pay_method' = 'tarjeta' then 'tarjeta' else 'yape' end;
  deadline := case when dep > 0 and pm = 'tarjeta' then least(now() + interval '30 minutes', st) end;
  status := case when dep > 0 then 'pending' when a.auto_confirm then 'confirmed' else 'pending' end;
  update public.tenants set order_seq = order_seq + 1 where id = t.id returning order_seq into num;
  insert into public.orders (tenant_id, number, kind, customer, delivery, party, payment_method, subtotal, total)
  values (t.id, num, 'party',
    jsonb_build_object('name', nm, 'phone', btrim(coalesce(c->>'phone', '')), 'email', em),
    jsonb_build_object('date', to_char(lima, 'YYYY-MM-DD')),
    jsonb_build_object(
      'kind', 'appointment',
      'agenda', jsonb_build_object('id', a.id, 'name', a.name, 'modality', a.modality, 'localId', a.local_id),
      'type', jsonb_build_object('id', ty->>'id', 'name', ty->>'name', 'minutes', mins),
      'startsAt', st, 'endsAt', en, 'status', status,
      'product', p->'product', 'idea', left(coalesce(p->>'note', ''), 1500), 'refs', '[]'::jsonb,
      'consent', p->'consent', 'deposit', dep),
    case when dep > 0 then pm end, dep, dep)
  returning id into new_order;
  insert into public.appointments (tenant_id, agenda_id, order_id, type_id, type_name, minutes, starts_at, ends_at, status, customer, product, note, consent,
    deposit, pay_status, pay_method, pay_deadline)
  values (t.id, a.id, new_order, ty->>'id', coalesce(ty->>'name', ''), mins, st, en, status,
    jsonb_build_object('name', nm, 'phone', btrim(coalesce(c->>'phone', '')), 'email', em),
    p->'product', left(coalesce(p->>'note', ''), 1500), p->'consent',
    dep, case when dep > 0 then 'pending' else 'none' end, case when dep > 0 then pm end, deadline)
  returning id, token into new_id, tok;
  insert into public.order_events (tenant_id, order_id, kind, text)
  values (t.id, new_order, 'created', case when dep > 0 then 'Cita reservada desde la tienda: falta el adelanto de S/ ' || to_char(dep, 'FM999990.00') || case when pm = 'tarjeta' then ' (tarjeta)' else ' (Yape)' end
      when status = 'confirmed' then 'Cita reservada y confirmada desde la tienda' else 'Cita reservada desde la tienda (por confirmar)' end);

  return jsonb_build_object('number', num, 'token', tok, 'status', status, 'startsAt', st, 'endsAt', en, 'deposit', dep, 'payMethod', case when dep > 0 then pm end);
end $$;

-- ───────── Público: ver y cancelar una cita con su link (token) ─────────
create or replace function public.appointment_by_token(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'number', o.number, 'status', ap.status, 'startsAt', ap.starts_at, 'endsAt', ap.ends_at,
    'typeName', ap.type_name, 'minutes', ap.minutes, 'name', split_part(ap.customer->>'name', ' ', 1),
    'agenda', jsonb_build_object('id', a.id, 'name', a.name, 'modality', a.modality, 'localId', a.local_id),
    'videoLink', case when ap.status = 'confirmed' then nullif(a.video_link, '') end,
    'product', ap.product, 'tenant', t.slug,
    'pay', case when ap.deposit > 0 then jsonb_build_object(
      'deposit', ap.deposit, 'status', ap.pay_status, 'method', ap.pay_method, 'deadline', ap.pay_deadline, 'orderId', ap.order_id,
      'expired', ap.pay_status = 'pending' and ap.pay_deadline is not null and ap.pay_deadline < now(),
      -- Para la ventana de Culqi (solo mientras falta pagar; el link solo lo tiene el cliente).
      'payer', case when ap.pay_status = 'pending' then jsonb_build_object('name', ap.customer->>'name', 'email', ap.customer->>'email') end) end)
  from public.appointments ap
  join public.agendas a on a.id = ap.agenda_id
  join public.tenants t on t.id = ap.tenant_id
  left join public.orders o on o.id = ap.order_id
  where ap.token = p_token and length(p_token) >= 24;
$$;

-- ───────── Pago del pedido de una cita → la cita ─────────
-- Corre cuando cambia orders.payment_status (cobro de Culqi o «Marcar pago recibido» en Pedidos).
create or replace function public.appointment_order_paid()
returns trigger language plpgsql security definer set search_path = public as $$
declare ap public.appointments; auto boolean;
begin
  if new.kind <> 'party' or coalesce(new.party->>'kind', '') <> 'appointment' then return new; end if;
  select * into ap from public.appointments where order_id = new.id for update;
  if ap.id is null or ap.deposit <= 0 then return new; end if;
  if new.payment_status = 'paid' and ap.pay_status <> 'paid' then
    select a.auto_confirm into auto from public.agendas a where a.id = ap.agenda_id;
    update public.appointments
      set pay_status = 'paid', pay_method = coalesce(new.payment_method, ap.pay_method), pay_deadline = null, updated_at = now(),
          status = case when ap.status = 'pending' and coalesce(auto, false) then 'confirmed' else ap.status end
      where id = ap.id;
    if ap.status = 'pending' and coalesce(auto, false) then
      new.status := 'accepted';
      new.party := jsonb_set(coalesce(new.party, '{}'), '{status}', '"confirmed"');
    end if;
  elsif new.payment_status = 'refunded' and ap.pay_status <> 'refunded' then
    update public.appointments set pay_status = 'refunded', updated_at = now() where id = ap.id;
  elsif new.payment_status = 'pending' and ap.pay_status = 'paid' then
    -- El equipo deshizo «pago recibido».
    update public.appointments set pay_status = 'pending', updated_at = now() where id = ap.id;
  end if;
  return new;
end $$;

drop trigger if exists orders_appointment_paid on public.orders;
create trigger orders_appointment_paid before update of payment_status on public.orders
  for each row when (old.payment_status is distinct from new.payment_status)
  execute function public.appointment_order_paid();

-- ───────── Libera las horas separadas con tarjeta que no se pagaron a tiempo (lo llama el cron) ─────────
create or replace function public.expire_unpaid_appointments()
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  for r in
    select id, tenant_id, order_id from public.appointments
    where pay_status = 'pending' and pay_deadline is not null and pay_deadline < now() - interval '5 minutes'
      and status in ('pending','confirmed')
    for update skip locked
  loop
    update public.appointments set status = 'cancelled', cancelled_by = 'sistema', updated_at = now() where id = r.id;
    if r.order_id is not null then
      update public.orders set status = 'cancelled', party = jsonb_set(coalesce(party, '{}'), '{status}', '"cancelled"')
        where id = r.order_id and payment_status <> 'paid';
      insert into public.order_events (tenant_id, order_id, kind, text)
        values (r.tenant_id, r.order_id, 'note', 'Cita liberada: el adelanto con tarjeta no se pagó en 30 minutos');
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;

revoke all on function public.agenda_busy(text, uuid, timestamptz, timestamptz) from public;
revoke all on function public.book_appointment(text, jsonb) from public;
revoke all on function public.appointment_by_token(text) from public;
revoke all on function public.appointment_order_paid() from public, anon, authenticated;
revoke all on function public.expire_unpaid_appointments() from public, anon, authenticated;
grant execute on function public.agenda_busy(text, uuid, timestamptz, timestamptz) to anon, authenticated;
grant execute on function public.book_appointment(text, jsonb) to anon, authenticated;
grant execute on function public.appointment_by_token(text) to anon, authenticated;
grant execute on function public.expire_unpaid_appointments() to service_role;

commit;
