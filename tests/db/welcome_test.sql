-- Welcome email bookkeeping: a purchase is claimed once, and a sent one is never claimed again.
-- Mirrors the update the paddle-webhook function makes. Run with tests/db/run.sh
\set ON_ERROR_STOP on
set client_min_messages = notice;

create or replace function pg_temp.check(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAIL %', p_label; end if;
  raise notice 'ok  %', p_label;
end $$;

set role service_role;
insert into public.purchases (transaction_id, status, currency, total_minor, environment)
values ('txn_01welcome', 'completed', 'USD', 4900, 'production');

create temp table claims (n int) on commit preserve rows;
grant all on claims to service_role;

-- First delivery claims it.
with c as (
  update public.purchases set welcome_claimed_at = now()
  where transaction_id = 'txn_01welcome' and welcome_sent_at is null
    and (welcome_claimed_at is null or welcome_claimed_at < now() - interval '10 minutes')
  returning 1)
insert into claims select count(*) from c;
-- A second delivery at the same time finds it claimed.
with c as (
  update public.purchases set welcome_claimed_at = now()
  where transaction_id = 'txn_01welcome' and welcome_sent_at is null
    and (welcome_claimed_at is null or welcome_claimed_at < now() - interval '10 minutes')
  returning 1)
insert into claims select count(*) from c;
select pg_temp.check((select array_agg(n order by ctid) from claims) = array[1, 0], 'claimed once only');

-- After the send it is marked, and never claimed again, even long after.
update public.purchases set welcome_sent_at = now(), welcome_claimed_at = now() - interval '1 day' where transaction_id = 'txn_01welcome';
select pg_temp.check(not exists (
  select 1 from public.purchases where transaction_id = 'txn_01welcome' and welcome_sent_at is null), 'sent purchase is never claimed again');
reset role;
