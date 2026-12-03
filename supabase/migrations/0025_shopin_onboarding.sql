-- Alta de marcas desde Shopin (piezas 2 y 3 del plan «Alta de una marca nueva»).
-- Shopin llama a estas funciones con la clave secreta del servidor (service_role): nadie más puede ejecutarlas.
-- Correr una sola vez en Supabase › SQL Editor. Se puede volver a correr sin problema.

-- Dominio base de la marca (ej. «marca.com»): la demo vive en demo.<base> y la tienda en www.<base>.
alter table public.tenant_accounts add column if not exists base_domain text;
alter table public.tenant_accounts drop constraint if exists tenant_accounts_base_domain_check;
alter table public.tenant_accounts add constraint tenant_accounts_base_domain_check
  check (base_domain is null or base_domain ~ '^[a-z0-9-]+(\.[a-z0-9-]+)+$');

-- 1. Crear la marca con sus documentos publicados, su dueño y su ficha, todo o nada.
create or replace function public.shopin_create_brand(p_slug text, p_name text, p_base_domain text, p_docs jsonb, p_owner uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_kind text;
begin
  if p_slug !~ '^[a-z][a-z0-9-]{1,30}$' then raise exception 'Slug inválido: %', p_slug; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'Falta el nombre'; end if;
  if exists (select 1 from tenants where slug = p_slug) then raise exception 'Ya existe una marca con el slug %', p_slug; end if;

  insert into tenants (slug, name, domains) values (p_slug, trim(p_name), '{}') returning id into v_id;
  for v_kind in select jsonb_object_keys(p_docs) loop
    if v_kind not in ('tenant', 'storefront', 'seo', 'settings') then raise exception 'Documento no permitido: %', v_kind; end if;
    insert into site_docs (tenant_id, kind, stage, body, updated_by) values (v_id, v_kind, 'published', p_docs -> v_kind, p_owner);
  end loop;
  insert into tenant_members (tenant_id, user_id, role) values (v_id, p_owner, 'owner');
  insert into tenant_accounts (tenant_id, status, base_domain, updated_by) values (v_id, 'pilot', nullif(p_base_domain, ''), p_owner);
  return v_id;
end;
$$;

-- 2. Cron de avisos de la marca (cada minuto) con su secreto en Vault.
--    Nombres: job «alertas-<slug>», secreto «cron_secret_<slug>» (los mismos que ya usa Bloom).
--    p_secret null = mantiene el secreto guardado (sirve para mover el cron de demo a www).
create or replace function public.shopin_set_alert_cron(p_slug text, p_url text, p_secret text default null)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_secret_name text := 'cron_secret_' || p_slug;
  v_job text := 'alertas-' || p_slug;
  v_sid uuid;
begin
  if p_slug !~ '^[a-z][a-z0-9-]{1,30}$' then raise exception 'Slug inválido: %', p_slug; end if;
  if p_url !~ '^https://[a-z0-9.-]+/api/alerts/dispatch$' then raise exception 'URL inválida: %', p_url; end if;

  select id into v_sid from vault.secrets where name = v_secret_name;
  if p_secret is not null then
    if length(p_secret) < 32 then raise exception 'El secreto es muy corto'; end if;
    if v_sid is null then perform vault.create_secret(p_secret, v_secret_name);
    else perform vault.update_secret(v_sid, p_secret);
    end if;
  elsif v_sid is null then
    raise exception 'La marca no tiene secreto del cron todavía';
  end if;

  if exists (select 1 from cron.job where jobname = v_job) then perform cron.unschedule(v_job); end if;
  perform cron.schedule(v_job, '* * * * *', format($job$
  select net.http_get(
    url := %L,
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name = %L)),
    timeout_milliseconds := 55000
  );
$job$, p_url, v_secret_name));
  return v_job;
end;
$$;

