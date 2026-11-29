-- FORMA v2: program types, version snapshots, workout context.
-- Runs after 202611290002_books_search_func.sql.

-- 1. Program type separation (own vs coach) + source link
alter table public.programs add column if not exists program_type text not null default 'own' check (program_type in ('own','coach'));
alter table public.programs add column if not exists source_program_id uuid references public.programs(id) on delete set null;
create index if not exists programs_type_idx on public.programs(program_type);
create index if not exists programs_source_idx on public.programs(source_program_id);

-- Existing programs created by a user for themselves are 'own'
update public.programs set program_type = 'own' where program_type is null;

-- 2. Program version snapshots
create table if not exists public.program_versions (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.programs(id) on delete cascade,
  version_number integer not null,
  title text not null,
  description text,
  created_at timestamptz not null default now(),
  created_by_link_id uuid references public.access_links(id),
  is_published boolean not null default false,
  published_at timestamptz,
  unique (program_id, version_number)
);
create index if not exists program_versions_program_idx on public.program_versions(program_id);
create index if not exists program_versions_published_idx on public.program_versions(program_id, is_published);

create table if not exists public.program_version_days (
  id uuid primary key default gen_random_uuid(),
  program_version_id uuid not null references public.program_versions(id) on delete cascade,
  day_index integer not null,
  title text not null,
  sort_order integer not null default 0,
  unique (program_version_id, day_index)
);
create index if not exists program_version_days_version_idx on public.program_version_days(program_version_id);

create table if not exists public.program_version_items (
  id uuid primary key default gen_random_uuid(),
  program_version_day_id uuid not null references public.program_version_days(id) on delete cascade,
  exercise_id uuid not null references public.exercises(id),
  sets integer not null default 3,
  reps_from smallint,
  reps_to smallint,
  target_weight_kg numeric(6,2),
  rest_seconds integer not null default 90,
  tempo text,
  rpe numeric(3,1) check (rpe >= 1 and rpe <= 10),
  rir smallint check (rir >= 0 and rir <= 20),
  instruction text,
  video_url text,
  sort_order integer not null default 0
);
create index if not exists program_version_items_day_idx on public.program_version_items(program_version_day_id);

alter table public.program_versions enable row level security;
alter table public.program_version_days enable row level security;
alter table public.program_version_items enable row level security;
create policy program_versions_read on public.program_versions for select to authenticated using (true);
create policy program_version_days_read on public.program_version_days for select to authenticated using (true);
create policy program_version_items_read on public.program_version_items for select to authenticated using (true);
create policy program_versions_trainer_write on public.program_versions for all to authenticated
  using (public.app_access_is_valid() and public.app_current_role() in ('user','owner') and created_by_link_id = public.app_current_link_id())
  with check (public.app_access_is_valid() and public.app_current_role() in ('user','owner') and created_by_link_id = public.app_current_link_id());
grant select on public.program_versions, public.program_version_days, public.program_version_items to authenticated;
grant insert, update, delete on public.program_versions, public.program_version_days, public.program_version_items to authenticated;

-- 3. Workout sessions: reference program version + type + snapshot
alter table public.workout_sessions add column if not exists program_version_id uuid references public.program_versions(id) on delete set null;
alter table public.workout_sessions add column if not exists program_type text check (program_type in ('own','coach'));
alter table public.workout_sessions add column if not exists planned_snapshot jsonb;
create index if not exists workout_sessions_version_idx on public.workout_sessions(program_version_id);

-- 4. Set logs: planned vs actual
alter table public.set_logs add column if not exists program_version_id uuid references public.program_versions(id) on delete set null;
alter table public.set_logs add column if not exists planned_weight_kg numeric(6,2);
alter table public.set_logs add column if not exists planned_reps smallint;
alter table public.set_logs add column if not exists planned_sets integer;
create index if not exists set_logs_version_idx on public.set_logs(program_version_id);

-- 5. Client program assignments (explicit link client <- coach program version)
create table if not exists public.client_program_assignments (
  id uuid primary key default gen_random_uuid(),
  client_link_id uuid not null references public.access_links(id) on delete cascade,
  program_id uuid not null references public.programs(id) on delete cascade,
  program_version_id uuid references public.program_versions(id) on delete set null,
  trainer_link_id uuid not null references public.access_links(id) on delete cascade,
  assigned_at timestamptz not null default now(),
  active boolean not null default true,
  unique (client_link_id, program_id)
);
create index if not exists client_program_assignments_client_idx on public.client_program_assignments(client_link_id, active);
create index if not exists client_program_assignments_program_idx on public.client_program_assignments(program_id);

alter table public.client_program_assignments enable row level security;
create policy client_program_assignments_trainer on public.client_program_assignments for all to authenticated
  using (public.app_access_is_valid() and trainer_link_id = public.app_current_link_id() and public.app_current_role() = 'user')
  with check (public.app_access_is_valid() and trainer_link_id = public.app_current_link_id() and public.app_current_role() = 'user');
create policy client_program_assignments_client on public.client_program_assignments for select to authenticated
  using (public.app_access_is_valid() and client_link_id = public.app_current_link_id());
grant select, insert, update, delete on public.client_program_assignments to authenticated;

-- 6. Program policies: allow coach programs to be assigned (not editable by client)
create policy programs_client_read on public.programs for select to authenticated
  using (public.app_access_is_valid() and (
    trainer_link_id = public.app_current_link_id()
    or client_link_id = public.app_current_link_id()
    or exists (select 1 from public.client_program_assignments cpa where cpa.program_id = programs.id and cpa.client_link_id = public.app_current_link_id() and cpa.active)
  ));
