-- Gifts and family plans: codes, using them, and who gets the full plan. Run with tests/db/run.sh
\set ON_ERROR_STOP on
set client_min_messages = notice;
\o /dev/null
-- free_plan_test.sql re-ran an older migration, so apply this one again, as on the real database.
\ir ../../supabase/migrations/20261216190000_gifts_family.sql

create or replace function pg_temp.as_user(p_id uuid, p_email text) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_id, 'email', p_email)::text, false);
  execute 'set role authenticated';
end $$;
create or replace function pg_temp.expect_error(p_sql text, p_label text, p_like text default '%') returns void language plpgsql as $$
begin
  begin execute p_sql; exception when others then
    if sqlerrm not like p_like then raise exception 'FAIL %: wrong error %', p_label, sqlerrm; end if;
    raise notice 'ok  %', p_label; return;
  end;
  raise exception 'FAIL expected an error: %', p_label;
end $$;
create or replace function pg_temp.check(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAIL %', p_label; end if;
  raise notice 'ok  %', p_label;
end $$;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

delete from auth.users;
delete from public.purchases;
update public.app_settings set count_sandbox_purchases = false, free_cleanup_mode = 'on' where id = 1;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'giver@example.com'),
  ('00000000-0000-0000-0000-0000000000a2', 'mum@example.com'),
  ('00000000-0000-0000-0000-0000000000a3', 'family@example.com'),
  ('00000000-0000-0000-0000-0000000000a4', 'sister@example.com'),
  ('00000000-0000-0000-0000-0000000000a5', 'stranger@example.com'),
  ('00000000-0000-0000-0000-0000000000a6', 'member@example.com');
update public.profiles set full_name = 'Gift Giver' where id = '00000000-0000-0000-0000-0000000000a1';

set role service_role;
insert into public.purchases (transaction_id, user_id, price_id, status, currency, total_minor, environment, kind, seats, gift_to, gift_message) values
  ('txn_gift1', '00000000-0000-0000-0000-0000000000a1', 'pri_single', 'completed', 'USD', 4900, 'production', 'gift', 1, 'Mum', 'For you, with love'),
  ('txn_fam1', '00000000-0000-0000-0000-0000000000a3', 'pri_fam3', 'completed', 'USD', 12900, 'production', 'family', 3, null, null),
  ('txn_self1', '00000000-0000-0000-0000-0000000000a6', 'pri_single', 'completed', 'USD', 4900, 'production', 'self', 1, null, null),
  ('txn_test1', '00000000-0000-0000-0000-0000000000a1', 'pri_sandbox', 'completed', 'USD', 4900, 'sandbox', 'gift', 1, null, null);
select pg_temp.check((select count(*) from public.issue_codes('txn_gift1')) = 1, 'a gift makes one code');
select pg_temp.check((select count(*) from public.issue_codes('txn_fam1')) = 3, 'a family plan for 3 makes three codes');
select pg_temp.check((select count(*) from public.issue_codes('txn_fam1')) = 3 and (select count(*) from public.plan_codes where transaction_id = 'txn_fam1') = 3, 'running it again makes nothing new');
select pg_temp.check((select count(*) from public.issue_codes('txn_self1')) = 0, 'a purchase for yourself makes no code');
select pg_temp.check((select count(*) from public.issue_codes('txn_test1')) = 1, 'a sandbox gift makes a code too');
select pg_temp.check((select bool_and(code ~ '^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$' and code !~ '[01ILO]') from public.plan_codes), 'codes use 12 letters and digits that cannot be mixed up');
reset role;
select pg_temp.expect_error($$insert into public.purchases (transaction_id, status, environment, kind, seats) values ('txn_bad', 'completed', 'production', 'gift', 2)$$, 'a gift is always one place');

select pg_temp.check(not public.member_of('00000000-0000-0000-0000-0000000000a1'), 'buying a gift does not give the buyer the plan');
select pg_temp.check(not public.member_of('00000000-0000-0000-0000-0000000000a3'), 'buying a family plan does not give the buyer the plan until they use a place');
select pg_temp.check(public.member_of('00000000-0000-0000-0000-0000000000a6'), 'a purchase for yourself still gives the plan');

-- Who can read codes
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1', 'giver@example.com');
select pg_temp.check((select count(*) from public.plan_codes) = 2, 'the buyer sees their own codes');
select pg_temp.expect_error($$select redeemed_by from public.plan_codes$$, 'the buyer cannot see who used a code');
select pg_temp.expect_error($$update public.plan_codes set redeemed_at = now()$$, 'nobody can change codes from the app');
select pg_temp.expect_error($$select public.redeem_code('00000000-0000-0000-0000-0000000000a1', 'x')$$, 'people cannot call redeem_code directly');
select pg_temp.expect_error($$select * from public.issue_codes('txn_gift1')$$, 'people cannot make codes');
select pg_temp.check((public.my_plan_status() ->> 'buyer')::boolean and (public.my_plan_status() ->> 'keeps_reason') = 'buyer', 'plan status knows they bought codes');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a5', 'stranger@example.com');
select pg_temp.check((select count(*) from public.plan_codes) = 0, 'a stranger sees no codes');
reset role;

