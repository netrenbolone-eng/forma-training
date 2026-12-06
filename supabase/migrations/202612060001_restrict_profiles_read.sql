-- profiles_read_all (202611290000) allowed every authenticated user -- including anonymous sessions --
-- to read full_name and email of ALL profiles. Replace it with a relationship-based read policy.
-- Own profile access stays covered by profiles_own (FOR ALL, auth.uid() = id).

drop policy if exists profiles_read_all on public.profiles;

create or replace function public.app_can_read_profile(target uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select auth.uid() is not null
    and public.app_access_is_valid()
    and exists (
      select 1
      from public.access_links l
      where l.user_id = target
        and (
          l.id = public.app_current_link_id()          -- the caller's own link
          or l.owner_id = public.app_current_link_id() -- caller's direct clients / users
          or l.id = (select p.owner_id from public.access_links p
                     where p.id = public.app_current_link_id()) -- caller's trainer / owner
        )
    );
$$;

revoke all on function public.app_can_read_profile(uuid) from public, anon;
grant execute on function public.app_can_read_profile(uuid) to authenticated;

drop policy if exists profiles_read_related on public.profiles;
create policy profiles_read_related on public.profiles
  for select to authenticated
  using (public.app_can_read_profile(id));
