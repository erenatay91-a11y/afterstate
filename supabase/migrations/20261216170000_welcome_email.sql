-- Afterstate: welcome email with the membership certificate, sent once per purchase.
-- Run after 20261216130000_free_plan.sql. Safe to run more than once.
--
-- The paddle-webhook function claims a purchase (welcome_claimed_at) before it sends, and marks it
-- (welcome_sent_at) after Resend accepts the email, so a retried webhook never sends twice.
-- Purchases made before this change are marked as handled, so nobody gets a late welcome email
-- if Paddle ever replays an old event. This happens only once, when the columns are first added.

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'purchases' and column_name = 'welcome_sent_at'
  ) then
    alter table public.purchases add column welcome_sent_at timestamptz;
    alter table public.purchases add column welcome_claimed_at timestamptz;
    update public.purchases set welcome_sent_at = created_at;
  end if;
end $$;
