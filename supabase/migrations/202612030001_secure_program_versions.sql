-- Limit version snapshots to their coach, assigned client, or owner of an own program.
create or replace function public.app_can_read_program_version(target_version uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.app_access_is_valid() and exists (
    select 1
    from public.program_versions pv
    join public.programs p on p.id = pv.program_id
    where pv.id = target_version
      and (
        (p.trainer_link_id = public.app_current_link_id()
          and public.app_current_role() in ('user', 'owner'))
        or (p.program_type = 'own'
          and p.client_link_id = public.app_current_link_id())
        or exists (
          select 1
          from public.client_program_assignments assignment
          where assignment.program_id = p.id
            and assignment.program_version_id = pv.id
            and assignment.client_link_id = public.app_current_link_id()
            and assignment.active
        )
      )
  );
$$;

revoke all on function public.app_can_read_program_version(uuid) from public, anon;
grant execute on function public.app_can_read_program_version(uuid) to authenticated;

drop policy if exists program_versions_read on public.program_versions;
drop policy if exists program_versions_trainer_write on public.program_versions;
create policy program_versions_read on public.program_versions
  for select to authenticated
  using (public.app_can_read_program_version(id));

drop policy if exists program_version_days_read on public.program_version_days;
create policy program_version_days_read on public.program_version_days
  for select to authenticated
  using (public.app_can_read_program_version(program_version_id));

drop policy if exists program_version_items_read on public.program_version_items;
create policy program_version_items_read on public.program_version_items
  for select to authenticated
  using (
    exists (
      select 1
      from public.program_version_days day
      where day.id = program_version_day_id
        and public.app_can_read_program_version(day.program_version_id)
    )
  );
