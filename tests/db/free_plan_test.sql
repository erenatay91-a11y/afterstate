-- The free plan: 3 accounts, no contacts or check ins, and the 30 day clean up. Run with tests/db/run.sh
\set ON_ERROR_STOP on
set client_min_messages = notice;
\o /dev/null
-- checkin_test.sql re-ran an older migration, so apply this one again, as on the real database.
\ir ../../supabase/migrations/20261216130000_free_plan.sql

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
-- Moves a person's free plan clock back, as if days had passed.
create or replace function pg_temp.age(p_id uuid, p_days int) returns void language sql as $$
  update public.profiles set free_started_at = now() - make_interval(days => p_days) where id = p_id
$$;
grant execute on all functions in schema pg_temp to anon, authenticated, service_role;

-- Only the people of this file are looked at by the clean up: earlier test files left free users too.
delete from auth.users;
delete from public.purchases;

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000f1', 'free@example.com'),
  ('00000000-0000-0000-0000-0000000000f2', 'paid@example.com'),
  ('00000000-0000-0000-0000-0000000000f3', 'sandbox@example.com'),
  ('00000000-0000-0000-0000-0000000000f4', 'admin@example.com'),
  ('00000000-0000-0000-0000-0000000000f5', 'old@example.com'),
  ('00000000-0000-0000-0000-0000000000f6', 'contact@example.com'),
  ('00000000-0000-0000-0000-0000000000f7', 'contactplan@example.com'),
  ('00000000-0000-0000-0000-0000000000f8', 'young@example.com');
insert into public.purchases (transaction_id, user_id, status, environment) values
  ('txn_free2', '00000000-0000-0000-0000-0000000000f2', 'completed', 'production'),
  ('txn_free3', '00000000-0000-0000-0000-0000000000f3', 'completed', 'sandbox');
insert into public.admins (user_id) values ('00000000-0000-0000-0000-0000000000f4');
update public.profiles set full_name = 'Test Person';

select pg_temp.check((select free_account_limit = 3 and free_days = 30 and free_first_warning_day = 23 and free_last_warning_day = 29
  and free_cleanup_mode = 'dry_run' and not count_sandbox_purchases from public.app_settings), 'defaults: 3 accounts, 30 days, warnings on 23 and 29, dry run');
select pg_temp.check((select bool_and(free_started_at > now() - interval '1 minute') from public.profiles), 'the 30 days start now for every account');
select pg_temp.expect_error($$update public.app_settings set free_first_warning_day = 29$$, 'first warning must come before the last');
select pg_temp.expect_error($$update public.app_settings set free_last_warning_day = 30$$, 'last warning must come before deletion');
select pg_temp.expect_error($$update public.app_settings set free_cleanup_mode = 'yes'$$, 'mode is off, dry_run or on');

-- ------------------------------------------------------------------ limits
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1', 'free@example.com');
insert into public.plan_items (platform_id, outcome) values ('gmail', 'delete'), ('instagram', 'memorial'), ('netflix', 'cancel');
select pg_temp.expect_error($$insert into public.plan_items (platform_id, outcome) values ('spotify', 'cancel')$$, 'free plan: 4th account is refused');
select pg_temp.expect_error($$insert into public.plan_items (platform_id, outcome, custom_name) values ('custom_abc', 'close', 'Forum')$$, 'free plan: 4th custom account is refused');
update public.plan_items set note = 'changed' where platform_id = 'gmail';
select pg_temp.check((select note from public.plan_items where platform_id = 'gmail') = 'changed', 'free plan: the 3 accounts can still be edited');
delete from public.plan_items where platform_id = 'netflix';
insert into public.plan_items (platform_id, outcome) values ('spotify', 'cancel');
select pg_temp.check((select count(*) from public.plan_items) = 3, 'free plan: removing one frees a place');
select pg_temp.expect_error($$insert into public.contacts (name, email) values ('Sis', 'sis@example.com')$$, 'free plan: no trusted contacts');
insert into public.final_messages (body) values ('Hello');
select pg_temp.check((select count(*) from public.final_messages) = 1, 'free plan: the final message can be written');
select pg_temp.check((select (s ->> 'member')::boolean = false and (s ->> 'free_account_limit')::int = 3 and (s ->> 'accounts')::int = 3
  and (s ->> 'delete_on')::timestamptz between now() + interval '29 days' and now() + interval '31 days'
  from public.my_plan_status() s), 'free plan: status shows free, 3 of 3, delete date in 30 days');
