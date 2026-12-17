-- After a death report is verified, a trusted contact needs only the owner's name.
-- Until now the profiles read rule let them read the owner's whole profile row,
-- including check in settings and the private check in link code. This closes that.
--
-- Safe to run more than once.

-- 1. The owner's name, and nothing else, for a trusted contact whose plan has been released.
create or replace function public.released_owner_name(p_owner uuid)
returns text
language sql stable security definer set search_path = public
as $$
  select p.full_name
    from public.profiles p
   where p.id = p_owner
     and public.is_released(p_owner)
$$;

revoke all on function public.released_owner_name(uuid) from public, anon;
grant execute on function public.released_owner_name(uuid) to authenticated;

-- 2. Profiles: only the owner (and the admin) can read a profile row.
drop policy if exists profiles_own on public.profiles;
create policy profiles_own on public.profiles for select using (id = auth.uid() or public.is_admin());
