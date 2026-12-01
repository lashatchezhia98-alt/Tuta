begin;

-- Existing orders are left untouched. New orders keep a stable fingerprint
-- across clients and a single resumable checkout URL on the service-only table.
alter table public.market_orders
  add column checkout_fingerprint text check (checkout_fingerprint ~ '^[0-9a-f]{64}$'),
  add column checkout_url text;

create unique index market_orders_active_checkout_idx
  on public.market_orders (user_id, checkout_fingerprint)
  where checkout_fingerprint is not null and status in ('pending', 'created', 'processing');

commit;