select pg_temp.expect_error($$update public.profiles set free_started_at = now() + interval '1 year'$$, 'free user cannot move their own clock');
select pg_temp.expect_error($$update public.profiles set free_warning1_at = null$$, 'free user cannot reset warnings');
select pg_temp.expect_error($$select public.member_of(auth.uid())$$, 'member_of is not callable by users');
select pg_temp.expect_error($$select * from public.free_cleanup()$$, 'clean up is not callable by users');
select pg_temp.expect_error($$select public.free_warning_failed(auth.uid(), 1)$$, 'warning reset is not callable by users');
select pg_temp.expect_error($$select * from public.free_cleanup_log$$, 'clean up log is not readable by users');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2', 'paid@example.com');
insert into public.plan_items (platform_id, outcome) values ('gmail', 'delete'), ('instagram', 'memorial'), ('netflix', 'cancel'), ('spotify', 'cancel'), ('paypal', 'transfer');
select pg_temp.check((select count(*) from public.plan_items) = 5, 'paid plan: no account limit');
insert into public.contacts (name, email) values ('Contact', 'contact@example.com');
select pg_temp.check((select count(*) from public.contacts) = 1, 'paid plan: trusted contacts allowed');
select pg_temp.check((select (s ->> 'member')::boolean and s ->> 'purchase_environment' = 'production' from public.my_plan_status() s), 'paid plan: status shows member');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000f3', 'sandbox@example.com');
select pg_temp.check((select (s ->> 'member')::boolean = false from public.my_plan_status() s), 'sandbox purchase does not count on live');
reset role;
update public.app_settings set count_sandbox_purchases = true;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f3', 'sandbox@example.com');
select pg_temp.check((select (s ->> 'member')::boolean from public.my_plan_status() s), 'sandbox purchase counts when switched on for testing');
reset role;
update public.app_settings set count_sandbox_purchases = false;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000f4', 'admin@example.com');
insert into public.plan_items (platform_id, outcome) values ('gmail', 'delete'), ('instagram', 'memorial'), ('netflix', 'cancel'), ('spotify', 'cancel');
select pg_temp.check((select (s ->> 'member')::boolean and (s ->> 'admin')::boolean from public.my_plan_status() s), 'admin has the full plan');
reset role;

-- Contact accepts; contactplan becomes a contact too and starts a small plan of their own.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f6', 'contact@example.com');
select public.accept_invite((select invite_token from public.contacts where email = 'contact@example.com'));
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2', 'paid@example.com');
insert into public.contacts (name, email) values ('Second', 'contactplan@example.com');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f7', 'contactplan@example.com');
select public.accept_invite((select invite_token from public.contacts where email = 'contactplan@example.com'));
insert into public.plan_items (platform_id, outcome) values ('gmail', 'delete');
select pg_temp.check((select (s ->> 'keeps_account')::boolean from public.my_plan_status() s), 'a trusted contact is told their account stays');
reset role;

