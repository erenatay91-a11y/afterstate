-- Row level security and flow tests. Run with tests/db/run.sh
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
  ('00000000-0000-0000-0000-00000000000a', 'owner@example.com'),
  ('00000000-0000-0000-0000-00000000000b', 'sister@example.com'),
  ('00000000-0000-0000-0000-00000000000c', 'stranger@example.com'),
  ('00000000-0000-0000-0000-0000000000d1', 'reviewer1@example.com'),
  ('00000000-0000-0000-0000-0000000000d2', 'reviewer2@example.com');
insert into public.admins (user_id) values
  ('00000000-0000-0000-0000-0000000000d1'), ('00000000-0000-0000-0000-0000000000d2');
select pg_temp.check((select count(*) from public.profiles) = 5, 'profile created for every new user');
-- These owners bought the full plan (the free plan has no trusted contacts or check ins).
insert into public.purchases (transaction_id, user_id, status, environment) values ('txn_paid0a', '00000000-0000-0000-0000-00000000000a', 'completed', 'production');


-- Anonymous visitor: waitlist only
set role anon;
insert into public.waitlist (email, consent, source) values ('fan@example.com', true, 'hero');
insert into public.waitlist (email, consent) values (' Other@Example.com', true);
select pg_temp.expect_error($$insert into public.waitlist (email, consent) values ('FAN@example.com', true)$$, 'waitlist ignores case for duplicates');
select pg_temp.expect_error($$insert into public.waitlist (email, consent) values ('x@example.com', false)$$, 'waitlist needs consent');
select pg_temp.expect_error($$insert into public.waitlist (email, consent) values ('not an email', true)$$, 'waitlist rejects bad email');
select pg_temp.expect_error($$select * from public.waitlist$$, 'anon cannot read the waitlist');
select pg_temp.expect_error($$select * from public.plan_items$$, 'anon cannot read plans');
reset role;

-- Owner builds a plan
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'owner@example.com');
update public.profiles set full_name = 'Eren Test' where id = auth.uid();
insert into public.plan_items (platform_id, outcome, account_hint, note) values
  ('instagram', 'memorialize', 'owner@example.com', 'Keep the photos up'),
  ('netflix', 'cancel', null, null);
insert into public.final_messages (body) values ('Thank you for everything.');
insert into public.contacts (name, email, relationship) values ('Sister', 'sister@example.com', 'Sister');
select pg_temp.expect_error($$insert into public.contacts (name, email) values ('Me', 'owner@example.com')$$, 'cannot add yourself as contact');
select pg_temp.expect_error($$update public.contacts set status = 'accepted'$$, 'owner cannot fake an acceptance');
select pg_temp.expect_error($$insert into public.plan_items (owner_id, platform_id, outcome) values ('00000000-0000-0000-0000-00000000000c', 'google', 'delete')$$, 'cannot write into someone else''s plan');
select pg_temp.check((select owner_name from public.contacts limit 1) = 'Eren Test', 'invite carries the owner name');
select pg_temp.check(public.checkin() is not null, 'owner check in works');
reset role;

-- Stranger sees nothing, even holding the real invite link
select invite_token as tok from public.contacts limit 1 \gset
select pg_temp.as_user('00000000-0000-0000-0000-00000000000c', 'stranger@example.com');
select pg_temp.check((select count(*) from public.plan_items) = 0, 'stranger cannot see the plan');
select pg_temp.check((select count(*) from public.contacts) = 0, 'stranger cannot see contacts');
select pg_temp.expect_error(format($$select public.accept_invite(%L)$$, :'tok'), 'stranger cannot accept the invite even with the link');
reset role;

