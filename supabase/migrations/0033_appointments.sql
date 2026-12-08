-- Agendas y citas (fase 4 de tiendas físicas y citas). Todas las marcas.
--
-- agendas: horarios de reserva de la marca, en un local (Admin › Tiendas físicas) o virtuales
--   (videollamada o llamada). Cada una con sus tipos de cita (nombre y duración).
-- appointments: cada cita reservada. También crea su fila en orders (kind 'party', party.kind 'appointment',
--   código R-0001), así entra a Pedidos y avisa al equipo por los canales de siempre.
--
-- El público NO lee las tablas: usa public_agendas (sin el link de videollamada), agenda_busy (solo horas
-- ocupadas, sin datos de nadie) y book_appointment, que revisa el cupo y guarda en un solo paso
-- (dos personas no pueden tomar la misma hora). Hora de Lima (UTC−5, sin cambio de hora).
--
-- Correr UNA vez en Supabase › SQL Editor. Es seguro antes del merge: solo agrega tablas y funciones.

begin;

create table if not exists public.agendas (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null,
  description text not null default '',
  local_id text,                                     -- id del local (tenant.locales); null = agenda virtual
  modality text not null default 'presencial' check (modality in ('presencial','video','llamada')),
  video_link text not null default '',               -- privado: solo sale en la confirmación de la cita
  hours jsonb not null default '{}',                 -- { mon: [{from:"09:00", to:"18:00"}], … }
  closures jsonb not null default '[]',              -- [{ date: "2026-12-25", note: "Navidad" }]
  types jsonb not null default '[]',                 -- [{ id, name, minutes, price?, description? }]
  slot_step integer not null default 30 check (slot_step between 5 and 240),
  buffer_min integer not null default 0 check (buffer_min between 0 and 120),
  notice_hours integer not null default 12 check (notice_hours between 0 and 336),
  days_ahead integer not null default 60 check (days_ahead between 1 and 365),
  auto_confirm boolean not null default true,
  active boolean not null default true,
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists agendas_tenant on public.agendas (tenant_id, position);

create table if not exists public.appointments (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  agenda_id uuid not null references public.agendas(id) on delete restrict,
  order_id uuid references public.orders(id) on delete set null,
  token text not null unique default replace(gen_random_uuid()::text, '-', ''),
  type_id text not null default '',
  type_name text not null default '',
  minutes integer not null,
  starts_at timestamptz not null,
  ends_at timestamptz not null,
  status text not null default 'pending' check (status in ('pending','confirmed','cancelled','done','no_show')),
  customer jsonb not null default '{}',              -- nombre, celular, correo
  product jsonb,                                     -- { id, name } si se reservó desde un producto
  note text not null default '',
  consent jsonb,                                     -- { data: true, marketing: bool, at }
  cancelled_by text,                                 -- 'cliente' | 'equipo'
  booked_email_at timestamptz,                       -- correo «recibimos tu reserva»
  confirmed_email_at timestamptz,                    -- correo «tu cita está confirmada»
  reminder_email_at timestamptz,                     -- recordatorio del día anterior
  cancel_email_at timestamptz,                       -- aviso de cancelación (si la cancela el equipo)
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists appointments_agenda on public.appointments (agenda_id, starts_at);
create index if not exists appointments_tenant on public.appointments (tenant_id, starts_at);

alter table public.agendas enable row level security;
alter table public.appointments enable row level security;

drop policy if exists "agendas: equipo" on public.agendas;
create policy "agendas: equipo" on public.agendas for all
  using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
drop policy if exists "agendas: plataforma ve" on public.agendas;
create policy "agendas: plataforma ve" on public.agendas for select using (public.is_platform_admin());

drop policy if exists "citas: equipo ve" on public.appointments;
create policy "citas: equipo ve" on public.appointments for select using (public.is_member(tenant_id));
drop policy if exists "citas: equipo cambia" on public.appointments;
create policy "citas: equipo cambia" on public.appointments for update
  using (public.is_member(tenant_id)) with check (public.is_member(tenant_id));
drop policy if exists "citas: plataforma ve" on public.appointments;
create policy "citas: plataforma ve" on public.appointments for select using (public.is_platform_admin());

-- ───────── Público: agendas activas (sin el link de videollamada) ─────────
create or replace function public.public_agendas(tenant_slug text)
returns jsonb language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'name', a.name, 'description', a.description, 'localId', a.local_id, 'modality', a.modality,
    'hours', a.hours, 'closures', a.closures, 'types', a.types, 'slotStep', a.slot_step, 'bufferMin', a.buffer_min,
    'noticeHours', a.notice_hours, 'daysAhead', a.days_ahead, 'autoConfirm', a.auto_confirm
  ) order by a.position, a.created_at), '[]'::jsonb)
  from public.agendas a join public.tenants t on t.id = a.tenant_id
  where t.slug = tenant_slug and a.active;