-- Using codes (the webhook function calls this as service role)
set role service_role;
select pg_temp.expect_error($$select public.redeem_code('00000000-0000-0000-0000-0000000000a2', 'nope')$$, 'a code of the wrong length is refused', '%12 letters%');
select pg_temp.expect_error($$select public.redeem_code('00000000-0000-0000-0000-0000000000a2', 'AAAA-AAAA-AAAA')$$, 'an unknown code is refused', '%could not find%');
select pg_temp.expect_error(format($$select public.redeem_code('00000000-0000-0000-0000-0000000000a2', %L)$$, (select code from public.plan_codes where transaction_id = 'txn_test1')), 'a sandbox code does not work on the live site', '%sandbox%');
select pg_temp.check(not (public.redeem_code('00000000-0000-0000-0000-0000000000a2', lower(replace((select code from public.plan_codes where transaction_id = 'txn_gift1'), '-', ' '))) ->> 'already')::boolean, 'mum uses the gift code, typed in lower case with spaces');
select pg_temp.check((public.redeem_code('00000000-0000-0000-0000-0000000000a2', (select code from public.plan_codes where transaction_id = 'txn_gift1')) ->> 'already')::boolean, 'using it again from the same account is fine');
select pg_temp.expect_error(format($$select public.redeem_code('00000000-0000-0000-0000-0000000000a5', %L)$$, (select code from public.plan_codes where transaction_id = 'txn_gift1')), 'someone else cannot use a used code', '%already been used%');
select pg_temp.check(public.member_of('00000000-0000-0000-0000-0000000000a2'), 'mum has the full plan');
select pg_temp.expect_error(format($$select public.redeem_code('00000000-0000-0000-0000-0000000000a2', %L)$$, (select code from public.plan_codes where transaction_id = 'txn_fam1' and seat = 1)), 'one account uses one code at most', '%already used a code%');
select pg_temp.expect_error(format($$select public.redeem_code('00000000-0000-0000-0000-0000000000a6', %L)$$, (select code from public.plan_codes where transaction_id = 'txn_fam1' and seat = 1)), 'a member is told not to waste a code', '%already have the full plan%');
select public.redeem_code('00000000-0000-0000-0000-0000000000a3', (select code from public.plan_codes where transaction_id = 'txn_fam1' and seat = 1));
select public.redeem_code('00000000-0000-0000-0000-0000000000a4', (select code from public.plan_codes where transaction_id = 'txn_fam1' and seat = 2));
select pg_temp.check(public.member_of('00000000-0000-0000-0000-0000000000a3') and public.member_of('00000000-0000-0000-0000-0000000000a4'), 'the family buyer uses a place and the sister uses another');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000a2', 'mum@example.com');
select pg_temp.check((public.my_plan_status() ->> 'member')::boolean and public.my_plan_status() ->> 'via' = 'gift' and public.my_plan_status() ->> 'gift_from' = 'Gift Giver', 'mum sees the plan came as a gift from the giver');
select pg_temp.check((select count(*) from public.plan_codes) = 1, 'mum sees the code she used');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a3', 'family@example.com');
select pg_temp.check(public.my_plan_status() ->> 'via' = 'family' and public.my_plan_status() ->> 'gift_from' is null, 'the family buyer is on the family plan, not a gift from themselves');
select pg_temp.check((select count(*) from public.plan_codes where redeemed_at is not null) = 2 and (select count(*) from public.plan_codes where redeemed_at is null) = 1, 'the family buyer sees two places used and one free');
reset role;

-- A refund: set revoked_at, and the code stops giving the plan
update public.plan_codes set revoked_at = now() where transaction_id = 'txn_fam1' and seat = 2;
select pg_temp.check(not public.member_of('00000000-0000-0000-0000-0000000000a4'), 'a revoked code no longer gives the plan');
update public.plan_codes set revoked_at = now() where transaction_id = 'txn_fam1' and seat = 3;
set role service_role;
select pg_temp.expect_error(format($$select public.redeem_code('00000000-0000-0000-0000-0000000000a5', %L)$$, (select code from public.plan_codes where transaction_id = 'txn_fam1' and seat = 3)), 'a revoked code cannot be used', '%no longer works%');
reset role;

-- Clean up after 30 days: an unpaid gift buyer keeps their account (to see their codes), only their plan goes
insert into public.plan_items (owner_id, platform_id, outcome) values ('00000000-0000-0000-0000-0000000000a1', 'instagram', 'delete'), ('00000000-0000-0000-0000-0000000000a5', 'instagram', 'delete');
update public.profiles set free_started_at = now() - interval '40 days', free_warning1_at = now() - interval '10 days', free_warning2_at = now() - interval '5 days'
 where id in ('00000000-0000-0000-0000-0000000000a1', '00000000-0000-0000-0000-0000000000a5');
set role service_role;
select pg_temp.check((select count(*) from public.free_cleanup() f where f.action = 'deleted' and f.scope = 'plan' and f.user_id = '00000000-0000-0000-0000-0000000000a1') = 1, 'gift buyer: only the free plan is deleted, the account stays');
reset role;
select pg_temp.check(exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000a1'), 'gift buyer account still exists');
select pg_temp.check(not exists (select 1 from public.plan_items where owner_id = '00000000-0000-0000-0000-0000000000a1'), 'gift buyer free plan items are gone');
select pg_temp.check(not exists (select 1 from auth.users where id = '00000000-0000-0000-0000-0000000000a5'), 'a stranger on an unpaid free plan is deleted as before');
select pg_temp.check(public.member_of('00000000-0000-0000-0000-0000000000a2'), 'mum keeps her plan');

delete from auth.users where id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.check((select buyer_id from public.plan_codes where transaction_id = 'txn_gift1') is null and public.member_of('00000000-0000-0000-0000-0000000000a2'), 'if the buyer deletes their account, the gift still works');
update public.app_settings set free_cleanup_mode = 'dry_run' where id = 1;
\o
\echo gifts tests passed
