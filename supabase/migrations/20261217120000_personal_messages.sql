-- Personal messages: a few words from the plan owner for one trusted contact.
-- Each contact can read only their own, and only after the owner's death is verified.
-- The owner can write, change and delete them at any time. Safe to run more than once.

create table if not exists public.personal_messages (
  contact_id uuid primary key references public.contacts (id) on delete cascade,
  owner_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 2000),
  updated_at timestamptz not null default now()
);
create index if not exists personal_messages_owner on public.personal_messages (owner_id);

-- A message can only be written for a contact in the writer's own plan.
create or replace function public.personal_messages_check()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    new.contact_id := old.contact_id;
    new.owner_id := old.owner_id;
  end if;
  if not exists (select 1 from public.contacts c where c.id = new.contact_id and c.owner_id = new.owner_id) then
    raise exception 'That trusted contact is not in your plan';
  end if;
  new.updated_at := now();
  return new;
end $$;

drop trigger if exists personal_messages_check on public.personal_messages;
create trigger personal_messages_check before insert or update on public.personal_messages
  for each row execute function public.personal_messages_check();

alter table public.personal_messages enable row level security;

drop policy if exists pmsg_read on public.personal_messages;
create policy pmsg_read on public.personal_messages for select using (
  owner_id = auth.uid()
  or (
    public.is_released(owner_id)
    and exists (
      select 1 from public.contacts c
      where c.id = contact_id and c.contact_user_id = auth.uid() and c.status = 'accepted'
    )
  )
);
drop policy if exists pmsg_insert on public.personal_messages;
create policy pmsg_insert on public.personal_messages for insert with check (owner_id = auth.uid());
drop policy if exists pmsg_update on public.personal_messages;
create policy pmsg_update on public.personal_messages for update using (owner_id = auth.uid()) with check (owner_id = auth.uid());
drop policy if exists pmsg_delete on public.personal_messages;
create policy pmsg_delete on public.personal_messages for delete using (owner_id = auth.uid());

revoke all on public.personal_messages from anon, authenticated;
grant select, delete on public.personal_messages to authenticated;
grant insert (contact_id, body) on public.personal_messages to authenticated;
grant update (body) on public.personal_messages to authenticated;