-- 3. Crons de avisos existentes y su última corrida (para la lista de lanzamiento).
create or replace function public.shopin_alert_crons()
returns table (jobname text, url text, active boolean, last_status text, last_run timestamptz)
language sql security definer set search_path = public
as $$
  select j.jobname::text,
         substring(j.command from 'url := ''([^'']+)''') as url,
         j.active,
         r.status::text,
         r.end_time
  from cron.job j
  left join lateral (
    select d.status, d.end_time from cron.job_run_details d where d.jobid = j.jobid order by d.runid desc limit 1
  ) r on true
  where j.jobname like 'alertas%';
$$;

-- 4. Secreto del cron de una marca, para pegarlo en Vercel como CRON_SECRET.
create or replace function public.shopin_cron_secret(p_slug text)
returns text
language sql security definer set search_path = public
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret_' || p_slug;
$$;

-- 5. Borrar los pedidos de prueba y dejar la numeración en 0. Solo mientras la marca está en piloto
--    (antes de pasar a producción) y con 50 pedidos o menos. Sus eventos y avisos se borran solos (cascade).
create or replace function public.shopin_reset_test_orders(p_slug text)
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_status text;
  v_count integer;
begin
  select t.id, a.status into v_id, v_status from tenants t left join tenant_accounts a on a.tenant_id = t.id where t.slug = p_slug;
  if v_id is null then raise exception 'No existe la marca %', p_slug; end if;
  if coalesce(v_status, 'pilot') <> 'pilot' then raise exception 'Solo se borran pedidos de prueba antes de pasar a producción'; end if;
  select count(*) into v_count from orders where tenant_id = v_id;
  if v_count > 50 then raise exception 'Hay % pedidos: demasiados para ser de prueba', v_count; end if;
  delete from orders where tenant_id = v_id;
  update tenants set order_seq = 0 where id = v_id;
  return v_count;
end;
$$;

-- 6. Pasar a producción: dominio www en la marca, dominios, estado «activa» y cron de avisos apuntando a www.
create or replace function public.shopin_go_live(p_slug text)
returns text
language plpgsql security definer set search_path = public
as $$
declare
  v_id uuid;
  v_base text;
  v_www text;
begin
  select t.id, a.base_domain into v_id, v_base from tenants t join tenant_accounts a on a.tenant_id = t.id where t.slug = p_slug;
  if v_id is null then raise exception 'No existe la marca %', p_slug; end if;
  if v_base is null then raise exception 'La marca no tiene dominio base'; end if;
  v_www := 'www.' || v_base;

  update site_docs set body = jsonb_set(body, '{domain}', to_jsonb(v_www)), updated_at = now()
   where tenant_id = v_id and kind = 'tenant';
  update tenants set domains = array[v_www, v_base] where id = v_id;
  update tenant_accounts set status = 'active', launched_at = coalesce(launched_at, now()), updated_at = now() where tenant_id = v_id;
  if exists (select 1 from cron.job where jobname = 'alertas-' || p_slug) then
    perform public.shopin_set_alert_cron(p_slug, 'https://' || v_www || '/api/alerts/dispatch', null);
  end if;
  return v_www;
end;
$$;

revoke all on function public.shopin_create_brand(text, text, text, jsonb, uuid) from public, anon, authenticated;
revoke all on function public.shopin_set_alert_cron(text, text, text) from public, anon, authenticated;
revoke all on function public.shopin_alert_crons() from public, anon, authenticated;
revoke all on function public.shopin_cron_secret(text) from public, anon, authenticated;
revoke all on function public.shopin_reset_test_orders(text) from public, anon, authenticated;
revoke all on function public.shopin_go_live(text) from public, anon, authenticated;
grant execute on function public.shopin_create_brand(text, text, text, jsonb, uuid) to service_role;
grant execute on function public.shopin_set_alert_cron(text, text, text) to service_role;
grant execute on function public.shopin_alert_crons() to service_role;
grant execute on function public.shopin_cron_secret(text) to service_role;
grant execute on function public.shopin_reset_test_orders(text) to service_role;
grant execute on function public.shopin_go_live(text) to service_role;
