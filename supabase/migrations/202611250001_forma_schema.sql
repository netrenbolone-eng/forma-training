-- FORMA access, workout and coaching schema.
-- All access-link tokens are SHA-256 hashes; raw link tokens are returned once by Edge Functions.
create extension if not exists pgcrypto;
create extension if not exists pg_trgm;

create table if not exists public.access_links (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  role text not null check (role in ('owner', 'user', 'client')),
  owner_id uuid references public.access_links(id) on delete cascade,
  paid_until timestamptz,
  active boolean not null default true,
  device_limit integer not null default 2 check (device_limit between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint access_links_no_self_owner check (owner_id is null or owner_id <> id)
);
create index if not exists access_links_owner_idx on public.access_links(owner_id);
create index if not exists access_links_active_paid_idx on public.access_links(active, paid_until);
-- There is exactly one root owner link; a partial unique index also closes the bootstrap race.
create unique index if not exists access_links_single_owner_idx on public.access_links(role) where role = 'owner';

create table if not exists public.devices (
  id uuid primary key default gen_random_uuid(),
  access_link_id uuid not null references public.access_links(id) on delete cascade,
  device_hash text not null,
  user_id uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  unique(access_link_id, device_hash)
);
create index if not exists devices_link_idx on public.devices(access_link_id);

create table if not exists public.app_sessions (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_link_id uuid not null references public.access_links(id) on delete cascade,
  device_id uuid not null references public.devices(id) on delete cascade,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);

-- Serializes device registration per access link so simultaneous first opens cannot exceed the limit.
create or replace function public.register_access_device(p_link_id uuid, p_user_id uuid, p_device_hash text)
returns table(device_id uuid, created boolean)
language plpgsql security definer set search_path = public as $$
declare
  current_limit integer;
  current_count integer;
  current_device uuid;
begin
  select l.device_limit into current_limit from public.access_links l where l.id = p_link_id and l.active = true for update;
  if not found then raise exception 'ACCESS_CLOSED'; end if;
  select d.id into current_device from public.devices d where d.access_link_id = p_link_id and d.device_hash = p_device_hash for update;
  if found then
    update public.devices set user_id = p_user_id, last_seen_at = now() where id = current_device;
    return query select current_device, false;
    return;
  end if;
  select count(*)::integer into current_count from public.devices d where d.access_link_id = p_link_id;
  if current_count >= current_limit then raise exception 'DEVICE_LIMIT_REACHED'; end if;
  insert into public.devices(access_link_id, device_hash, user_id) values (p_link_id, p_device_hash, p_user_id) returning id into current_device;
  return query select current_device, true;
end;
$$;
revoke all on function public.register_access_device(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.register_access_device(uuid, uuid, text) to service_role;

create or replace function public.app_current_link_id()
returns uuid language sql stable security definer set search_path = public as $$
  select s.access_link_id from public.app_sessions s where s.user_id = auth.uid() limit 1;
$$;

create or replace function public.app_current_role()
returns text language sql stable security definer set search_path = public as $$
  select l.role from public.app_sessions s join public.access_links l on l.id = s.access_link_id where s.user_id = auth.uid() limit 1;
$$;

create or replace function public.app_access_is_valid()
returns boolean language sql stable security definer set search_path = public as $$
  with recursive chain as (
    select l.id, l.owner_id, l.role, l.active, l.paid_until
    from public.app_sessions s join public.access_links l on l.id = s.access_link_id
    where s.user_id = auth.uid()
    union all
    select parent.id, parent.owner_id, parent.role, parent.active, parent.paid_until
    from public.access_links parent join chain child on parent.id = child.owner_id
  )
  select coalesce(bool_and(active and (paid_until is null or paid_until > now())) and bool_or(role = 'owner'), false) from chain;
$$;

create or replace function public.app_is_trainer_client(target_client uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.access_links c where c.id = target_client and c.role = 'client' and c.owner_id = public.app_current_link_id());
$$;

create or replace function public.app_owns_client(target_client uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.access_links c where c.id = target_client and c.role = 'client' and c.owner_id = public.app_current_link_id());
$$;

create or replace function public.touch_updated_at()
returns trigger language plpgsql as $$ begin new.updated_at = now(); return new; end; $$;
drop trigger if exists access_links_touch_updated_at on public.access_links;
create trigger access_links_touch_updated_at before update on public.access_links for each row execute function public.touch_updated_at();

create table if not exists public.muscles (
  id text primary key,
  name_ru text not null,
  name_latin text not null,
  muscle_group text not null,
  view text not null check (view in ('front','back')),
  origin text not null,
  insertion text not null,
  function text not null
);

create table if not exists public.exercises (
  id text primary key,
  name_ru text not null,
  name_latin text not null,
  aliases jsonb not null default '[]'::jsonb,
  primary_muscles text[] not null default '{}',
  synergists text[] not null default '{}',
  antagonists text[] not null default '{}',
  view text not null check (view in ('front','back')),
  category text not null default 'Силовые',
  updated_at timestamptz not null default now()
);
create index if not exists exercises_name_ru_trgm_idx on public.exercises using gin (name_ru gin_trgm_ops);

create table if not exists public.programs (
  id uuid primary key default gen_random_uuid(),
  trainer_link_id uuid not null default public.app_current_link_id() references public.access_links(id) on delete cascade,
  client_link_id uuid not null references public.access_links(id) on delete cascade,
  title text not null default 'Программа тренировок',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists programs_client_idx on public.programs(client_link_id);
create index if not exists programs_trainer_idx on public.programs(trainer_link_id);
drop trigger if exists programs_touch_updated_at on public.programs;
create trigger programs_touch_updated_at before update on public.programs for each row execute function public.touch_updated_at();

create table if not exists public.program_days (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references public.programs(id) on delete cascade,
  day_index smallint not null check (day_index between 0 and 6),
  title text not null,
  unique(program_id, day_index)
);

create table if not exists public.program_items (
  id uuid primary key default gen_random_uuid(),
  program_day_id uuid not null references public.program_days(id) on delete cascade,
  exercise_id text not null references public.exercises(id),
  sets smallint not null default 3 check (sets between 1 and 30),
  reps smallint not null default 10 check (reps between 1 and 300),
  target_weight_kg numeric(7,2) not null default 0 check (target_weight_kg >= 0),
  comment text not null default '',
  sort_order integer not null default 0
);
create index if not exists program_items_day_idx on public.program_items(program_day_id, sort_order);

create table if not exists public.workout_sessions (
  id uuid primary key default gen_random_uuid(),
  client_link_id uuid not null default public.app_current_link_id() references public.access_links(id) on delete cascade,
  program_id uuid references public.programs(id) on delete set null,
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  note text not null default ''
);
create index if not exists workout_sessions_client_date_idx on public.workout_sessions(client_link_id, started_at desc);

create table if not exists public.set_logs (
  id uuid primary key default gen_random_uuid(),
  event_id text not null,
  client_link_id uuid not null default public.app_current_link_id() references public.access_links(id) on delete cascade,
  session_id uuid references public.workout_sessions(id) on delete set null,
  exercise_id text not null references public.exercises(id),
  weight_kg numeric(7,2) not null check (weight_kg >= 0 and weight_kg <= 1000),
  reps smallint not null check (reps between 1 and 1000),
  performed_at timestamptz not null default now(),
  note text not null default '',
  source text not null default 'manual' check (source in ('manual','voice','offline-sync'))
);
create index if not exists set_logs_client_date_idx on public.set_logs(client_link_id, performed_at desc);
create index if not exists set_logs_exercise_idx on public.set_logs(client_link_id, exercise_id, performed_at desc);
-- event_id is the client-generated idempotency key: the same event is never inserted twice.
alter table public.set_logs add column if not exists event_id text;
update public.set_logs set event_id = gen_random_uuid()::text where event_id is null;
alter table public.set_logs alter column event_id set not null;
create unique index if not exists set_logs_event_id_idx on public.set_logs(event_id);

create table if not exists public.agent_cache (
  query_hash text primary key,
  normalized_query text not null,
  exercise_id text not null references public.exercises(id),
  provider text not null,
  created_at timestamptz not null default now()
);

-- No table below is directly writable without an authenticated app session.
alter table public.access_links enable row level security;
alter table public.devices enable row level security;
alter table public.app_sessions enable row level security;
alter table public.muscles enable row level security;
alter table public.exercises enable row level security;
alter table public.programs enable row level security;
alter table public.program_days enable row level security;
alter table public.program_items enable row level security;
alter table public.workout_sessions enable row level security;
alter table public.set_logs enable row level security;
alter table public.agent_cache enable row level security;

-- Link/device/session administration is performed only by Edge Functions using service role.
revoke all on public.access_links, public.devices, public.app_sessions from anon, authenticated;
grant select on public.muscles, public.exercises to anon, authenticated;
create policy muscles_read on public.muscles for select to anon, authenticated using (true);
create policy exercises_read on public.exercises for select to anon, authenticated using (true);
grant select, insert, update, delete on public.programs, public.program_days, public.program_items, public.workout_sessions, public.set_logs to authenticated;
grant select on public.agent_cache to authenticated;

create policy programs_read on public.programs for select to authenticated
  using (public.app_access_is_valid() and (trainer_link_id = public.app_current_link_id() or client_link_id = public.app_current_link_id()));
create policy programs_insert on public.programs for insert to authenticated
  with check (public.app_access_is_valid() and public.app_current_role() = 'user' and trainer_link_id = public.app_current_link_id() and (public.app_is_trainer_client(client_link_id) or client_link_id = public.app_current_link_id()));
create policy programs_update on public.programs for update to authenticated
  using (public.app_access_is_valid() and trainer_link_id = public.app_current_link_id() and public.app_current_role() = 'user')
  with check (public.app_access_is_valid() and trainer_link_id = public.app_current_link_id() and public.app_is_trainer_client(client_link_id));
create policy programs_delete on public.programs for delete to authenticated
  using (public.app_access_is_valid() and trainer_link_id = public.app_current_link_id() and public.app_current_role() = 'user');

create policy program_days_read on public.program_days for select to authenticated using (
  public.app_access_is_valid() and exists (select 1 from public.programs p where p.id = program_id and (p.trainer_link_id = public.app_current_link_id() or p.client_link_id = public.app_current_link_id()))
);
create policy program_days_write on public.program_days for all to authenticated using (
  public.app_access_is_valid() and public.app_current_role() = 'user' and exists (select 1 from public.programs p where p.id = program_id and p.trainer_link_id = public.app_current_link_id())
) with check (
  public.app_access_is_valid() and public.app_current_role() = 'user' and exists (select 1 from public.programs p where p.id = program_id and p.trainer_link_id = public.app_current_link_id())
);

create policy program_items_read on public.program_items for select to authenticated using (
  public.app_access_is_valid() and exists (select 1 from public.program_days d join public.programs p on p.id = d.program_id where d.id = program_day_id and (p.trainer_link_id = public.app_current_link_id() or p.client_link_id = public.app_current_link_id()))
);
create policy program_items_write on public.program_items for all to authenticated using (
  public.app_access_is_valid() and public.app_current_role() = 'user' and exists (select 1 from public.program_days d join public.programs p on p.id = d.program_id where d.id = program_day_id and p.trainer_link_id = public.app_current_link_id())
) with check (
  public.app_access_is_valid() and public.app_current_role() = 'user' and exists (select 1 from public.program_days d join public.programs p on p.id = d.program_id where d.id = program_day_id and p.trainer_link_id = public.app_current_link_id())
);

create policy workout_sessions_read on public.workout_sessions for select to authenticated using (
  public.app_access_is_valid() and (client_link_id = public.app_current_link_id() or public.app_owns_client(client_link_id))
);
create policy workout_sessions_insert on public.workout_sessions for insert to authenticated with check (
  public.app_access_is_valid() and client_link_id = public.app_current_link_id() and public.app_current_role() in ('user','client')
);
create policy workout_sessions_update on public.workout_sessions for update to authenticated using (
  public.app_access_is_valid() and client_link_id = public.app_current_link_id()
) with check (public.app_access_is_valid() and client_link_id = public.app_current_link_id());

create policy set_logs_read on public.set_logs for select to authenticated using (
  public.app_access_is_valid() and (client_link_id = public.app_current_link_id() or public.app_owns_client(client_link_id))
);
create policy set_logs_insert on public.set_logs for insert to authenticated with check (
  public.app_access_is_valid() and client_link_id = public.app_current_link_id() and public.app_current_role() in ('user','client')
);

create policy agent_cache_read on public.agent_cache for select to authenticated using (public.app_access_is_valid());

-- Supabase Realtime enables trainer-side live updates for program edits and set logs.
do $$ begin
  alter publication supabase_realtime add table public.program_items;
exception when duplicate_object then null; when undefined_object then null; end $$;
do $$ begin
  alter publication supabase_realtime add table public.set_logs;
exception when duplicate_object then null; when undefined_object then null; end $$;
