-- Purchases: people read only their own rows and can never write them. Run with tests/db/run.sh
\set ON_ERROR_STOP on
set client_min_messages = notice;
\o /dev/null

create or replace function pg_temp.as_user(p_id uuid, p_email text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_id, 'email', p_email)::text, false);
  execute 'set role authenticated';
end $$;
create or replace function pg_temp.expect_error(p_sql text, p_label text) returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then raise notice 'ok  %', p_label; return; end;
  raise exception 'FAIL expected an error: %', p_label;
end $$;
create or replace function pg_temp.check(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAIL %', p_label; end if;
  raise notice 'ok  %', p_label;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000e1', 'buyer@example.com'),
  ('00000000-0000-0000-0000-0000000000e2', 'other@example.com');

-- What the webhook writes (as service role)
set role service_role;
insert into public.purchases (transaction_id, user_id, customer_id, price_id, status, currency, total_minor, environment)
values ('txn_01abc', '00000000-0000-0000-0000-0000000000e1', 'ctm_01x', 'pri_01y', 'completed', 'USD', 4900, 'sandbox');
insert into public.purchases (transaction_id, user_id, customer_id, price_id, status, currency, total_minor, environment)
values ('txn_01abc', '00000000-0000-0000-0000-0000000000e1', 'ctm_01x', 'pri_01y', 'completed', 'USD', 4900, 'sandbox')
on conflict (transaction_id) do update set updated_at = now();
reset role;
select pg_temp.check((select count(*) from public.purchases where transaction_id = 'txn_01abc') = 1, 'same transaction is stored once');
select pg_temp.expect_error($$insert into public.purchases (transaction_id, status, environment) values ('txn_02', 'completed', 'test')$$, 'environment must be sandbox or production');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'buyer@example.com');
select pg_temp.check((select count(*) from public.purchases) = 1, 'buyer sees own purchase');
select pg_temp.expect_error($$insert into public.purchases (transaction_id, status, environment) values ('txn_03', 'completed', 'sandbox')$$, 'buyer cannot insert purchases');
select pg_temp.expect_error($$update public.purchases set status = 'x'$$, 'buyer cannot change purchases');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2', 'other@example.com');
select pg_temp.check((select count(*) from public.purchases) = 0, 'other user sees no purchases');
reset role;

set role anon;
select pg_temp.expect_error($$select * from public.purchases$$, 'anon cannot read purchases');
reset role;

delete from auth.users where id = '00000000-0000-0000-0000-0000000000e1';
select pg_temp.check((select user_id from public.purchases where transaction_id = 'txn_01abc') is null, 'deleting the account keeps the payment record without the account');
\o
\echo purchases tests passed
