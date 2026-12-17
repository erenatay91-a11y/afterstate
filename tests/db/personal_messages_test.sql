-- Personal messages: one per trusted contact, readable only by that contact and only after release.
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
  ('00000000-0000-0000-0000-0000000000e1', 'pm-owner@example.com'),
  ('00000000-0000-0000-0000-0000000000e2', 'pm-ayse@example.com'),
  ('00000000-0000-0000-0000-0000000000e3', 'pm-can@example.com'),
  ('00000000-0000-0000-0000-0000000000e4', 'pm-other@example.com');
insert into public.purchases (transaction_id, user_id, status, environment) values
  ('txn_pme1', '00000000-0000-0000-0000-0000000000e1', 'completed', 'production'),
  ('txn_pme4', '00000000-0000-0000-0000-0000000000e4', 'completed', 'production');

-- The owner names two contacts and writes each of them a message.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e1', 'pm-owner@example.com');
insert into public.contacts (name, email) values ('Ayse', 'pm-ayse@example.com'), ('Can', 'pm-can@example.com');
select id as ayse from public.contacts where email = 'pm-ayse@example.com' \gset
select id as can from public.contacts where email = 'pm-can@example.com' \gset
insert into public.personal_messages (contact_id, body) values (:'ayse', 'Ayse, you were always the brave one.');
insert into public.personal_messages (contact_id, body) values (:'can', 'Can, look after the dog.');
select pg_temp.check((select count(*) from public.personal_messages) = 2, 'owner reads both of their messages');
update public.personal_messages set body = 'Ayse, you were always the brave one. Thank you.' where contact_id = :'ayse';
select pg_temp.check((select body from public.personal_messages where contact_id = :'ayse') like '%Thank you.', 'owner can change a message');
select pg_temp.expect_error(format($$insert into public.personal_messages (contact_id, body) values (%L, 'twice')$$, :'ayse'), 'one message per contact');
select pg_temp.expect_error(format($$insert into public.personal_messages (contact_id, body) values (%L, '   ')$$, :'can'), 'an empty message is refused');
select pg_temp.expect_error(format($$insert into public.personal_messages (contact_id, body) values (%L, %L)$$, :'can', repeat('x', 2001)), 'a message over 2000 characters is refused');
select pg_temp.expect_error(format($$insert into public.personal_messages (contact_id, owner_id, body) values (%L, '00000000-0000-0000-0000-0000000000e4', 'x')$$, :'ayse'), 'owner_id cannot be set by hand');
reset role;

-- Another member cannot write into, or read, someone else's messages.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4', 'pm-other@example.com');
select pg_temp.expect_error(format($$insert into public.personal_messages (contact_id, body) values (%L, 'sneaky')$$, :'can'), 'nobody can write a message for a contact in another plan');
select pg_temp.check((select count(*) from public.personal_messages) = 0, 'another member sees no messages');
update public.personal_messages set body = 'changed' where contact_id = :'ayse';
delete from public.personal_messages where contact_id = :'ayse';
reset role;
select pg_temp.check((select body from public.personal_messages where contact_id = :'ayse') like 'Ayse, you were%', 'another member cannot change or delete a message');

-- Both contacts accept. Before release they see nothing.
select invite_token as tok_a from public.contacts where id = :'ayse' \gset
select invite_token as tok_c from public.contacts where id = :'can' \gset
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2', 'pm-ayse@example.com');
select public.accept_invite(:'tok_a');
select pg_temp.check((select count(*) from public.personal_messages) = 0, 'a contact cannot read their message before release');
reset role;
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3', 'pm-can@example.com');
select public.accept_invite(:'tok_c');
reset role;

-- Release (as the reviewers would leave it).
insert into public.release_requests (owner_id, contact_id, requested_by, status, available_at, decided_at)
values ('00000000-0000-0000-0000-0000000000e1', :'ayse', '00000000-0000-0000-0000-0000000000e2', 'verified', now(), now());

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e2', 'pm-ayse@example.com');
select pg_temp.check((select count(*) from public.personal_messages) = 1, 'after release a contact sees exactly one message');
select pg_temp.check((select body from public.personal_messages) like 'Ayse, you were%', 'and it is their own');
update public.personal_messages set body = 'edited by contact';
reset role;
select pg_temp.check((select body from public.personal_messages where contact_id = :'ayse') not like 'edited%', 'a contact cannot change the message');

select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3', 'pm-can@example.com');
select pg_temp.check((select body from public.personal_messages) = 'Can, look after the dog.', 'the second contact sees only their own message');
reset role;

-- A stranger still sees nothing after release.
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e4', 'pm-other@example.com');
select pg_temp.check((select count(*) from public.personal_messages) = 0, 'a stranger sees nothing after release');
reset role;

-- A contact the owner revoked loses access to the message.
update public.contacts set status = 'revoked' where id = :'can';
select pg_temp.as_user('00000000-0000-0000-0000-0000000000e3', 'pm-can@example.com');
select pg_temp.check((select count(*) from public.personal_messages) = 0, 'a revoked contact cannot read their message');
reset role;

-- Removing a contact removes their message.
delete from public.contacts where id = :'can';
select pg_temp.check(not exists (select 1 from public.personal_messages where contact_id = :'can'), 'removing a contact removes their message');
\o
\echo 'PERSONAL MESSAGE CHECKS PASSED'
