-- Afterstate: check ins ("are you still here?") and custom accounts.
-- Safe to run more than once. Run after 20261215000000_afterstate_pilot.sql.
--
-- How a check in works:
--   1. The owner picks how often we ask (checkin_days) and how long we wait for an answer (grace_days).
--   2. When checkin_days have passed since the last sign in or confirmation, the daily job emails the owner.
--   3. Halfway through the grace period, a second reminder.
--   4. At the end of the grace period, the owner's accepted trusted contacts are asked to check on them.
--   5. A contact can answer "they are OK", which starts the clock again, or report the death.
-- Silence alone never opens a plan: a report and two reviewers are still required.

alter table public.profiles add column if not exists checkin_days int not null default 60 check (checkin_days in (30, 60, 90, 180));
alter table public.profiles add column if not exists grace_days int not null default 14 check (grace_days in (7, 14, 30));
alter table public.profiles add column if not exists checkin_token uuid not null default gen_random_uuid();
alter table public.profiles add column if not exists checkin_reminders int not null default 0;
alter table public.profiles add column if not exists contacts_alerted_at timestamptz;
alter table public.profiles add column if not exists ok_confirmed_by text check (length(ok_confirmed_by) <= 120);
create unique index if not exists profiles_checkin_token on public.profiles (checkin_token);

-- Accounts the owner types in themselves get platform_id custom_xxxx and a name.
alter table public.plan_items add column if not exists custom_name text check (length(custom_name) <= 80);

-- The catalog grew: a few choices were renamed. Move saved rows to the new names.
update public.plan_items set outcome = 'delete' where platform_id = 'instagram' and outcome = 'remove';
update public.plan_items set outcome = 'legacy' where platform_id = 'apple' and outcome = 'legacy_access';
update public.plan_items set outcome = 'transfer' where platform_id = 'paypal' and outcome = 'close';
update public.plan_items i set platform_id = 'gmail'
 where i.platform_id = 'google'
   and not exists (select 1 from public.plan_items j where j.owner_id = i.owner_id and j.platform_id = 'gmail');

-- Signing in, the app's "I'm here" button and cancelling a death report all reset the cycle.
create or replace function public.checkin()
returns timestamptz
language sql security definer set search_path = public
as $$
  update public.profiles
     set last_checkin_at = now(), checkin_reminded_at = null, checkin_reminders = 0,
         contacts_alerted_at = null, ok_confirmed_by = null
   where id = auth.uid() returning last_checkin_at
$$;

-- From the button in a reminder email. Works without signing in; the token changes after each use.
create or replace function public.checkin_by_token(p_token uuid)
returns timestamptz
language plpgsql security definer set search_path = public
as $$
declare t timestamptz;
begin
  update public.profiles
     set last_checkin_at = now(), checkin_reminded_at = null, checkin_reminders = 0,
         contacts_alerted_at = null, ok_confirmed_by = null, checkin_token = gen_random_uuid()
   where checkin_token = p_token
  returning last_checkin_at into t;
  if t is null then raise exception 'This link was already used or is too old'; end if;
  return t;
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
  perform public.checkin();
end $$;

-- Owners whose trusted contacts were asked to check on them, for the contact who is signed in.
create or replace function public.contact_alerts()
returns table (owner_id uuid, owner_name text, alerted_at timestamptz, last_checkin_at timestamptz)
language sql stable security definer set search_path = public
as $$
  select p.id, p.full_name, p.contacts_alerted_at, p.last_checkin_at
    from public.profiles p
    join public.contacts c on c.owner_id = p.id
   where c.contact_user_id = auth.uid() and c.status = 'accepted' and p.contacts_alerted_at is not null
$$;

-- A trusted contact says the owner is fine. The cycle starts again.
create or replace function public.contact_confirms_ok(p_owner uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare c public.contacts;
begin
  select * into c from public.contacts
   where owner_id = p_owner and contact_user_id = auth.uid() and status = 'accepted';
  if not found then raise exception 'You are not a trusted contact for this plan'; end if;
  update public.profiles
     set last_checkin_at = now(), checkin_reminded_at = null, checkin_reminders = 0,
         contacts_alerted_at = null, ok_confirmed_by = c.name
   where id = p_owner and contacts_alerted_at is not null;
  if not found then raise exception 'Nobody asked about this plan'; end if;
end $$;

-- The daily job. Moves every owner one step forward and returns the emails to send.
-- Called only by the notify function with the service role.
create or replace function public.checkin_due()
returns table (action text, owner_id uuid, owner_name text, to_email text, to_name text, token uuid, checkin_days int, grace_days int, contacts int)
language plpgsql security definer set search_path = public
as $$
declare
  p record;
  due timestamptz;
  n int;
begin
  for p in
    select pr.*, u.email
      from public.profiles pr
      join auth.users u on u.id = pr.id
     where pr.contacts_alerted_at is null
       and pr.last_checkin_at + make_interval(days => pr.checkin_days) <= now()
       and not exists (select 1 from public.release_requests r where r.owner_id = pr.id and r.status = 'verified')
     for update of pr skip locked
  loop
    due := p.last_checkin_at + make_interval(days => p.checkin_days);
    if p.checkin_reminders = 0 then
      update public.profiles set checkin_reminders = 1, checkin_reminded_at = now() where id = p.id;
      return query select 'reminder'::text, p.id, p.full_name, p.email::text, p.full_name, p.checkin_token, p.checkin_days, p.grace_days, 0;
    elsif p.checkin_reminders = 1 and now() >= due + make_interval(days => p.grace_days) / 2 then
      update public.profiles set checkin_reminders = 2, checkin_reminded_at = now() where id = p.id;
      return query select 'reminder'::text, p.id, p.full_name, p.email::text, p.full_name, p.checkin_token, p.checkin_days, p.grace_days, 0;
    elsif p.checkin_reminders >= 2 and now() >= due + make_interval(days => p.grace_days) then
      update public.profiles set checkin_reminders = 3, contacts_alerted_at = now() where id = p.id;
      select count(*) into n from public.contacts c where c.owner_id = p.id and c.status = 'accepted';
      return query
        select 'contacts_alert'::text, p.id, p.full_name, c.email::text, c.name, null::uuid, p.checkin_days, p.grace_days, n
          from public.contacts c where c.owner_id = p.id and c.status = 'accepted';
      return query select 'owner_final'::text, p.id, p.full_name, p.email::text, p.full_name, p.checkin_token, p.checkin_days, p.grace_days, n;
    end if;
  end loop;
end $$;

grant update (full_name, checkin_days, grace_days) on public.profiles to authenticated;
grant insert (platform_id, outcome, account_hint, note, custom_name) on public.plan_items to authenticated;
grant update (outcome, account_hint, note, updated_at, custom_name) on public.plan_items to authenticated;

revoke all on function public.checkin(), public.checkin_by_token(uuid), public.cancel_release(uuid),
  public.contact_alerts(), public.contact_confirms_ok(uuid), public.checkin_due() from public, anon, authenticated;
grant execute on function public.checkin(), public.cancel_release(uuid), public.contact_alerts(),
  public.contact_confirms_ok(uuid) to authenticated;
grant execute on function public.checkin_by_token(uuid) to anon, authenticated;
grant execute on function public.checkin_due() to service_role;
