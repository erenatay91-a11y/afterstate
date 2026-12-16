-- Afterstate: gifts and family plans.
-- Run after 20261216170000_welcome_email.sql. Safe to run more than once.
--
-- A purchase is one of three kinds:
--   self    the buyer's own plan (as before). The buyer gets the full plan.
--   gift    one plan bought for someone else, at the single plan price. The buyer gets one code.
--   family  a family plan for 2 or 3 people. The buyer gets one code per place, and can use one themselves.
-- A code is used once, by one account. Using it gives that account the full plan, like a purchase.
-- The paddle-webhook function decides the kind (family from the price, gift from the checkout's custom data)
-- and calls issue_codes(); people use a code through the same function (redeem_code).
-- revoked_at: set it in the Table Editor after a refund, and the code stops working (and stops giving the plan).

alter table public.purchases add column if not exists kind text not null default 'self';
alter table public.purchases add column if not exists seats int not null default 1;
alter table public.purchases add column if not exists gift_to text;        -- who it is for, as the buyer wrote it (first name)
alter table public.purchases add column if not exists gift_message text;   -- optional note from the buyer to the person
alter table public.purchases drop constraint if exists purchases_kind_check;
alter table public.purchases add constraint purchases_kind_check check (
  kind in ('self', 'gift', 'family') and seats between 1 and 10
  and (kind = 'family' or seats = 1)
  and length(coalesce(gift_to, '')) <= 60 and length(coalesce(gift_message, '')) <= 500
);

create table if not exists public.plan_codes (
  code text primary key check (code ~ '^[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}-[2-9A-HJ-NP-Z]{4}$'),
  transaction_id text not null references public.purchases (transaction_id) on delete cascade,
  seat int not null check (seat between 1 and 10),
  kind text not null check (kind in ('gift', 'family')),
  environment text not null check (environment in ('sandbox', 'production')),
  buyer_id uuid references auth.users (id) on delete set null,
  redeemed_by uuid unique references auth.users (id) on delete set null,
  redeemed_at timestamptz,
  revoked_at timestamptz,
  welcome_claimed_at timestamptz,
  welcome_sent_at timestamptz,
  created_at timestamptz not null default now(),
  unique (transaction_id, seat)
);
create index if not exists plan_codes_buyer_idx on public.plan_codes (buyer_id);

alter table public.plan_codes enable row level security;
-- Buyers see their own codes and whether each was used (never by whom). A person sees the code they used.
drop policy if exists plan_codes_own on public.plan_codes;
create policy plan_codes_own on public.plan_codes for select
  using (buyer_id = auth.uid() or redeemed_by = auth.uid() or public.is_admin());
revoke all on public.plan_codes from anon, authenticated;
grant select (code, transaction_id, seat, kind, environment, redeemed_at, revoked_at, created_at) on public.plan_codes to authenticated;
grant select, insert, update on public.plan_codes to service_role;

-- ---------------------------------------------------------------------------
-- Who has the full plan: admins, a completed purchase of their own, or a code they used.
-- ---------------------------------------------------------------------------

create or replace function public.code_counts(c public.plan_codes)
returns boolean
language sql stable security definer set search_path = public
as $$
  select c.revoked_at is null and exists (
    select 1 from public.purchases pu, public.app_settings s
     where s.id = 1 and pu.transaction_id = c.transaction_id and pu.status in ('completed', 'paid')
       and (pu.environment = 'production' or (pu.environment = 'sandbox' and s.count_sandbox_purchases))
  )
$$;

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
         and pu.kind = 'self'
         and pu.status in ('completed', 'paid')
         and (pu.environment = 'production' or (pu.environment = 'sandbox' and s.count_sandbox_purchases))
    )
    or exists (select 1 from public.plan_codes c where c.redeemed_by = p_user and public.code_counts(c))
  )
$$;

create or replace function public.my_plan_status()
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  s public.app_settings;
  p public.profiles;
  pu public.purchases;
  c public.plan_codes;
  admin boolean;
  buyer boolean;
begin
  if auth.uid() is null then raise exception 'Please sign in again.'; end if;
  select * into s from public.app_settings where id = 1;
  select * into p from public.profiles where id = auth.uid();
  admin := exists (select 1 from public.admins a where a.user_id = auth.uid());
  select * into pu from public.purchases x
   where x.user_id = auth.uid() and x.kind = 'self' and x.status in ('completed', 'paid')
     and (x.environment = 'production' or (x.environment = 'sandbox' and s.count_sandbox_purchases))
   order by x.occurred_at limit 1;
  select * into c from public.plan_codes x where x.redeemed_by = auth.uid() and public.code_counts(x) limit 1;
  buyer := exists (select 1 from public.plan_codes x where x.buyer_id = auth.uid());
  return jsonb_build_object(
    'member', admin or pu.transaction_id is not null or c.code is not null,
    'admin', admin,
    'purchased_at', coalesce(pu.occurred_at, c.redeemed_at),
    'purchase_environment', coalesce(pu.environment, c.environment),
    'via', case when pu.transaction_id is not null then 'purchase' when c.code is not null then c.kind when admin then 'admin' end,
    'gift_from', case when pu.transaction_id is null and c.code is not null and c.buyer_id is distinct from auth.uid()
                      then (select nullif(trim(full_name), '') from public.profiles where id = c.buyer_id) end,
    'buyer', buyer,
    'free_account_limit', s.free_account_limit,
    'free_days', s.free_days,
    'accounts', (select count(*) from public.plan_items i where i.owner_id = auth.uid()),
    'free_started_at', p.free_started_at,
    'delete_on', case when s.free_cleanup_mode = 'off' then null else public.free_delete_on(p, s) end,
    'keeps_account', buyer or exists (select 1 from public.contacts x where x.contact_user_id = auth.uid() and x.status = 'accepted'),
    'keeps_reason', case when buyer then 'buyer'
                         when exists (select 1 from public.contacts x where x.contact_user_id = auth.uid() and x.status = 'accepted') then 'contact' end
  );
