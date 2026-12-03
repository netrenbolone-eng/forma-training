-- User-created exercises are private to their creator and programs that use them.
alter table public.exercises
  add column if not exists owner_link_id uuid references public.access_links(id) on delete cascade,
  add column if not exists media_type text,
  add column if not exists media_path text,
  add column if not exists video_url text;

alter table public.exercises
  drop constraint if exists exercises_custom_media_fields;

alter table public.exercises
  add constraint exercises_custom_media_fields check (
    (owner_link_id is null and media_type is null and media_path is null and video_url is null)
    or (
      owner_link_id is not null
      and (
        (media_type = 'atlas' and media_path is null and video_url is null)
        or (media_type = 'image' and media_path is not null and video_url is null)
        or (media_type = 'video' and media_path is null and video_url ~ '^https://')
      )
    )
  );

create index if not exists exercises_owner_link_idx on public.exercises(owner_link_id) where owner_link_id is not null;

create or replace function public.app_can_access_custom_exercise(target_exercise_id text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.exercises e
    where e.id = target_exercise_id
      and (
        e.owner_link_id is null
        or e.owner_link_id = public.app_current_link_id()
        or public.app_current_role() = 'owner'
        or exists (
          select 1
          from public.program_items item
          join public.program_days day on day.id = item.program_day_id
          join public.programs program on program.id = day.program_id
          where item.exercise_id = e.id
            and program.trainer_link_id = e.owner_link_id
            and (program.trainer_link_id = public.app_current_link_id()
              or program.client_link_id = public.app_current_link_id())
        )
        or exists (
          select 1
          from public.client_program_assignments assignment
          join public.program_version_days day on day.program_version_id = assignment.program_version_id
          join public.program_version_items item on item.program_version_day_id = day.id
          where item.exercise_id = e.id
            and assignment.trainer_link_id = e.owner_link_id
            and assignment.client_link_id = public.app_current_link_id()
            and assignment.active
        )
      )
  );
$$;

revoke all on function public.app_can_access_custom_exercise(text) from public, anon;
grant execute on function public.app_can_access_custom_exercise(text) to authenticated;

drop policy if exists exercises_read on public.exercises;
create policy exercises_read on public.exercises
  for select to anon, authenticated
  using (owner_link_id is null or (auth.uid() is not null and public.app_can_access_custom_exercise(id)));

create policy exercises_custom_insert on public.exercises
  for insert to authenticated
  with check (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and owner_link_id = public.app_current_link_id()
  );

create policy exercises_custom_update on public.exercises
  for update to authenticated
  using (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and owner_link_id is not null
    and (owner_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
  )
  with check (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and owner_link_id is not null
    and (owner_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
  );

create policy exercises_custom_delete on public.exercises
  for delete to authenticated
  using (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and owner_link_id is not null
    and (owner_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
  );

grant insert, update, delete on public.exercises to authenticated;

-- The owner can manage application programs; other users remain limited to
-- programs they create for themselves or their own clients.
drop policy if exists programs_insert on public.programs;
drop policy if exists programs_update on public.programs;
drop policy if exists programs_delete on public.programs;
create policy programs_insert on public.programs
  for insert to authenticated
  with check (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and trainer_link_id = public.app_current_link_id()
    and (client_link_id = public.app_current_link_id() or public.app_is_trainer_client(client_link_id))
  );
create policy programs_update on public.programs
  for update to authenticated
  using (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and (trainer_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
  )
  with check (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and (trainer_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
  );
create policy programs_delete on public.programs
  for delete to authenticated
  using (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and (trainer_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
  );

drop policy if exists program_days_write on public.program_days;
create policy program_days_write on public.program_days
  for all to authenticated
  using (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and exists (
      select 1 from public.programs program
      where program.id = program_id
        and (program.trainer_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
    )
  )
  with check (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and exists (
      select 1 from public.programs program
      where program.id = program_id
        and (program.trainer_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
    )
  );

drop policy if exists program_items_write on public.program_items;
create policy program_items_write on public.program_items
  for all to authenticated
  using (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and exists (
      select 1
      from public.program_days day
      join public.programs program on program.id = day.program_id
      where day.id = program_day_id
        and (program.trainer_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
    )
  )
  with check (
    public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and exists (
      select 1
      from public.program_days day
      join public.programs program on program.id = day.program_id
      where day.id = program_day_id
        and (program.trainer_link_id = public.app_current_link_id() or public.app_current_role() = 'owner')
    )
  );

drop policy if exists programs_owner_read on public.programs;
create policy programs_owner_read on public.programs
  for select to authenticated
  using (public.app_access_is_valid() and public.app_current_role() = 'owner');
drop policy if exists program_days_owner_read on public.program_days;
create policy program_days_owner_read on public.program_days
  for select to authenticated
  using (public.app_access_is_valid() and public.app_current_role() = 'owner');
drop policy if exists program_items_owner_read on public.program_items;
create policy program_items_owner_read on public.program_items
  for select to authenticated
  using (public.app_access_is_valid() and public.app_current_role() = 'owner');

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('custom-exercise-media', 'custom-exercise-media', false, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do update
set public = false,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists custom_exercise_media_read on storage.objects;
create policy custom_exercise_media_read on storage.objects
  for select to authenticated
  using (
    bucket_id = 'custom-exercise-media'
    and exists (
      select 1
      from public.exercises exercise
      where exercise.media_path = storage.objects.name
        and public.app_can_access_custom_exercise(exercise.id)
    )
  );

drop policy if exists custom_exercise_media_insert on storage.objects;
create policy custom_exercise_media_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'custom-exercise-media'
    and split_part(name, '/', 1) = public.app_current_link_id()::text
    and public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
  );

drop policy if exists custom_exercise_media_update on storage.objects;
create policy custom_exercise_media_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'custom-exercise-media'
    and split_part(name, '/', 1) = public.app_current_link_id()::text
    and public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
  )
  with check (
    bucket_id = 'custom-exercise-media'
    and split_part(name, '/', 1) = public.app_current_link_id()::text
    and public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
  );

drop policy if exists custom_exercise_media_delete on storage.objects;
create policy custom_exercise_media_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'custom-exercise-media'
    and public.app_access_is_valid()
    and public.app_current_role() in ('owner', 'user')
    and (
      split_part(name, '/', 1) = public.app_current_link_id()::text
      or public.app_current_role() = 'owner'
    )
  );