$$;

-- ───────── Público: horas ocupadas de una agenda (sin datos de nadie) ─────────
create or replace function public.agenda_busy(tenant_slug text, p_agenda uuid, p_from timestamptz, p_to timestamptz)
returns table (starts_at timestamptz, ends_at timestamptz) language sql stable security definer set search_path = public as $$
  select ap.starts_at, ap.ends_at
  from public.appointments ap
  join public.agendas a on a.id = ap.agenda_id
  join public.tenants t on t.id = a.tenant_id
  where t.slug = tenant_slug and a.id = p_agenda and a.active
    and ap.status in ('pending','confirmed')
    and ap.ends_at > p_from and ap.starts_at < least(p_to, p_from + interval '400 days')
  order by ap.starts_at;
$$;

-- ───────── Tope de citas del mes según el plan (null = sin límite) ─────────
create or replace function public.appointments_cap(tid uuid)
returns integer language plpgsql stable security definer set search_path = public as $$
declare plan text; comped boolean; lim jsonb;
begin
  select coalesce(ta.plan, 'free'), coalesce(ta.comped, false) into plan, comped from public.tenant_accounts ta where ta.tenant_id = tid;
  plan := coalesce(plan, 'free');
  select value -> plan into lim from public.platform_settings where key = 'plans';
  if lim is not null and lim ? 'appointments' then
    return nullif(lim ->> 'appointments', '')::integer;
  end if;
  return case when plan = 'free' and not coalesce(comped, false) then 10 else null end;
exception when undefined_table or undefined_column then
  return null;
end $$;

-- ───────── Reservar (público) ─────────
-- p: { agenda_id, type_id, starts_at (ISO), customer: {name, phone, email}, note, product?: {id, name}, consent: {data, marketing, at} }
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
      and ap.starts_at < en + make_interval(mins => a.buffer_min)
      and ap.ends_at + make_interval(mins => a.buffer_min) > st
  ) then
    raise exception 'Esa hora se acaba de ocupar';
  end if;

  cap := public.appointments_cap(t.id);
  if cap is not null then
    select count(*) into used from public.appointments
      where tenant_id = t.id and status <> 'cancelled'
        and created_at >= date_trunc('month', now() at time zone 'America/Lima') at time zone 'America/Lima';
    if used >= cap then raise exception 'Por ahora no hay más citas disponibles este mes. Escríbenos por WhatsApp'; end if;
  end if;

  status := case when a.auto_confirm then 'confirmed' else 'pending' end;
  update public.tenants set order_seq = order_seq + 1 where id = t.id returning order_seq into num;
  insert into public.orders (tenant_id, number, kind, customer, delivery, party)
  values (t.id, num, 'party',
    jsonb_build_object('name', nm, 'phone', btrim(coalesce(c->>'phone', '')), 'email', em),
    jsonb_build_object('date', to_char(lima, 'YYYY-MM-DD')),
    jsonb_build_object(
      'kind', 'appointment',
      'agenda', jsonb_build_object('id', a.id, 'name', a.name, 'modality', a.modality, 'localId', a.local_id),
      'type', jsonb_build_object('id', ty->>'id', 'name', ty->>'name', 'minutes', mins),
      'startsAt', st, 'endsAt', en, 'status', status,
      'product', p->'product', 'idea', left(coalesce(p->>'note', ''), 1500), 'refs', '[]'::jsonb,
      'consent', p->'consent'))
  returning id into new_order;
  insert into public.appointments (tenant_id, agenda_id, order_id, type_id, type_name, minutes, starts_at, ends_at, status, customer, product, note, consent)
  values (t.id, a.id, new_order, ty->>'id', coalesce(ty->>'name', ''), mins, st, en, status,
    jsonb_build_object('name', nm, 'phone', btrim(coalesce(c->>'phone', '')), 'email', em),
    p->'product', left(coalesce(p->>'note', ''), 1500), p->'consent')
  returning id, token into new_id, tok;
  insert into public.order_events (tenant_id, order_id, kind, text)
  values (t.id, new_order, 'created', case when status = 'confirmed' then 'Cita reservada y confirmada desde la tienda' else 'Cita reservada desde la tienda (por confirmar)' end);

  return jsonb_build_object('number', num, 'token', tok, 'status', status, 'startsAt', st, 'endsAt', en);
