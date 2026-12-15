-- Afterstate pilot schema
-- Run once on the Supabase project (SQL editor or `supabase db push`).
-- Every table has row level security. The browser only ever holds the public anon key.

-- Emails are stored in lower case (enforced by a trigger), so plain text and lower() comparisons are enough.
create or replace function public.lowercase_email()
returns trigger
language plpgsql set search_path = public
as $$
begin
  new.email := lower(trim(new.email));
  return new;
end $$;

-- ---------------------------------------------------------------------------
-- Settings and admins
-- ---------------------------------------------------------------------------

create table if not exists public.app_settings (
  id smallint primary key default 1 check (id = 1),
  verification_enabled boolean not null default false, -- stays false until legal sign off
  payments_enabled boolean not null default false,     -- stays false until a payment account exists
  waiting_days integer not null default 14 check (waiting_days between 0 and 90),
  updated_at timestamptz not null default now()
);
insert into public.app_settings (id) values (1) on conflict (id) do nothing;

create table if not exists public.admins (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.admins where user_id = auth.uid()) $$;

-- ---------------------------------------------------------------------------
-- Waitlist (public form, insert only)
-- ---------------------------------------------------------------------------

create table if not exists public.waitlist (
  id bigint generated always as identity primary key,
  email text not null unique check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  consent boolean not null check (consent),
  source text check (length(source) <= 40),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Profiles
-- ---------------------------------------------------------------------------

drop trigger if exists waitlist_lowercase on public.waitlist;
create trigger waitlist_lowercase before insert on public.waitlist
  for each row execute function public.lowercase_email();

create table if not exists public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text check (length(full_name) <= 120),
  last_checkin_at timestamptz not null default now(),
  checkin_reminded_at timestamptz,
  created_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id) values (new.id) on conflict (id) do nothing;
  return new;
end $$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Plan: one instruction per platform, plus one final message
-- ---------------------------------------------------------------------------

