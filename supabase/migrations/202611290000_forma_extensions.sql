-- FORMA extensions: multi-role accounts, program versions, measurements,
-- secure program invites, and the AI book library (RAG).
-- Runs after 20261126_security_enhancements.sql.

-- 1. Profiles (platform identity on top of Supabase Auth anonymous users)
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  email text,
  avatar_url text,
  preferred_role text check (preferred_role in ('client','coach','admin')),
  updated_at timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.profiles enable row level security;
drop policy if exists profiles_own on public.profiles;
create policy profiles_own on public.profiles
  for all to authenticated using (auth.uid() = id) with check (auth.uid() = id);
drop policy if exists profiles_read_all on public.profiles;
create policy profiles_read_all on public.profiles
  for select to authenticated using (true);
grant select, insert, update, delete on public.profiles to authenticated;

-- user_id on access_links (column was missing; used to map links to auth users)
alter table public.access_links add column if not exists user_id uuid references auth.users(id) on delete set null;
create index if not exists access_links_user_idx on public.access_links(user_id);
update public.access_links l set user_id = s.user_id
  from public.app_sessions s where s.access_link_id = l.id and l.user_id is null;

-- 2. Multi-role sessions: one user can hold several links, switch active role
alter table public.app_sessions drop constraint if exists app_sessions_pkey;
alter table public.app_sessions add column if not exists id uuid primary key default gen_random_uuid();
alter table public.app_sessions add column if not exists is_active boolean not null default true;
alter table public.app_sessions add column if not exists role text;
create index if not exists app_sessions_user_idx on public.app_sessions(user_id);
create index if not exists app_sessions_active_idx on public.app_sessions(user_id, is_active) where (is_active);
update public.app_sessions s set role = l.role from public.access_links l where l.id = s.access_link_id;
create or replace function public.app_current_link_id()
returns uuid language sql stable security definer set search_path = public as $$
  select s.access_link_id from public.app_sessions s
  where s.user_id = auth.uid() and s.is_active = true
  order by s.last_seen_at desc limit 1;
$$;
create or replace function public.app_current_role()
returns text language sql stable security definer set search_path = public as $$
  select l.role from public.app_sessions s join public.access_links l on l.id = s.access_link_id
  where s.user_id = auth.uid() and s.is_active = true
  order by s.last_seen_at desc limit 1;
