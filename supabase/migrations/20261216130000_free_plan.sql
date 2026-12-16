-- Afterstate: the free plan.
-- Run after 20261216100000_purchases.sql. Safe to run more than once.
--
-- Anyone can start a free plan. A free plan:
--   * holds up to free_account_limit accounts (3),
--   * has no check ins, no trusted contacts and no delivery to them,
--   * is deleted free_days (30) after it started, unless the person buys Afterstate.
--     We email them on day free_first_warning_day (23) and free_last_warning_day (29) first.
-- Paid members and admins are never limited and never deleted.
-- People who are an accepted trusted contact for someone keep their account: only their own plan is deleted.
--
-- Every number above lives in app_settings, so it can be changed in the Table Editor without code.
-- The deletion job starts in dry run: it only lists who it would warn or delete (table free_cleanup_log)
-- and sends nothing. Switch it on with:  update public.app_settings set free_cleanup_mode = 'on';

-- ---------------------------------------------------------------------------
-- Settings
-- ---------------------------------------------------------------------------

alter table public.app_settings add column if not exists free_account_limit int not null default 3;
alter table public.app_settings add column if not exists free_days int not null default 30;
alter table public.app_settings add column if not exists free_first_warning_day int not null default 23;
alter table public.app_settings add column if not exists free_last_warning_day int not null default 29;
-- off: nothing happens. dry_run: list only, no emails, no deletion. on: warn and delete.
alter table public.app_settings add column if not exists free_cleanup_mode text not null default 'dry_run';
-- Sandbox purchases count as paid only when this is true (for testing the whole flow with test cards).
alter table public.app_settings add column if not exists count_sandbox_purchases boolean not null default false;

alter table public.app_settings drop constraint if exists app_settings_free_plan_check;
alter table public.app_settings add constraint app_settings_free_plan_check check (
  free_account_limit between 0 and 1000
  and free_days between 7 and 365
  and free_first_warning_day > 0
  and free_first_warning_day < free_last_warning_day
  and free_last_warning_day < free_days
  and free_cleanup_mode in ('off', 'dry_run', 'on')
);

-- ---------------------------------------------------------------------------
-- When each free plan started, and which warnings went out.
-- For accounts that exist when this runs, the 30 days start now (the deploy date), not at sign up.
-- ---------------------------------------------------------------------------

alter table public.profiles add column if not exists free_started_at timestamptz not null default now();
alter table public.profiles add column if not exists free_warning1_at timestamptz;
alter table public.profiles add column if not exists free_warning2_at timestamptz;

-- ---------------------------------------------------------------------------
-- Who has the full plan: admins, and anyone with a completed purchase in a counted environment.
-- ---------------------------------------------------------------------------