-- Sister accepts
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'sister@example.com');
select pg_temp.check((select count(*) from public.contacts) = 1, 'invitee sees her pending invite');
select public.accept_invite(:'tok');
select pg_temp.check((select status from public.contacts limit 1) = 'accepted', 'invite accepted');
select pg_temp.check((select count(*) from public.plan_items) = 0, 'contact cannot see the plan before release');
select pg_temp.check((select count(*) from public.final_messages) = 0, 'contact cannot see the message before release');
select pg_temp.expect_error($$select public.request_release('00000000-0000-0000-0000-00000000000a', 'test')$$, 'death report is closed while the switch is off');
reset role;

-- Switch on (owner of the product does this later, after legal sign off). Zero waiting days for the test.
update public.app_settings set verification_enabled = true, waiting_days = 0;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000c', 'stranger@example.com');
select pg_temp.expect_error($$select public.request_release('00000000-0000-0000-0000-00000000000a', 'test')$$, 'stranger cannot report a death');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'sister@example.com');
select public.request_release('00000000-0000-0000-0000-00000000000a', 'He passed away on 1 Jan.') as rid \gset
select pg_temp.expect_error($$select public.request_release('00000000-0000-0000-0000-00000000000a', 'again')$$, 'only one open request at a time');
reset role;

-- Owner sees it and cancels (he is alive)
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'owner@example.com');
select pg_temp.check((select count(*) from public.release_requests where status = 'pending') = 1, 'owner sees the pending request');
select public.cancel_release(:'rid');
select pg_temp.check((select status from public.release_requests where id = :'rid') = 'cancelled', 'owner cancelled it');
reset role;

-- New request, reviewed by two different admins
select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'sister@example.com');
select public.request_release('00000000-0000-0000-0000-00000000000a', 'Second report') as rid2 \gset
select pg_temp.expect_error(format($$select public.review_release(%L, 'death', true, 'x')$$, :'rid2'), 'contact cannot review');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d1', 'reviewer1@example.com');
select pg_temp.check((select count(*) from public.plan_items) = 0, 'reviewers never see the plan');
select pg_temp.check((select owner_name from public.contacts where id = (select contact_id from public.release_requests where id = :'rid2')) = 'Eren Test', 'reviewer sees who asked and for whom');
select pg_temp.check(public.review_release(:'rid2', 'death', true, 'e-Devlet record checked') = 'pending', 'first check recorded, still pending');
select pg_temp.expect_error(format($$select public.review_release(%L, 'authority', true, 'x')$$, :'rid2'), 'same reviewer cannot do the second check');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'sister@example.com');
select pg_temp.check((select count(*) from public.plan_items) = 0, 'still hidden after only one check');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000d2', 'reviewer2@example.com');
select pg_temp.check(public.review_release(:'rid2', 'authority', true, 'Contact is listed by owner') = 'verified', 'second reviewer verifies');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000b', 'sister@example.com');
select pg_temp.check((select count(*) from public.plan_items) = 2, 'contact sees the plan after release');
select pg_temp.check((select body from public.final_messages) = 'Thank you for everything.', 'contact sees the final message after release');
select pg_temp.check(public.released_owner_name('00000000-0000-0000-0000-00000000000a') = 'Eren Test', 'contact sees owner name after release');
select pg_temp.check((select count(*) from public.profiles where id = '00000000-0000-0000-0000-00000000000a') = 0, 'contact cannot read the owner profile row');
with u as (update public.plan_items set note = 'x' returning 1)
  select pg_temp.check((select count(*) from u) = 0, 'contact cannot change the plan');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-00000000000c', 'stranger@example.com');
select pg_temp.check((select count(*) from public.plan_items) = 0, 'stranger still sees nothing after release');
reset role;

-- Delete account removes everything
select pg_temp.as_user('00000000-0000-0000-0000-00000000000a', 'owner@example.com');
select public.delete_my_account();
reset role;
select pg_temp.check((select count(*) from public.plan_items) = 0 and (select count(*) from public.contacts) = 0
  and (select count(*) from public.release_requests) = 0, 'account delete removes plan, contacts and requests');

\o
\echo ALL DB TESTS PASSED
