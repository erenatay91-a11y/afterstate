-- Afterstate: "Gift it to a parent".
-- Safe to run more than once. Run after 20261215120000_checkins_and_catalog.sql.
--
-- Today a gift is a warm invitation: the giver enters the parent's name and email,
-- and the notify function emails the parent a link to set up their own plan.
-- Payment is not wired yet. When a payment provider is chosen, a paid gift will move
-- from status 'invited' to 'paid' through the provider's webhook (service role only),
-- and payment_ref will hold the provider's order id.

create table if not exists public.gifts (
  id uuid primary key default gen_random_uuid(),
  giver_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  giver_name text check (length(giver_name) <= 120),
  recipient_name text not null check (length(recipient_name) between 1 and 120),
  recipient_email text not null check (recipient_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(recipient_email) <= 254),
  relationship text check (length(relationship) <= 60),
  note text check (length(note) <= 600),
  status text not null default 'invited' check (status in ('invited', 'paid', 'redeemed', 'cancelled')),
  payment_ref text check (length(payment_ref) <= 200),
  created_at timestamptz not null default now(),
  sent_at timestamptz -- set by the notify function; one mail per gift
);

create index if not exists gifts_giver on public.gifts (giver_id, created_at);

drop trigger if exists gifts_lowercase on public.gifts;
create or replace function public.gifts_lowercase_email()
returns trigger
language plpgsql set search_path = public
as $$
begin
  new.recipient_email := lower(trim(new.recipient_email));
  return new;
end $$;
create trigger gifts_lowercase before insert or update of recipient_email on public.gifts
  for each row execute function public.gifts_lowercase_email();

-- Limits, so the gift form cannot be used to send mail to strangers in bulk.
create or replace function public.gifts_before_insert()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if (select count(*) from public.gifts where giver_id = new.giver_id and created_at > now() - interval '1 day') >= 3 then
    raise exception 'You can send up to 3 gifts a day. Please try again tomorrow.';
  end if;
  if (select count(*) from public.gifts where giver_id = new.giver_id) >= 20 then
    raise exception 'You have sent the most gifts one account can send. Please write to us.';
  end if;
  if lower(trim(new.recipient_email)) = lower(coalesce(auth.jwt() ->> 'email', '')) then
    raise exception 'That is your own email address. Enter the email of the person you are gifting.';
  end if;
  if exists (select 1 from public.gifts where giver_id = new.giver_id and recipient_email = lower(trim(new.recipient_email)) and status <> 'cancelled') then
    raise exception 'You already sent a gift to this email.';
  end if;
  new.giver_name := (select full_name from public.profiles where id = new.giver_id);
  new.status := 'invited';
  new.payment_ref := null;
  new.sent_at := null;
  return new;
end $$;

drop trigger if exists gifts_before_insert on public.gifts;
create trigger gifts_before_insert
  before insert on public.gifts
  for each row execute function public.gifts_before_insert();

alter table public.gifts enable row level security;

drop policy if exists gifts_giver_read on public.gifts;
create policy gifts_giver_read on public.gifts for select using (giver_id = auth.uid());
drop policy if exists gifts_giver_insert on public.gifts;
create policy gifts_giver_insert on public.gifts for insert with check (giver_id = auth.uid());
drop policy if exists gifts_giver_delete on public.gifts;
create policy gifts_giver_delete on public.gifts for delete using (giver_id = auth.uid() and status = 'invited' and sent_at is null);

revoke all on public.gifts from anon, authenticated;
grant select, delete on public.gifts to authenticated;
grant insert (recipient_name, recipient_email, relationship, note) on public.gifts to authenticated;
grant all on public.gifts to service_role;