-- A plan that stopped being paid (for example a refund recorded by hand) loses check ins, invitations and reports.
update public.app_settings set verification_enabled = true;
delete from public.purchases where transaction_id = 'txn_free2';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f2', 'paid@example.com');
select pg_temp.expect_error($$select public.reinvite_contact((select id from public.contacts limit 1))$$, 'unpaid plan cannot send invitations again');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f6', 'contact@example.com');
select pg_temp.expect_error($$select public.request_release('00000000-0000-0000-0000-0000000000f2', 'x')$$, 'no death report for an unpaid plan');
reset role;
update public.profiles set last_checkin_at = now() - interval '400 days' where id in ('00000000-0000-0000-0000-0000000000f1', '00000000-0000-0000-0000-0000000000f2');
set role service_role;
select pg_temp.check((select count(*) from public.checkin_due()) = 0, 'no check in emails for free or unpaid plans');
reset role;
insert into public.purchases (transaction_id, user_id, status, environment) values ('txn_free2', '00000000-0000-0000-0000-0000000000f2', 'completed', 'production');
update public.app_settings set verification_enabled = false;
set role service_role;
select pg_temp.check((select count(*) from public.checkin_due() where owner_id = '00000000-0000-0000-0000-0000000000f2') = 1, 'paid plan gets its check in email');
reset role;

-- ------------------------------------------------------------------ clean up, dry run
-- old: 40 days, free (f1): 25 days, young: 5 days, contactplan: 40 days with a plan, contact: 40 days with no plan,
-- sandbox buyer: 40 days, paid and admin: 40 days.
select pg_temp.age('00000000-0000-0000-0000-0000000000f5', 40);
select pg_temp.age('00000000-0000-0000-0000-0000000000f1', 25);
select pg_temp.age('00000000-0000-0000-0000-0000000000f8', 5);
select pg_temp.age('00000000-0000-0000-0000-0000000000f7', 40);
select pg_temp.age('00000000-0000-0000-0000-0000000000f6', 40);
select pg_temp.age('00000000-0000-0000-0000-0000000000f3', 40);
select pg_temp.age('00000000-0000-0000-0000-0000000000f2', 40);
select pg_temp.age('00000000-0000-0000-0000-0000000000f4', 40);

create temp table run1 as select * from public.free_cleanup();
select pg_temp.check((select count(*) from run1) = 4, 'dry run lists 4 people');
select pg_temp.check((select action from run1 where email = 'old@example.com') = 'would_delete', 'dry run: 40 day old plan would be deleted');
select pg_temp.check((select action from run1 where email = 'free@example.com') = 'would_warn_1', 'dry run: 25 day old plan would get the first warning');
select pg_temp.check((select action || scope from run1 where email = 'contactplan@example.com') = 'would_deleteplan', 'dry run: trusted contact loses only their plan');
select pg_temp.check((select action from run1 where email = 'sandbox@example.com') = 'would_delete', 'dry run: a sandbox purchase does not protect a live account');
select pg_temp.check(not exists (select 1 from run1 where email in ('paid@example.com', 'admin@example.com', 'young@example.com', 'contact@example.com')),
  'dry run: paid, admin, young plans and contacts without a plan are not listed');
select pg_temp.check((select count(*) from auth.users) = 8 and (select count(*) from public.profiles where free_warning1_at is not null) = 0, 'dry run changes nothing');
select pg_temp.check((select count(*) from public.free_cleanup_log where mode = 'dry_run') = 4, 'dry run is logged');

-- ------------------------------------------------------------------ clean up, on
update public.app_settings set free_cleanup_mode = 'on';
create temp table run2 as select * from public.free_cleanup();
select pg_temp.check((select count(*) from run2 where action = 'warning_1') = 4 and (select count(*) from run2) = 4, 'on: everyone due gets the first warning first, nobody is deleted');
select pg_temp.check((select delete_on from run2 where email = 'old@example.com') >= now() + interval '6 days 23 hours', 'on: a late first warning still gives 7 days notice');
select pg_temp.check((select count(*) from auth.users) = 8, 'on: no deletion before both warnings');
select pg_temp.check((select count(*) from public.free_cleanup()) = 0, 'on: running again the same day sends nothing');

-- 6 days later: second warnings for those past day 29. The 25 day plan is now 31 days old.
update public.profiles set free_warning1_at = free_warning1_at - interval '6 days', free_started_at = free_started_at - interval '6 days'
 where free_warning1_at is not null;
