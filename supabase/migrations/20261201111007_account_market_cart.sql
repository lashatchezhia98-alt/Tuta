begin;
set local lock_timeout = '3s';

create table public.market_account_carts (
  user_id uuid primary key references auth.users(id) on delete cascade,
  revision bigint not null check (revision > 0),
  state jsonb not null check (jsonb_typeof(state) = 'object' and octet_length(state::text) <= 65536),
  receipts text[] not null default '{}' check (cardinality(receipts) <= 128)
);

alter table public.market_account_carts enable row level security;
revoke all on public.market_account_carts from public, anon, authenticated;
grant select, insert, update on public.market_account_carts to service_role;

alter table public.market_orders add column account_cart boolean not null default false;

commit;