create table if not exists public.plan_items (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  platform_id text not null check (platform_id ~ '^[a-z0-9_]{2,40}$'),
  outcome text not null check (outcome ~ '^[a-z_]{2,40}$'),
  account_hint text check (length(account_hint) <= 120), -- e.g. which email is on the account; never a password
  note text check (length(note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (owner_id, platform_id)
);

create table if not exists public.final_messages (
  owner_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  body text not null check (length(body) <= 5000),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Trusted contacts
-- ---------------------------------------------------------------------------

create table if not exists public.contacts (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  owner_name text check (length(owner_name) <= 120),
  name text not null check (length(name) between 1 and 120),
  email text not null check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 254),
  relationship text check (length(relationship) <= 60),
  status text not null default 'invited' check (status in ('invited', 'accepted', 'declined', 'revoked')),
  invite_token uuid not null default gen_random_uuid() unique,
  contact_user_id uuid references auth.users (id) on delete set null,
  invited_at timestamptz not null default now(),
  invite_sent_at timestamptz, -- set by the notify function, limits invite mails to one an hour
  accepted_at timestamptz,
  unique (owner_id, email)
);

create or replace function public.contacts_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if (select count(*) from public.contacts where owner_id = new.owner_id) >= 10 then
    raise exception 'A plan can have at most 10 trusted contacts';
  end if;
  if lower(new.email) = lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'You cannot add yourself as a trusted contact';
  end if;
  new.owner_name := (select full_name from public.profiles where id = new.owner_id);
  new.status := 'invited';
  new.contact_user_id := null;
  new.accepted_at := null;
  return new;
end $$;

drop trigger if exists contacts_lowercase on public.contacts;
create trigger contacts_lowercase before insert or update of email on public.contacts
  for each row execute function public.lowercase_email();

drop trigger if exists contacts_before_insert on public.contacts;
create trigger contacts_before_insert
  before insert on public.contacts
  for each row execute function public.contacts_before_insert();

-- ---------------------------------------------------------------------------
-- Release requests (death verification). Closed while verification_enabled = false.
-- No documents are stored: reviewers check them through official channels
-- and record only the decision.
-- ---------------------------------------------------------------------------

create table if not exists public.release_requests (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users (id) on delete cascade,
  contact_id uuid not null references public.contacts (id) on delete cascade,
  requested_by uuid not null references auth.users (id) on delete cascade,
  statement text check (length(statement) <= 1000),
  status text not null default 'pending' check (status in ('pending', 'verified', 'rejected', 'cancelled')),
  available_at timestamptz not null,
  death_verified_by uuid references auth.users (id),
  death_verified_at timestamptz,
  authority_verified_by uuid references auth.users (id),
  authority_verified_at timestamptz,
  decision_note text check (length(decision_note) <= 500),
  owner_alerted_at timestamptz, -- set by the notify function
  created_at timestamptz not null default now(),
  decided_at timestamptz
);

create unique index if not exists one_open_request_per_owner
  on public.release_requests (owner_id) where status = 'pending';

create or replace function public.is_released(p_owner uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (
    select 1
    from public.release_requests r
    join public.contacts c on c.owner_id = r.owner_id
    where r.owner_id = p_owner
      and r.status = 'verified'
      and c.status = 'accepted'
      and c.contact_user_id = auth.uid()
  )
$$;

-- ---------------------------------------------------------------------------
-- Functions the app calls (RPC)
-- ---------------------------------------------------------------------------

create or replace function public.accept_invite(p_token uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare c public.contacts;
begin
  select * into c from public.contacts where invite_token = p_token for update;
  if not found or c.status not in ('invited', 'accepted') then
    raise exception 'This invitation is no longer valid';
  end if;
  if lower(c.email) <> lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'Sign in with the email address the invitation was sent to';
  end if;
  if c.owner_id = auth.uid() then
    raise exception 'You cannot accept your own invitation';
  end if;
  update public.contacts
     set status = 'accepted', contact_user_id = auth.uid(), accepted_at = coalesce(accepted_at, now())
   where id = c.id;
  return c.id;
end $$;

create or replace function public.decline_invite(p_token uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update public.contacts
     set status = 'declined', contact_user_id = null
   where invite_token = p_token
     and status in ('invited', 'accepted')
     and lower(email) = lower(coalesce(auth.jwt() ->> 'email', ''));
  if not found then raise exception 'This invitation is no longer valid'; end if;
end $$;

create or replace function public.revoke_contact(p_contact uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update public.contacts
     set status = 'revoked', contact_user_id = null, invite_token = gen_random_uuid()
   where id = p_contact and owner_id = auth.uid();
  if not found then raise exception 'Contact not found'; end if;
  update public.release_requests set status = 'cancelled', decided_at = now()
   where contact_id = p_contact and status = 'pending';
end $$;

create or replace function public.reinvite_contact(p_contact uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare t uuid := gen_random_uuid();
begin
  update public.contacts
     set status = 'invited', contact_user_id = null, accepted_at = null, invite_token = t, invited_at = now(), invite_sent_at = null
   where id = p_contact and owner_id = auth.uid() and status in ('declined', 'revoked', 'invited');
  if not found then raise exception 'Contact not found'; end if;
  return t;
end $$;

create or replace function public.checkin()
returns timestamptz
language sql security definer set search_path = public
as $$
  update public.profiles set last_checkin_at = now(), checkin_reminded_at = null
   where id = auth.uid() returning last_checkin_at
$$;

create or replace function public.request_release(p_owner uuid, p_statement text)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  s public.app_settings;
  c public.contacts;
  rid uuid;
begin
  select * into s from public.app_settings where id = 1;
  if not s.verification_enabled then
    raise exception 'Verification is not open yet';
  end if;
  select * into c from public.contacts
   where owner_id = p_owner and contact_user_id = auth.uid() and status = 'accepted';
  if not found then raise exception 'You are not a trusted contact for this plan'; end if;
  insert into public.release_requests (owner_id, contact_id, requested_by, statement, available_at)
  values (p_owner, c.id, auth.uid(), left(p_statement, 1000), now() + make_interval(days => s.waiting_days))
  returning id into rid;
  return rid;
end $$;

create or replace function public.cancel_release(p_request uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  update public.release_requests
     set status = 'cancelled', decided_at = now(), decision_note = 'Cancelled by the plan owner'
   where id = p_request and owner_id = auth.uid() and status = 'pending';
  if not found then raise exception 'Request not found'; end if;
  update public.profiles set last_checkin_at = now() where id = auth.uid();
end $$;

-- Two different reviewers: one confirms the death, the other the requester's authority.
create or replace function public.review_release(p_request uuid, p_check text, p_approve boolean, p_note text)
returns text
language plpgsql security definer set search_path = public
as $$
declare r public.release_requests;
begin
  if not public.is_admin() then raise exception 'Not allowed'; end if;
  if p_check not in ('death', 'authority') then raise exception 'Unknown check'; end if;
  select * into r from public.release_requests where id = p_request for update;
  if not found or r.status <> 'pending' then raise exception 'Request is not pending'; end if;

  if not p_approve then
    update public.release_requests
       set status = 'rejected', decided_at = now(), decision_note = left(p_note, 500)
     where id = r.id;
    return 'rejected';
  end if;

  if now() < r.available_at then
    raise exception 'The waiting period has not ended';
  end if;

  if p_check = 'death' then
    if r.authority_verified_by = auth.uid() then raise exception 'A second reviewer must confirm this'; end if;
    update public.release_requests set death_verified_by = auth.uid(), death_verified_at = now() where id = r.id;
  else
    if r.death_verified_by = auth.uid() then raise exception 'A second reviewer must confirm this'; end if;
    update public.release_requests set authority_verified_by = auth.uid(), authority_verified_at = now() where id = r.id;
  end if;

  update public.release_requests
     set status = 'verified', decided_at = now(), decision_note = left(p_note, 500)
   where id = r.id and death_verified_by is not null and authority_verified_by is not null;
  return (select status from public.release_requests where id = r.id);
end $$;

create or replace function public.delete_my_account()
returns void
language plpgsql security definer set search_path = public, auth
as $$
begin
  delete from auth.users where id = auth.uid();
end $$;

-- ---------------------------------------------------------------------------
-- Row level security
-- ---------------------------------------------------------------------------

alter table public.app_settings enable row level security;
alter table public.admins enable row level security;
alter table public.waitlist enable row level security;
alter table public.profiles enable row level security;
alter table public.plan_items enable row level security;
alter table public.final_messages enable row level security;
alter table public.contacts enable row level security;
alter table public.release_requests enable row level security;

drop policy if exists settings_read on public.app_settings;
create policy settings_read on public.app_settings for select using (true);

drop policy if exists admins_self on public.admins;
create policy admins_self on public.admins for select using (user_id = auth.uid());

drop policy if exists waitlist_insert on public.waitlist;
create policy waitlist_insert on public.waitlist for insert with check (consent);

drop policy if exists profiles_own on public.profiles;
create policy profiles_own on public.profiles for select using (id = auth.uid() or public.is_released(id) or public.is_admin());
drop policy if exists profiles_update on public.profiles;
create policy profiles_update on public.profiles for update using (id = auth.uid()) with check (id = auth.uid());

drop policy if exists plan_read on public.plan_items;
create policy plan_read on public.plan_items for select using (owner_id = auth.uid() or public.is_released(owner_id));
drop policy if exists plan_write on public.plan_items;
create policy plan_write on public.plan_items for insert with check (owner_id = auth.uid());
drop policy if exists plan_update on public.plan_items;
create policy plan_update on public.plan_items for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists plan_delete on public.plan_items;
create policy plan_delete on public.plan_items for delete using (owner_id = auth.uid());

drop policy if exists msg_read on public.final_messages;
create policy msg_read on public.final_messages for select using (owner_id = auth.uid() or public.is_released(owner_id));
drop policy if exists msg_insert on public.final_messages;
create policy msg_insert on public.final_messages for insert with check (owner_id = auth.uid());
drop policy if exists msg_update on public.final_messages;
create policy msg_update on public.final_messages for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists msg_delete on public.final_messages;
create policy msg_delete on public.final_messages for delete using (owner_id = auth.uid());

drop policy if exists contacts_owner_read on public.contacts;
create policy contacts_owner_read on public.contacts for select using (
  owner_id = auth.uid()
  or contact_user_id = auth.uid()
  or (status = 'invited' and lower(email) = lower(coalesce(auth.jwt() ->> 'email', '')))
  or public.is_admin()
);
drop policy if exists contacts_owner_insert on public.contacts;
create policy contacts_owner_insert on public.contacts for insert with check (owner_id = auth.uid());
drop policy if exists contacts_owner_update on public.contacts;
create policy contacts_owner_update on public.contacts for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists contacts_owner_delete on public.contacts;
create policy contacts_owner_delete on public.contacts for delete using (owner_id = auth.uid());

drop policy if exists release_read on public.release_requests;
create policy release_read on public.release_requests for select using (
  owner_id = auth.uid() or requested_by = auth.uid() or public.is_admin()
);

-- ---------------------------------------------------------------------------
-- Privileges: tables are reachable only as RLS allows; sensitive columns are
-- written only through the functions above.
-- ---------------------------------------------------------------------------

revoke all on public.app_settings, public.admins, public.waitlist, public.profiles, public.plan_items,
  public.final_messages, public.contacts, public.release_requests from anon, authenticated;

grant select on public.app_settings to anon, authenticated;
grant insert (email, consent, source) on public.waitlist to anon, authenticated;
grant select on public.admins to authenticated;
grant select on public.profiles to authenticated;
grant update (full_name) on public.profiles to authenticated;
grant select, delete on public.plan_items to authenticated;
grant insert (platform_id, outcome, account_hint, note) on public.plan_items to authenticated;
grant update (outcome, account_hint, note, updated_at) on public.plan_items to authenticated;
grant select, delete on public.final_messages to authenticated;
grant insert (body) on public.final_messages to authenticated;
grant update (body, updated_at) on public.final_messages to authenticated;
grant select, delete on public.contacts to authenticated;
grant insert (name, email, relationship) on public.contacts to authenticated;
grant update (name, relationship) on public.contacts to authenticated;
grant select on public.release_requests to authenticated;

revoke all on function public.accept_invite(uuid), public.decline_invite(uuid), public.revoke_contact(uuid),
  public.reinvite_contact(uuid), public.checkin(), public.request_release(uuid, text),
  public.cancel_release(uuid), public.review_release(uuid, text, boolean, text),
  public.delete_my_account(), public.is_admin(), public.is_released(uuid) from public, anon;
grant execute on function public.accept_invite(uuid), public.decline_invite(uuid), public.revoke_contact(uuid),
  public.reinvite_contact(uuid), public.checkin(), public.request_release(uuid, text),
  public.cancel_release(uuid), public.review_release(uuid, text, boolean, text),
  public.delete_my_account(), public.is_admin(), public.is_released(uuid) to authenticated;