create temp table run3 as select * from public.free_cleanup();
select pg_temp.check((select count(*) from run3 where action = 'warning_2') = 4, 'on: second warning 6 days after the first');
select pg_temp.check((select delete_on from run3 where email = 'old@example.com') >= now() + interval '23 hours', 'on: deletion comes at least a day after the last warning');

-- A failed email is forgotten, so it is sent again and deletion waits.
select public.free_warning_failed('00000000-0000-0000-0000-0000000000f1', 2);
select pg_temp.check((select free_warning2_at is null and free_warning1_at is not null from public.profiles where id = '00000000-0000-0000-0000-0000000000f1'), 'failed warning is cleared for a retry');

-- One day later: deletion.
update public.profiles set free_warning2_at = free_warning2_at - interval '1 day', free_started_at = free_started_at - interval '1 day'
 where free_warning1_at is not null;
create temp table run4 as select * from public.free_cleanup();
select pg_temp.check((select count(*) from run4 where action = 'deleted') = 3, 'on: 3 plans deleted');
select pg_temp.check((select action from run4 where email = 'free@example.com') = 'warning_2', 'on: the one whose email failed gets it again instead of being deleted');
select pg_temp.check(not exists (select 1 from auth.users where email in ('old@example.com', 'sandbox@example.com')), 'on: free accounts are deleted');
select pg_temp.check(not exists (select 1 from public.plan_items where owner_id = '00000000-0000-0000-0000-0000000000f5'), 'on: their plan went with them');
select pg_temp.check(exists (select 1 from auth.users where email = 'contactplan@example.com')
  and not exists (select 1 from public.plan_items where owner_id = '00000000-0000-0000-0000-0000000000f7')
  and (select status from public.contacts where email = 'contactplan@example.com') = 'accepted', 'on: a trusted contact keeps the account and the role, loses their own plan');
select pg_temp.check((select free_started_at > now() - interval '1 minute' and free_warning1_at is null from public.profiles where id = '00000000-0000-0000-0000-0000000000f7'), 'on: a new plan of theirs gets a fresh 30 days');
select pg_temp.check((select count(*) from auth.users where email in ('paid@example.com', 'admin@example.com', 'young@example.com', 'contact@example.com', 'free@example.com')) = 5, 'on: paid, admin, young and contact-only accounts stay');
select pg_temp.check((select count(*) from public.plan_items where owner_id in ('00000000-0000-0000-0000-0000000000f2', '00000000-0000-0000-0000-0000000000f4')) = 9, 'on: paid and admin plans untouched');
select pg_temp.check((select count(*) from public.free_cleanup_log where action = 'deleted') = 3, 'deletions are logged');

-- Buying in time stops it.
insert into public.purchases (transaction_id, user_id, status, environment) values ('txn_free1', '00000000-0000-0000-0000-0000000000f1', 'completed', 'production');
update public.profiles set free_warning2_at = now() - interval '2 days', free_started_at = now() - interval '60 days' where id = '00000000-0000-0000-0000-0000000000f1';
select pg_temp.check((select count(*) from public.free_cleanup() where user_id = '00000000-0000-0000-0000-0000000000f1') = 0, 'buying stops the deletion');
select pg_temp.as_user('00000000-0000-0000-0000-0000000000f1', 'free@example.com');
insert into public.plan_items (platform_id, outcome) values ('netflix', 'cancel');
select pg_temp.check((select count(*) from public.plan_items) = 4, 'after buying, the limit is gone');
reset role;

update public.app_settings set free_cleanup_mode = 'off';
select pg_temp.age('00000000-0000-0000-0000-0000000000f8', 90);
select pg_temp.check((select count(*) from public.free_cleanup()) = 0, 'off: nothing happens');
update public.app_settings set free_cleanup_mode = 'dry_run';

\o
\echo free plan tests passed