end $$;

-- ---------------------------------------------------------------------------
-- Codes: made by the webhook after payment, used by people through the webhook function.
-- ---------------------------------------------------------------------------

-- Letters and digits that cannot be mixed up (no 0, O, 1, I, L).
create or replace function public.new_plan_code()
returns text
language plpgsql volatile set search_path = public
as $$
declare
  a constant text := '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
  b bytea := gen_random_bytes(12);
  out text := '';
begin
  for i in 0..11 loop
    if i in (4, 8) then out := out || '-'; end if;
    out := out || substr(a, (get_byte(b, i) % length(a)) + 1, 1);
  end loop;
  return out;
end $$;

-- Makes the missing codes for a gift or family purchase (one per place) and returns all of them.
-- Running it again for the same purchase makes nothing new.
create or replace function public.issue_codes(p_txn text)
returns table (code text, seat int)
language plpgsql security definer set search_path = public
as $$
#variable_conflict use_column
declare
  pu public.purchases;
  n int;
  tries int;
begin
  select * into pu from public.purchases where transaction_id = p_txn for update;
  if not found then raise exception 'Purchase not found'; end if;
  if pu.kind not in ('gift', 'family') then return; end if;
  for n in 1..pu.seats loop
    if not exists (select 1 from public.plan_codes x where x.transaction_id = p_txn and x.seat = n) then
      tries := 0;
      loop
        begin
          insert into public.plan_codes (code, transaction_id, seat, kind, environment, buyer_id)
          values (public.new_plan_code(), p_txn, n, pu.kind, pu.environment, pu.user_id);
          exit;
        exception when unique_violation then
          tries := tries + 1;
          if tries > 5 then raise; end if;
        end;
      end loop;
    end if;
  end loop;
  return query select x.code, x.seat from public.plan_codes x where x.transaction_id = p_txn order by x.seat;
end $$;

-- Uses a code for one account. Called by the webhook function with the signed in person's id.
-- Using the same code again from the same account is fine and changes nothing.
create or replace function public.redeem_code(p_user uuid, p_code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  c public.plan_codes;
  s public.app_settings;
  v text := upper(regexp_replace(coalesce(p_code, ''), '[^A-Za-z0-9]', '', 'g'));
begin
  if p_user is null then raise exception 'Please sign in again.'; end if;
  if length(v) <> 12 then raise exception 'That code does not look right. It has 12 letters and numbers, like ABCD-EFGH-JKMN.'; end if;
  v := substr(v, 1, 4) || '-' || substr(v, 5, 4) || '-' || substr(v, 9, 4);
  select * into s from public.app_settings where id = 1;
  select * into c from public.plan_codes where code = v for update;
  if not found then raise exception 'We could not find that code. Check it and try again.'; end if;
  if c.redeemed_by = p_user then
    return jsonb_build_object('code', c.code, 'kind', c.kind, 'transaction_id', c.transaction_id, 'already', true);
  end if;
  if c.redeemed_at is not null then raise exception 'This code has already been used.'; end if;
  if c.revoked_at is not null then raise exception 'This code no longer works. Write to hello@afterstate.xyz if you think that is wrong.'; end if;
  if c.environment = 'sandbox' and not s.count_sandbox_purchases then
    raise exception 'This is a test code from the sandbox. It does not work on the live site.';
  end if;
  if not public.code_counts(c) then raise exception 'This code is not active yet. Please try again in a few minutes.'; end if;
  if exists (select 1 from public.plan_codes x where x.redeemed_by = p_user) then
    raise exception 'You have already used a code. Pass this one to someone else.';
  end if;
  if public.member_of(p_user) then
    raise exception 'You already have the full plan, so this code would be wasted. Pass it to someone else.';
  end if;
  update public.plan_codes set redeemed_by = p_user, redeemed_at = now() where code = v;
  return jsonb_build_object('code', c.code, 'kind', c.kind, 'transaction_id', c.transaction_id, 'already', false);
end $$;

-- ---------------------------------------------------------------------------
-- Free plan clean up: gift and family buyers keep their account, like trusted contacts
-- (only their own unpaid plan is deleted), so they can still see their codes.
-- Otherwise unchanged from 20261216130000_free_plan.sql.
-- ---------------------------------------------------------------------------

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
           (exists (select 1 from public.contacts c where c.contact_user_id = pr.id and c.status = 'accepted')
             or exists (select 1 from public.plan_codes pc where pc.buyer_id = pr.id)) as is_contact,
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
    -- A trusted contact (or gift buyer) with nothing of their own: nothing to delete, and their account must stay.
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

-- ---------------------------------------------------------------------------
-- Privileges
-- ---------------------------------------------------------------------------

revoke all on function public.code_counts(public.plan_codes), public.member_of(uuid), public.my_plan_status(),
  public.new_plan_code(), public.issue_codes(text), public.redeem_code(uuid, text), public.free_cleanup()
  from public, anon, authenticated;
grant execute on function public.my_plan_status() to authenticated;

grant execute on function public.code_counts(public.plan_codes) to service_role;
grant execute on function public.member_of(uuid), public.new_plan_code(), public.issue_codes(text),
  public.redeem_code(uuid, text), public.free_cleanup() to service_role;
