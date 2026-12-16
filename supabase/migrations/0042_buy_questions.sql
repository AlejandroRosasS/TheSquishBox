-- 0042 · Preguntas al comprar (p. ej. «¿Para niño o niña?»).
-- Cada producto puede pedir hasta 3 datos al agregarlo al carrito (products.extra.buyQuestions =
-- [{id, label, options[], required}]). La tienda manda las respuestas en p.items[].answers ({id: respuesta});
-- place_order las valida y las guarda en la línea del pedido como details [{q, a}] (con el texto de la pregunta).
-- Parte de 0020 (último place_order). Sin cambios de tablas. Se puede correr más de una vez.

create or replace function public.place_order(tenant_slug text, p jsonb)
returns table (order_id uuid, order_number integer, order_total numeric)
language plpgsql security definer set search_path = public as $$
declare
  t public.tenants;
  it jsonb;
  v record;
  cr record;
  q integer;
  rest integer;
  take integer;
  used uuid[];
  -- Unidades a precio de campaña ya tomadas en ESTE pedido: {"<campaign_id>/<variant_id>": n}
  taken jsonb := '{}';
  tk text;
  line jsonb;
  lines jsonb := '[]';
  sub numeric := 0;
  fee numeric;
  rates jsonb;
  num integer;
  new_id uuid;
  -- Preguntas al comprar (0042): pregunta, respuesta y respuestas de la línea.
  bq jsonb;
  ans text;
  det jsonb;
begin
  select * into t from public.tenants where slug = tenant_slug;
  if not found then raise exception 'Marca no encontrada'; end if;
  if jsonb_typeof(p->'items') <> 'array' or jsonb_array_length(p->'items') = 0 then
    raise exception 'El carrito está vacío';
  end if;

  for it in select * from jsonb_array_elements(p->'items') loop
    q := (it->>'qty')::int;
    if q is null or q < 1 or q > 50 then raise exception 'Cantidad inválida'; end if;
    select pv.id, pv.key, pv.label, pv.price, pv.stock, pr.name, pr.slug, pr.status,
           case when pr.extra->>'minQty' ~ '^[0-9]+$' then greatest(1, (pr.extra->>'minQty')::int) else 1 end as min_qty,
           pr.extra->'buyQuestions' as questions
      into v
      from public.product_variants pv join public.products pr on pr.id = pv.product_id
      where pv.id = (it->>'variant_id')::uuid and pv.tenant_id = t.id
      for update of pv;
    if not found or v.status <> 'published' then raise exception 'Producto no disponible'; end if;
    if q < v.min_qty then raise exception 'El pedido mínimo de % es de % unidades', v.name, v.min_qty; end if;
    if v.stock is not null then
      if v.stock < q then raise exception 'Sin stock suficiente de %', v.name; end if;
      update public.product_variants set stock = stock - q where id = v.id;
    end if;

    -- Preguntas al comprar (p. ej. «¿Para niño o niña?»): las obligatorias deben venir respondidas y, si la pregunta
    -- tiene opciones, la respuesta debe ser una de ellas. Se guardan con el texto de la pregunta, así el pedido no
    -- cambia si después la editan. Las respuestas que no corresponden a una pregunta se ignoran.
    det := '[]';
    if jsonb_typeof(v.questions) = 'array' then
      for bq in select * from jsonb_array_elements(v.questions) limit 3 loop
        ans := left(btrim(coalesce(it->'answers'->>(bq->>'id'), '')), 120);
        if ans <> '' and jsonb_typeof(bq->'options') = 'array' and jsonb_array_length(bq->'options') >= 2
           and not ((bq->'options') ? ans) then
          raise exception 'Respuesta no válida para «%» en %', bq->>'label', v.name;
        end if;
        if ans = '' and coalesce(bq->>'required', 'true') <> 'false' then
          raise exception 'Falta responder «%» en %', bq->>'label', v.name;
        end if;
        if ans <> '' then
          det := det || jsonb_build_array(jsonb_build_object('q', bq->>'label', 'a', ans));
        end if;
      end loop;
    end if;

    -- Reparto: primero la campaña vigente más barata con cupo; si se acaba, la siguiente; el resto a precio regular.
    rest := q;
    used := '{}';
    while rest > 0 loop
      select c.id, c.name, (c.prices -> v.slug ->> v.key)::numeric as price,
             case when jsonb_typeof(c.limits -> v.slug -> v.key) = 'number'
                  then greatest(0, (c.limits -> v.slug ->> v.key)::numeric::int
                                   - public.campaign_units_sold(c.id, v.slug, v.key)
                                   - coalesce((taken ->> (c.id::text || '/' || v.id::text))::int, 0))
             end as avail
        into cr
        from public.price_campaigns c
       where c.tenant_id = t.id and c.starts_at <= now() and c.ends_at > now()
         and jsonb_typeof(c.prices -> v.slug -> v.key) = 'number'
         -- Una «oferta» más cara que el precio regular no se aplica.
         and (c.prices -> v.slug ->> v.key)::numeric < v.price
         and not (c.id = any(used))
       order by (c.prices -> v.slug ->> v.key)::numeric, c.starts_at desc
       limit 1;
      exit when not found;
      used := used || cr.id;
      continue when cr.avail is not null and cr.avail <= 0;
      take := case when cr.avail is null then rest else least(rest, cr.avail) end;
      tk := cr.id::text || '/' || v.id::text;
      taken := taken || jsonb_build_object(tk, coalesce((taken ->> tk)::int, 0) + take);
      sub := sub + cr.price * take;
      lines := lines || (jsonb_build_object('variant_id', v.id, 'product', v.slug, 'name', v.name,
                                           'variant', v.label, 'price', cr.price, 'qty', take,
                                           'list_price', v.price, 'campaign_id', cr.id, 'campaign', cr.name)
                         || case when jsonb_array_length(det) > 0 then jsonb_build_object('details', det) else '{}'::jsonb end);
      rest := rest - take;
    end loop;
    if rest > 0 then
      sub := sub + v.price * rest;
      lines := lines || (jsonb_build_object('variant_id', v.id, 'product', v.slug, 'name', v.name,
                                           'variant', v.label, 'price', v.price, 'qty', rest)
                         || case when jsonb_array_length(det) > 0 then jsonb_build_object('details', det) else '{}'::jsonb end);
    end if;
  end loop;

  if p->'delivery'->>'mode' = 'delivery' then
    select body->'deliveryRates' into rates from public.site_docs
      where tenant_id = t.id and kind = 'settings' and stage = 'published';
    fee := nullif(rates->>(p->'delivery'->>'district'), '')::numeric;
  end if;

  update public.tenants set order_seq = order_seq + 1 where id = t.id returning order_seq into num;

  insert into public.orders (tenant_id, number, payment_method, customer, delivery, items, subtotal, delivery_fee, total, gift_message)
  values (t.id, num, coalesce(p->>'payment_method', 'yape'), coalesce(p->'customer', '{}'), coalesce(p->'delivery', '{}'),
          lines, sub, fee, sub + coalesce(fee, 0), nullif(p->>'gift_message', ''))
  returning id into new_id;

  insert into public.order_events (tenant_id, order_id, kind, text) values (t.id, new_id, 'created', 'Pedido creado desde la tienda');

  return query select new_id, num, sub + coalesce(fee, 0);
end $$;

revoke all on function public.place_order(text, jsonb) from public;
grant execute on function public.place_order(text, jsonb) to anon, authenticated;