create or replace function public.member_of(p_user uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select p_user is not null and (
    exists (select 1 from public.admins a where a.user_id = p_user)
    or exists (
      select 1 from public.purchases pu, public.app_settings s
       where s.id = 1
         and pu.user_id = p_user
         and pu.status in ('completed', 'paid')
         and (pu.environment = 'production' or (pu.environment = 'sandbox' and s.count_sandbox_purchases))
    )
  )
$$;

-- When a free plan will be deleted: free_days after it started, but never sooner than the gaps
-- between the warnings allow (so a late first warning still gives the full notice).
create or replace function public.free_delete_on(p public.profiles, s public.app_settings)
returns timestamptz
language sql stable set search_path = public
as $$
  select greatest(
    p.free_started_at + make_interval(days => s.free_days),
    coalesce(p.free_warning2_at + make_interval(days => s.free_days - s.free_last_warning_day), '-infinity'),
    coalesce(p.free_warning1_at + make_interval(days => s.free_days - s.free_first_warning_day), '-infinity')
  )
$$;

-- What the app shows: paid or free, the limit, and when a free plan would be deleted.
create or replace function public.my_plan_status()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  s public.app_settings;
  p public.profiles;
  pu public.purchases;
  admin boolean;
begin
  if auth.uid() is null then raise exception 'Please sign in again.'; end if;
  select * into s from public.app_settings where id = 1;
  select * into p from public.profiles where id = auth.uid();
  admin := exists (select 1 from public.admins a where a.user_id = auth.uid());
  select * into pu from public.purchases x
   where x.user_id = auth.uid() and x.status in ('completed', 'paid')
     and (x.environment = 'production' or (x.environment = 'sandbox' and s.count_sandbox_purchases))
   order by x.occurred_at limit 1;
  return jsonb_build_object(
    'member', admin or pu.transaction_id is not null,
    'admin', admin,
    'purchased_at', pu.occurred_at,
    'purchase_environment', pu.environment,
    'free_account_limit', s.free_account_limit,
    'free_days', s.free_days,
    'accounts', (select count(*) from public.plan_items i where i.owner_id = auth.uid()),
    'free_started_at', p.free_started_at,
    'delete_on', case when s.free_cleanup_mode = 'off' then null else public.free_delete_on(p, s) end,
    'keeps_account', exists (select 1 from public.contacts c where c.contact_user_id = auth.uid() and c.status = 'accepted')
  );
end $$;

-- ---------------------------------------------------------------------------
-- Limits, checked in the database so the app cannot be bypassed.
-- ---------------------------------------------------------------------------

create or replace function public.plan_items_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare lim int;
begin
  if public.member_of(new.owner_id) then return new; end if;
  -- One insert at a time per person, so two quick saves cannot both slip past the limit.
  perform 1 from public.profiles where id = new.owner_id for update;
  select free_account_limit into lim from public.app_settings where id = 1;
  if (select count(*) from public.plan_items where owner_id = new.owner_id) >= lim then
    raise exception 'The free plan holds up to % accounts. Buy Afterstate to add more.', lim;
  end if;
  return new;
end $$;

drop trigger if exists plan_items_before_insert on public.plan_items;
create trigger plan_items_before_insert
  before insert on public.plan_items
  for each row execute function public.plan_items_before_insert();

-- Same as before, plus: trusted contacts come with the full plan.
create or replace function public.contacts_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if not public.member_of(new.owner_id) then
    raise exception 'Trusted contacts come with the full plan. Buy Afterstate to invite someone.';
  end if;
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

create or replace function public.reinvite_contact(p_contact uuid)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare t uuid := gen_random_uuid();
begin
  if not public.member_of(auth.uid()) then
    raise exception 'Trusted contacts come with the full plan. Buy Afterstate to invite someone.';
  end if;
  update public.contacts
     set status = 'invited', contact_user_id = null, accepted_at = null, invite_token = t, invited_at = now(), invite_sent_at = null
   where id = p_contact and owner_id = auth.uid() and status in ('declined', 'revoked', 'invited');
  if not found then raise exception 'Contact not found'; end if;
  return t;
end $$;

-- Delivery is part of the full plan: a death report can only be made for a paid plan.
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
  if not public.member_of(p_owner) then
    raise exception 'This plan is not active, so a death report cannot be made for it.';
  end if;
  insert into public.release_requests (owner_id, contact_id, requested_by, statement, available_at)
  values (p_owner, c.id, auth.uid(), left(p_statement, 1000), now() + make_interval(days => s.waiting_days))
  returning id into rid;
  return rid;
end $$;

-- Check ins run only for paid plans. Otherwise unchanged from 20261215120000_checkins_and_catalog.sql.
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
       and public.member_of(pr.id)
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

-- ---------------------------------------------------------------------------
-- The daily clean up of unpaid free plans. Called by the notify function (service role) after check ins.
-- ---------------------------------------------------------------------------

create table if not exists public.free_cleanup_log (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  mode text not null,
  action text not null,     -- dry run: would_warn_1, would_warn_2, would_delete. On: warning_1, warning_2, deleted
  user_id uuid,             -- kept after deletion on purpose, as a record of what was deleted
  email text,
  scope text not null,      -- account: the whole account. plan: only their own plan (they are someone's trusted contact)
  free_started_at timestamptz,
  delete_on timestamptz
);
alter table public.free_cleanup_log enable row level security;
revoke all on public.free_cleanup_log from anon, authenticated;
grant select, insert on public.free_cleanup_log to service_role;

-- A day's run happens at one moment (09:00 UTC), so each step is due from 12 hours before its exact time.
-- Without this, a plan started at 14:00 would wait an extra day at every step.
create or replace function public.free_cleanup()
returns table (action text, user_id uuid, email text, full_name text, scope text, delete_on timestamptz, free_days int, mode text)
language plpgsql security definer set search_path = public, auth
as $$
#variable_conflict use_column
declare
  s public.app_settings;
  p record;
  slack constant interval := interval '12 hours';
  d1 timestamptz; d2 timestamptz; d3 timestamptz;
  v_scope text;
  v_action text;
  v_delete_on timestamptz;
begin
  select * into s from public.app_settings where id = 1;
  if s.free_cleanup_mode = 'off' then return; end if;

  for p in
    select pr.*, u.email as u_email,
           exists (select 1 from public.contacts c where c.contact_user_id = pr.id and c.status = 'accepted') as is_contact,
           (exists (select 1 from public.plan_items i where i.owner_id = pr.id)
             or exists (select 1 from public.final_messages m where m.owner_id = pr.id)
             or exists (select 1 from public.contacts c where c.owner_id = pr.id)) as has_plan
      from public.profiles pr
      join auth.users u on u.id = pr.id
     where not public.member_of(pr.id)
       and not exists (select 1 from public.release_requests r where r.owner_id = pr.id and r.status in ('pending', 'verified'))
       and not exists (select 1 from public.release_requests r where r.requested_by = pr.id and r.status = 'pending')
     order by pr.free_started_at
     for update of pr skip locked
  loop
    -- A trusted contact with nothing of their own: nothing to delete, and their account must stay.
    if p.is_contact and not p.has_plan then continue; end if;
    v_scope := case when p.is_contact then 'plan' else 'account' end;
    d1 := p.free_started_at + make_interval(days => s.free_first_warning_day);
    d2 := p.free_started_at + make_interval(days => s.free_last_warning_day);
    d3 := p.free_started_at + make_interval(days => s.free_days);
    v_action := null;

    if s.free_cleanup_mode = 'dry_run' then
      -- What would happen by age alone. Nothing is changed, nothing is sent.
      if now() >= d3 - slack then v_action := 'would_delete';
      elsif now() >= d2 - slack then v_action := 'would_warn_2';
      elsif now() >= d1 - slack then v_action := 'would_warn_1';
      end if;
      v_delete_on := d3;

    elsif p.free_warning1_at is null then
      if now() >= d1 - slack then
        update public.profiles set free_warning1_at = now() where id = p.id;
        v_action := 'warning_1';
        v_delete_on := greatest(d3, now() + make_interval(days => s.free_days - s.free_first_warning_day));
      end if;

    elsif p.free_warning2_at is null then
      if now() >= d2 - slack
         and now() >= p.free_warning1_at + make_interval(days => s.free_last_warning_day - s.free_first_warning_day) - slack then
        update public.profiles set free_warning2_at = now() where id = p.id;
        v_action := 'warning_2';
        v_delete_on := greatest(d3, now() + make_interval(days => s.free_days - s.free_last_warning_day));
      end if;

    elsif now() >= d3 - slack
          and now() >= p.free_warning2_at + make_interval(days => s.free_days - s.free_last_warning_day) - slack then
      v_action := 'deleted';
      v_delete_on := now();
      if v_scope = 'account' then
        -- Cascades to the profile, plan, message, contacts and their invitations. Paid check repeated here on purpose.
        delete from auth.users au where au.id = p.id and not public.member_of(p.id);
      else
        delete from public.plan_items i where i.owner_id = p.id;
        delete from public.final_messages m where m.owner_id = p.id;
        delete from public.contacts c where c.owner_id = p.id;
        -- If they start a plan again, it gets a new 30 days.
        update public.profiles
           set free_started_at = now(), free_warning1_at = null, free_warning2_at = null
         where id = p.id;
      end if;
    end if;

    if v_action is not null then
      insert into public.free_cleanup_log (mode, action, user_id, email, scope, free_started_at, delete_on)
      values (s.free_cleanup_mode, v_action, p.id, p.u_email, v_scope, p.free_started_at, v_delete_on);
      return query select v_action, p.id, p.u_email::text, p.full_name, v_scope, v_delete_on, s.free_days, s.free_cleanup_mode;
    end if;
  end loop;
end $$;

-- If a warning email could not be sent, forget that it was sent, so tomorrow's run tries again
-- and the deletion waits for it.
create or replace function public.free_warning_failed(p_user uuid, p_stage int)
returns void
language sql security definer set search_path = public
as $$
  update public.profiles
     set free_warning1_at = case when p_stage = 1 then null else free_warning1_at end,
         free_warning2_at = case when p_stage = 2 then null else free_warning2_at end
   where id = p_user
$$;

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function public.member_of(uuid), public.free_delete_on(public.profiles, public.app_settings),
  public.my_plan_status(), public.plan_items_before_insert(), public.free_cleanup(),
  public.free_warning_failed(uuid, int) from public, anon, authenticated;
grant execute on function public.my_plan_status() to authenticated;
grant execute on function public.member_of(uuid), public.free_cleanup(), public.free_warning_failed(uuid, int) to service_role;

-- These were replaced above; keep their earlier grants explicit.
revoke all on function public.reinvite_contact(uuid), public.request_release(uuid, text), public.checkin_due() from public, anon;
grant execute on function public.reinvite_contact(uuid), public.request_release(uuid, text) to authenticated;
revoke all on function public.checkin_due() from authenticated;
grant execute on function public.checkin_due() to service_role;
