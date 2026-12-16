-- Check in tests. Run with tests/db/run.sh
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
  begin
    execute p_sql;
  exception when others then
    raise notice 'ok  %', p_label;
    return;
  end;
  raise exception 'FAIL expected an error: %', p_label;
end $$;

create or replace function pg_temp.check(p_ok boolean, p_label text) returns void language plpgsql as $$
begin
  if not coalesce(p_ok, false) then raise exception 'FAIL %', p_label; end if;
  raise notice 'ok  %', p_label;
end $$;

grant execute on all functions in schema pg_temp to anon, authenticated;


insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000000a1', 'ali@example.com'),
  ('00000000-0000-0000-0000-0000000000b1', 'ayse@example.com'),
  ('00000000-0000-0000-0000-0000000000c1', 'stranger2@example.com');
update public.profiles set full_name = 'Ali Test' where id = '00000000-0000-0000-0000-0000000000a1';
-- These owners bought the full plan (the free plan has no trusted contacts or check ins).
insert into public.purchases (transaction_id, user_id, status, environment) values ('txn_paida1', '00000000-0000-0000-0000-0000000000a1', 'completed', 'production');

-- Ali names Ayse, who accepts.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1', 'ali@example.com');
insert into public.contacts (name, email, relationship) values ('Ayse', 'ayse@example.com', 'Sister');
select pg_temp.check((select checkin_days from public.profiles) = 60 and (select grace_days from public.profiles) = 14, 'defaults are 60 and 14 days');
update public.profiles set checkin_days = 30, grace_days = 7;
select pg_temp.check((select checkin_days from public.profiles) = 30, 'owner can change the period');
select pg_temp.expect_error($$update public.profiles set checkin_days = 5$$, 'period must be one of the offered values');
select pg_temp.expect_error($$update public.profiles set checkin_reminders = 0$$, 'owner cannot write the reminder state');
select pg_temp.expect_error($$select public.checkin_due()$$, 'owner cannot run the daily job');
insert into public.plan_items (platform_id, outcome, custom_name) values ('custom_abcd1234', 'close', 'My forum');
select pg_temp.check((select custom_name from public.plan_items) = 'My forum', 'owner can add a custom account');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1', 'ayse@example.com');
select public.accept_invite((select invite_token from public.contacts limit 1));
select pg_temp.check((select count(*) from public.contact_alerts()) = 0, 'no alert while the owner is active');
select pg_temp.expect_error($$select public.contact_confirms_ok('00000000-0000-0000-0000-0000000000a1')$$, 'cannot answer when nobody asked');
reset role;

-- Nothing due yet.
set role service_role;
select pg_temp.check((select count(*) from public.checkin_due()) = 0, 'nothing due right after joining');
reset role;

-- 31 days of silence: first reminder.
update public.profiles set last_checkin_at = now() - interval '31 days' where id = '00000000-0000-0000-0000-0000000000a1';
set role service_role;
select pg_temp.check((select count(*) from public.checkin_due() where action = 'reminder' and to_email = 'ali@example.com') = 1, 'first reminder after the period');
select pg_temp.check((select count(*) from public.checkin_due()) = 0, 'no second mail on the same day');
reset role;

-- Halfway through the grace period: second reminder.
update public.profiles set last_checkin_at = now() - interval '34 days' where id = '00000000-0000-0000-0000-0000000000a1';
set role service_role;
select pg_temp.check((select count(*) from public.checkin_due() where action = 'reminder') = 1, 'second reminder halfway through the grace period');
reset role;

-- The mail link resets the clock and works once.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1', 'stranger2@example.com');
reset role;
select checkin_token as tok from public.profiles where id = '00000000-0000-0000-0000-0000000000a1' \gset
set role anon;
select public.checkin_by_token(:'tok');
select pg_temp.expect_error(format('select public.checkin_by_token(%L)', :'tok'), 'a check in link works only once');
reset role;
select pg_temp.check((select checkin_reminders from public.profiles where id = '00000000-0000-0000-0000-0000000000a1') = 0, 'mail link resets the reminders');

-- Silence through the whole grace period: contacts are asked, the owner is told.
update public.profiles set last_checkin_at = now() - interval '31 days' where id = '00000000-0000-0000-0000-0000000000a1';
set role service_role;
select count(*) from public.checkin_due();
reset role;
update public.profiles set last_checkin_at = now() - interval '38 days' where id = '00000000-0000-0000-0000-0000000000a1';
set role service_role;
select count(*) from public.checkin_due();
create temp table sent as select * from public.checkin_due();
reset role;
select pg_temp.check((select count(*) from sent where action = 'contacts_alert' and to_email = 'ayse@example.com' and owner_name = 'Ali Test') = 1, 'trusted contact is asked after the grace period');
select pg_temp.check((select count(*) from sent where action = 'owner_final' and to_email = 'ali@example.com' and contacts = 1) = 1, 'owner is told their contacts were asked');
set role service_role;
select pg_temp.check((select count(*) from public.checkin_due()) = 0, 'contacts are asked only once');
reset role;

-- Being asked opens nothing.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1', 'ayse@example.com');
select pg_temp.check((select count(*) from public.plan_items) = 0, 'contact still sees no plan after the alert');
select pg_temp.check((select count(*) from public.contact_alerts() where owner_name = 'Ali Test') = 1, 'contact sees the alert');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000c1', 'stranger2@example.com');
select pg_temp.check((select count(*) from public.contact_alerts()) = 0, 'stranger sees no alert');
select pg_temp.expect_error($$select public.contact_confirms_ok('00000000-0000-0000-0000-0000000000a1')$$, 'stranger cannot answer for the owner');
reset role;

-- Ayse says Ali is fine: the cycle starts again.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000b1', 'ayse@example.com');
select public.contact_confirms_ok('00000000-0000-0000-0000-0000000000a1');
select pg_temp.check((select count(*) from public.contact_alerts()) = 0, 'alert clears after a contact says they are OK');
reset role;
select pg_temp.check((select ok_confirmed_by from public.profiles where id = '00000000-0000-0000-0000-0000000000a1') = 'Ayse', 'owner can see who said they were OK');

-- Signing in also resets everything.
update public.profiles set last_checkin_at = now() - interval '40 days', checkin_reminders = 3, contacts_alerted_at = now() where id = '00000000-0000-0000-0000-0000000000a1';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1', 'ali@example.com');
select public.checkin();
reset role;
select pg_temp.check((select contacts_alerted_at is null and checkin_reminders = 0 from public.profiles where id = '00000000-0000-0000-0000-0000000000a1'), 'signing in resets the check in');

-- Rows saved with the old catalog names are moved to the new ones when the migration runs again.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000a1', 'ali@example.com');
insert into public.plan_items (platform_id, outcome) values ('instagram', 'remove'), ('google', 'data_then_close'), ('paypal', 'close');
reset role;
\ir ../../supabase/migrations/20261215120000_checkins_and_catalog.sql
select pg_temp.check((select outcome from public.plan_items where platform_id = 'instagram') = 'delete', 'old Instagram choice is renamed');
select pg_temp.check((select outcome from public.plan_items where platform_id = 'paypal') = 'transfer', 'old PayPal choice is renamed');
select pg_temp.check((select count(*) from public.plan_items where platform_id = 'gmail' and outcome = 'data_then_close') = 1, 'old Google row becomes Gmail');

\o
\echo ALL CHECK IN TESTS PASSED