$$;
create or replace function public.app_switch_role(p_link_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  target_role text;
begin
  select l.role into target_role from public.access_links l where l.id = p_link_id;
  if target_role is null then raise exception 'LINK_NOT_FOUND'; end if;
  update public.app_sessions s set is_active = false where s.user_id = auth.uid();
  update public.app_sessions s
     set is_active = true, last_seen_at = now(), role = target_role
   where s.user_id = auth.uid() and s.access_link_id = p_link_id;
  if not found then
    insert into public.app_sessions (user_id, access_link_id, device_id, last_seen_at, role)
    select auth.uid(), p_link_id, d.id, now(), target_role
    from public.devices d
    where d.access_link_id = p_link_id and d.user_id = auth.uid()
    limit 1;
  end if;
end;
$$;
revoke all on function public.app_switch_role(uuid) from public, anon, authenticated;
grant execute on function public.app_switch_role(uuid) to service_role;

-- 3. Program versions: edits create a new version; completed sessions keep their version
alter table public.programs add column if not exists version integer not null default 1;
alter table public.programs add column if not exists parent_program_id uuid references public.programs(id) on delete cascade;
alter table public.programs add column if not exists effective_from timestamptz not null default now();
alter table public.programs add column if not exists archived boolean not null default false;
alter table public.programs add column if not exists description text;
create index if not exists programs_parent_idx on public.programs(parent_program_id);
create index if not exists programs_version_idx on public.programs(client_link_id, version);

-- 4. Program items: extended prescription fields
alter table public.program_items add column if not exists reps_from smallint;
alter table public.program_items add column if not exists reps_to smallint;
alter table public.program_items add column if not exists tempo text;
alter table public.program_items add column if not exists rpe numeric(3,1) check (rpe >= 1 and rpe <= 10);
alter table public.program_items add column if not exists rir smallint check (rir >= 0 and rir <= 20);
alter table public.program_items add column if not exists rest_seconds integer not null default 90 check (rest_seconds >= 0 and rest_seconds <= 3600);
alter table public.program_items add column if not exists video_url text;
alter table public.program_items add column if not exists instruction text;

-- 5. Set logs: RPE/RIR (note column already exists)
alter table public.set_logs add column if not exists rpe numeric(3,1) check (rpe >= 1 and rpe <= 10);
alter table public.set_logs add column if not exists rir smallint check (rir >= 0 and rir <= 20);

-- 6. Workout sessions: duration and final RPE
alter table public.workout_sessions add column if not exists duration_seconds integer;
alter table public.workout_sessions add column if not exists rpe numeric(3,1) check (rpe >= 1 and rpe <= 10);

-- 7. Body measurements / body weight tracking
create table if not exists public.body_measurements (
  id uuid primary key default gen_random_uuid(),
  client_link_id uuid not null references public.access_links(id) on delete cascade,
  measured_at date not null default current_date,
  weight_kg numeric(5,2) check (weight_kg > 0 and weight_kg < 500),
  chest_cm numeric(5,2), waist_cm numeric(5,2), hips_cm numeric(5,2),
  neck_cm numeric(5,2), left_arm_cm numeric(5,2), right_arm_cm numeric(5,2),
  left_thigh_cm numeric(5,2), right_thigh_cm numeric(5,2),
  note text,
  created_at timestamptz not null default now(),
  unique (client_link_id, measured_at)
);
create index if not exists body_measurements_client_idx on public.body_measurements(client_link_id, measured_at desc);

-- 8. Secure program invitations (trainer -> client assignment)
create table if not exists public.program_invites (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null unique,
  program_id uuid not null references public.programs(id) on delete cascade,
  trainer_link_id uuid not null references public.access_links(id) on delete cascade,
  client_link_id uuid references public.access_links(id) on delete cascade,
  email text,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  used boolean not null default false,
  used_by_user_id uuid references auth.users(id),
  used_at timestamptz,
  created_at timestamptz not null default now(),
  constraint program_invites_client_or_email check (client_link_id is not null or email is not null)
);
create index if not exists program_invites_token_idx on public.program_invites(token_hash);
create index if not exists program_invites_program_idx on public.program_invites(program_id);
create index if not exists program_invites_client_idx on public.program_invites(client_link_id);

create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create or replace function public.sha256_hex(text)
returns text language sql immutable strict set search_path = public, extensions as $$
  select encode(digest($1, 'sha256'), 'hex');
$$;

create or replace function public.redeem_program_invite(p_token text, p_device_hash text)
returns json language plpgsql security definer set search_path = public as $$
declare
  v_inv record;
  v_link record;
  v_session record;
  v_device uuid;
  v_now timestamptz := now();
begin
  select * into v_inv from public.program_invites where token_hash = public.sha256_hex(p_token) limit 1;
  if not found then raise exception 'INVITE_NOT_FOUND'; end if;
  if v_inv.used then raise exception 'INVITE_ALREADY_USED'; end if;
  if v_inv.revoked_at is not null then raise exception 'INVITE_REVOKED'; end if;
  if v_inv.expires_at <= v_now then raise exception 'INVITE_EXPIRED'; end if;

  select * into v_link from public.access_links where id = v_inv.trainer_link_id;
  if not found then raise exception 'TRAINER_LINK_INVALID'; end if;
  if not v_link.active then raise exception 'ACCESS_DISABLED'; end if;
  if v_link.paid_until is not null and v_link.paid_until <= v_now then raise exception 'TRAINER_ACCESS_EXPIRED'; end if;

  -- walk up the ownership chain to the root owner
  v_link := (select l.* from public.access_links l where l.id = v_inv.trainer_link_id);
  for i in 1..8 loop
    if v_link is null then exit; end if;
    if not v_link.active then raise exception 'ACCESS_DISABLED'; end if;
    if v_link.paid_until is not null and v_link.paid_until <= v_now then raise exception 'ACCESS_EXPIRED'; end if;
    if v_link.owner_id is null then exit; end if;
    select l.* into v_link from public.access_links l where l.id = v_link.owner_id;
  end loop;

  -- bind (or reactivate) the client session for the current user
  select * into v_session from public.app_sessions
  where user_id = auth.uid() and is_active = true limit 1;
  if found and v_session.access_link_id = v_inv.client_link_id then
    update public.app_sessions set last_seen_at = v_now, role = 'client' where user_id = auth.uid();
  else
    select id into v_device from public.devices
    where access_link_id = v_inv.client_link_id and user_id = auth.uid() limit 1;
    if not found then
      select (public.register_access_device(v_inv.client_link_id, auth.uid(), public.sha256_hex(p_device_hash))).device_id into v_device;
    end if;
    delete from public.app_sessions where user_id = auth.uid();
    insert into public.app_sessions (user_id, access_link_id, device_id, last_seen_at, role)
    values (auth.uid(), v_inv.client_link_id, v_device, v_now, 'client');
  end if;

  -- assign program to the client link
  update public.programs set client_link_id = v_inv.client_link_id, updated_at = v_now where id = v_inv.program_id;

  update public.program_invites set used = true, used_by_user_id = auth.uid(), used_at = v_now where id = v_inv.id;

  return json_build_object('program_id', v_inv.program_id, 'client_link_id', v_inv.client_link_id, 'role', 'client');
end;
$$;
revoke all on function public.redeem_program_invite(text, text) from public, anon, authenticated;
grant execute on function public.redeem_program_invite(text, text) to service_role;

-- 9. AI book library
create extension if not exists vector;
create table if not exists public.books (
  id uuid primary key default gen_random_uuid(),
  title text not null,
  author text,
  file_name text not null,
  file_path text not null,
  file_size bigint,
  mime_type text not null,
  status text not null default 'uploading' check (status in ('uploading','processing','indexed','failed','deleting')),
  error_text text,
  chunk_count integer not null default 0,
  page_count integer,
  uploaded_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists books_status_idx on public.books(status);
create index if not exists books_uploaded_idx on public.books(uploaded_by);

create table if not exists public.book_chunks (
  id uuid primary key default gen_random_uuid(),
  book_id uuid not null references public.books(id) on delete cascade,
  chapter text,
  page integer,
  text text not null,
  embedding vector(1536),
  chunk_index integer not null,
  token_count integer,
  text_search tsvector generated always as (to_tsvector('russian', text)) stored,
  created_at timestamptz not null default now()
);
create index if not exists book_chunks_book_idx on public.book_chunks(book_id);
create index if not exists book_chunks_embedding_idx on public.book_chunks using ivfflat (embedding vector_cosine_ops) with (lists = 100);
create index if not exists book_chunks_text_idx on public.book_chunks using gin (text_search);
create index if not exists book_chunks_page_idx on public.book_chunks(book_id, page);

alter table public.books enable row level security;
alter table public.book_chunks enable row level security;
drop policy if exists books_select on public.books;
create policy books_select on public.books for select to authenticated using (true);
drop policy if exists book_chunks_select on public.book_chunks;
create policy book_chunks_select on public.book_chunks for select to authenticated using (true);
revoke all on public.books, public.book_chunks from anon, authenticated;
grant select on public.books, public.book_chunks to authenticated;

-- session policies for multi-role app_sessions
drop policy if exists app_sessions_owner_read on public.app_sessions;
create policy app_sessions_owner_read on public.app_sessions
  for select to authenticated using (
    public.app_access_is_valid() and public.app_current_role() = 'owner'
    and exists (select 1 from public.access_links al where al.id = app_sessions.access_link_id and al.owner_id = public.app_current_link_id())
  );
drop policy if exists app_sessions_user_read on public.app_sessions;
create policy app_sessions_user_read on public.app_sessions
  for select to authenticated using (
    public.app_access_is_valid() and public.app_current_role() in ('user','client')
    and app_sessions.user_id = auth.uid()
  );
drop policy if exists app_sessions_insert on public.app_sessions;
create policy app_sessions_insert on public.app_sessions
  for insert to authenticated with check (
    public.app_access_is_valid() and auth.uid() = user_id
  );

-- program policies
drop policy if exists programs_insert on public.programs;
create policy programs_insert on public.programs for insert to authenticated
  with check (
    public.app_access_is_valid()
    and public.app_current_role() = 'user'
    and trainer_link_id = public.app_current_link_id()
    and (public.app_is_trainer_client(client_link_id) or client_link_id = public.app_current_link_id())
  );
drop policy if exists programs_update on public.programs;
create policy programs_update on public.programs for update to authenticated
  using (public.app_access_is_valid() and trainer_link_id = public.app_current_link_id() and public.app_current_role() = 'user')
  with check (
    public.app_access_is_valid()
    and trainer_link_id = public.app_current_link_id()
    and public.app_current_role() = 'user'
    and public.app_is_trainer_client(client_link_id)
  );

-- body measurements RLS
alter table public.body_measurements enable row level security;
drop policy if exists body_measurements_own on public.body_measurements;
create policy body_measurements_own on public.body_measurements for select to authenticated
  using (public.app_access_is_valid() and client_link_id = public.app_current_link_id());
drop policy if exists body_measurements_insert on public.body_measurements;
create policy body_measurements_insert on public.body_measurements for insert to authenticated
  with check (public.app_access_is_valid() and client_link_id = public.app_current_link_id() and public.app_current_role() in ('user','client'));
grant select, insert on public.body_measurements to authenticated;

-- program_invites RLS
alter table public.program_invites enable row level security;
drop policy if exists program_invites_trainer on public.program_invites;
create policy program_invites_trainer on public.program_invites for select to authenticated
  using (public.app_access_is_valid() and trainer_link_id = public.app_current_link_id() and public.app_current_role() = 'user');
drop policy if exists program_invites_client on public.program_invites;
create policy program_invites_client on public.program_invites for select to authenticated
  using (public.app_access_is_valid() and client_link_id = public.app_current_link_id());
grant select on public.program_invites to authenticated;
