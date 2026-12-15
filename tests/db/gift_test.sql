-- Gift tests. Run with tests/db/run.sh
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
  ('00000000-0000-0000-0000-0000000000e1', 'eren@example.com'),
  ('00000000-0000-0000-0000-0000000000e2', 'other@example.com');
update public.profiles set full_name = 'Eren Test' where id = '00000000-0000-0000-0000-0000000000e1';

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'eren@example.com');
insert into public.gifts (recipient_name, recipient_email, relationship, note) values ('Mom', ' Mom@Example.com ', 'Mother', 'Love you');
select pg_temp.check((select recipient_email from public.gifts) = 'mom@example.com', 'gift email is stored in lower case');
select pg_temp.check((select giver_name from public.gifts) = 'Eren Test', 'giver name comes from the profile');
select pg_temp.check((select status from public.gifts) = 'invited', 'a new gift is an invitation');
select pg_temp.expect_error($$insert into public.gifts (recipient_name, recipient_email) values ('Mom again', 'mom@example.com')$$, 'same email cannot be gifted twice');
select pg_temp.expect_error($$insert into public.gifts (recipient_name, recipient_email) values ('Me', 'eren@example.com')$$, 'cannot gift yourself');
select pg_temp.expect_error($$insert into public.gifts (recipient_name, recipient_email, status) values ('Dad', 'dad@example.com', 'paid')$$, 'cannot mark a gift paid');
select pg_temp.expect_error($$update public.gifts set status = 'paid'$$, 'cannot update a gift');
insert into public.gifts (recipient_name, recipient_email) values ('Dad', 'dad@example.com');
insert into public.gifts (recipient_name, recipient_email) values ('Aunt', 'aunt@example.com');
select pg_temp.expect_error($$insert into public.gifts (recipient_name, recipient_email) values ('Uncle', 'uncle@example.com')$$, 'at most 3 gifts a day');
reset role;

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2', 'other@example.com');
select pg_temp.check((select count(*) from public.gifts) = 0, 'another user sees no gifts');
delete from public.gifts;
reset role;
select pg_temp.check((select count(*) from public.gifts) = 3, 'another user cannot delete gifts');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'eren@example.com');
delete from public.gifts where recipient_email = 'aunt@example.com';
reset role;
update public.gifts set sent_at = now() where recipient_email = 'dad@example.com';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'eren@example.com');
delete from public.gifts where recipient_email = 'dad@example.com';
select pg_temp.check((select count(*) from public.gifts) = 2, 'giver can delete their own gift');
reset role;
\ir ../../supabase/migrations/20261216000000_gifts.sql
select pg_temp.check((select count(*) from public.gifts) = 2, 'running the gift migration again keeps gifts');

\o
\echo ALL GIFT TESTS PASSED
