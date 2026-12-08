-- Sitemap: lastmod confiable por producto (products.updated_at).
-- Cuando una opción se agota o vuelve a tener stock (por un pedido o por el admin),
-- la página del producto cambia (disponibilidad para Google): se actualiza products.updated_at.
-- Solo cuenta el cruce entre "hay" y "no hay"; bajar de 10 a 9 no cambia nada visible.
-- Sin columnas nuevas. Se puede correr más de una vez.

create or replace function public.touch_product_on_stock()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if (coalesce(old.stock, 1) > 0) is distinct from (coalesce(new.stock, 1) > 0) then
    update public.products set updated_at = now() where id = new.product_id;
  end if;
  return new;
end;
$$;

revoke all on function public.touch_product_on_stock() from public, anon, authenticated;

drop trigger if exists product_variants_touch_product on public.product_variants;
create trigger product_variants_touch_product
  after update of stock on public.product_variants
  for each row execute function public.touch_product_on_stock();