end $$;

-- ───────── Público: ver y cancelar una cita con su link (token) ─────────
create or replace function public.appointment_by_token(p_token text)
returns jsonb language sql stable security definer set search_path = public as $$
  select jsonb_build_object(
    'number', o.number, 'status', ap.status, 'startsAt', ap.starts_at, 'endsAt', ap.ends_at,
    'typeName', ap.type_name, 'minutes', ap.minutes, 'name', split_part(ap.customer->>'name', ' ', 1),
    'agenda', jsonb_build_object('id', a.id, 'name', a.name, 'modality', a.modality, 'localId', a.local_id),
    'videoLink', case when ap.status = 'confirmed' then nullif(a.video_link, '') end,
    'product', ap.product, 'tenant', t.slug)
  from public.appointments ap
  join public.agendas a on a.id = ap.agenda_id
  join public.tenants t on t.id = ap.tenant_id
  left join public.orders o on o.id = ap.order_id
  where ap.token = p_token and length(p_token) >= 24;
$$;

create or replace function public.cancel_appointment_by_token(p_token text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare ap public.appointments;
begin
  select * into ap from public.appointments where token = p_token and length(p_token) >= 24 for update;
  if ap.id is null then raise exception 'Cita no encontrada'; end if;
  if ap.status not in ('pending','confirmed') then raise exception 'Esta cita ya no se puede cancelar'; end if;
  if ap.starts_at <= now() then raise exception 'La cita ya pasó'; end if;
  update public.appointments set status = 'cancelled', cancelled_by = 'cliente', updated_at = now() where id = ap.id;
  if ap.order_id is not null then
    update public.orders set status = 'cancelled', party = jsonb_set(coalesce(party, '{}'), '{status}', '"cancelled"') where id = ap.order_id;
    insert into public.order_events (tenant_id, order_id, kind, text) values (ap.tenant_id, ap.order_id, 'note', 'El cliente canceló la cita desde su link');
  end if;
  return jsonb_build_object('ok', true);
end $$;

revoke all on function public.public_agendas(text) from public;
revoke all on function public.agenda_busy(text, uuid, timestamptz, timestamptz) from public;
revoke all on function public.book_appointment(text, jsonb) from public;
revoke all on function public.appointment_by_token(text) from public;
revoke all on function public.cancel_appointment_by_token(text) from public;
revoke all on function public.appointments_cap(uuid) from public, anon, authenticated;
grant execute on function public.public_agendas(text) to anon, authenticated;
grant execute on function public.agenda_busy(text, uuid, timestamptz, timestamptz) to anon, authenticated;
grant execute on function public.book_appointment(text, jsonb) to anon, authenticated;
grant execute on function public.appointment_by_token(text) to anon, authenticated;
grant execute on function public.cancel_appointment_by_token(text) to anon, authenticated;

commit;
