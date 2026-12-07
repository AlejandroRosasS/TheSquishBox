-- Google Analytics: devoluciones. Si un pedido ya contado como compra (ga_purchase_at) se cancela o se marca
-- «Devuelto», el servidor manda el evento `refund` a GA4 (una sola vez) para que los ingresos no queden inflados.

alter table public.orders
  add column if not exists ga_refund_at timestamptz;   -- cuándo se mandó la devolución a Analytics (evita duplicados)

-- Los cancelados o devueltos de antes no se mandan (se arranca desde hoy).
update public.orders set ga_refund_at = now()
 where ga_refund_at is null and ga_purchase_at is not null and (status = 'cancelled' or payment_status = 'refunded');

create index if not exists orders_ga_refund_pending on public.orders (tenant_id, created_at)
  where ga_purchase_at is not null and ga_refund_at is null;
