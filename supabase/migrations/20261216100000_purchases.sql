-- Purchases recorded from Paddle (one time founding price).
-- Rows are written only by the paddle-webhook Edge Function (service role). People can read their own rows.
-- Safe to run more than once.

create table if not exists public.purchases (
  transaction_id text primary key check (transaction_id ~ '^txn_[a-z0-9]+$'),
  user_id uuid references auth.users (id) on delete set null,
  customer_id text check (length(customer_id) <= 64),
  price_id text check (length(price_id) <= 64),
  status text not null check (length(status) <= 32),
  currency text check (length(currency) <= 3),
  total_minor bigint,                  -- grand total in the smallest unit, for example 4900 for 49.00 USD
  environment text not null check (environment in ('sandbox', 'production')),
  event_id text check (length(event_id) <= 64),
  occurred_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists purchases_user_idx on public.purchases (user_id);

alter table public.purchases enable row level security;

drop policy if exists purchases_own on public.purchases;
create policy purchases_own on public.purchases for select using (user_id = auth.uid() or public.is_admin());

revoke all on public.purchases from anon, authenticated;
grant select on public.purchases to authenticated;
grant select, insert, update on public.purchases to service_role;
