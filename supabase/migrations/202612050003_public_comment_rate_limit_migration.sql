-- Forward-only migration for public_comment_rate_limits schema migration.
-- Handles all possible schema states:
--   State 1: Table does not exist → creates with new schema.
--   State 2: Table exists with complete new schema → idempotent, no structural changes.
--   State 3: Table exists with legacy schema (count, window_start, updated_at) → archives
--            legacy data, adds missing columns, drops legacy columns.
--   State 4: Table exists with partial schema → adds missing columns.
--   State 5: Migration 002 already applied or not applied → both handled safely.
--
-- Legacy data preservation:
--   The legacy schema stores aggregate counters (count, window_start), not individual
--   sliding-window events. These cannot be meaningfully converted to event rows.
--   Before dropping legacy columns, the entire legacy table is archived under a
--   clearly named archive table. The archive operation is safe and does not overwrite
--   an existing archive table.

-- Archive existing table if it has legacy columns (before any structural changes).
do $$
begin
  if exists (
    select 1 from information_schema.tables
    where table_schema = 'public'
      and table_name = 'public_comment_rate_limits'
  ) and exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'public_comment_rate_limits'
      and column_name = 'count'
  ) then
    -- Archive legacy table with a timestamped name; IF NOT EXISTS prevents overwrite.
    execute format(
      'create table if not exists public.public_comment_rate_limits_legacy_archive_%s as select * from public.public_comment_rate_limits',
      to_char(now(), 'YYYYMMDDHH24MISS')
    );
  end if;
end $$;

-- Create table with new schema if it does not exist.
create table if not exists public.public_comment_rate_limits (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null,
  sender_hash text not null,
  created_at timestamptz not null default now()
);

-- Add missing columns conditionally for legacy/partial schemas.
do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'public_comment_rate_limits'
      and column_name = 'id'
  ) then
    alter table public.public_comment_rate_limits
      add column id uuid;
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'public_comment_rate_limits'
      and column_name = 'token_hash'
  ) then
    alter table public.public_comment_rate_limits
      add column token_hash text not null default '';
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'public_comment_rate_limits'
      and column_name = 'sender_hash'
  ) then
    alter table public.public_comment_rate_limits
      add column sender_hash text not null default '';
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'public_comment_rate_limits'
      and column_name = 'created_at'
  ) then
    alter table public.public_comment_rate_limits
      add column created_at timestamptz not null default now();
  end if;
end $$;

-- Ensure id is a primary key if it was just added and no PK exists yet.
do $$
begin
  if not exists (
    select 1 from information_schema.table_constraints
    where table_schema = 'public'
      and table_name = 'public_comment_rate_limits'
      and constraint_type = 'PRIMARY KEY'
  ) then
    alter table public.public_comment_rate_limits
      add primary key (id);
  end if;
end $$;

-- Drop legacy columns only after new columns exist and legacy data is archived.
alter table public.public_comment_rate_limits drop column if exists count;
alter table public.public_comment_rate_limits drop column if exists window_start;
alter table public.public_comment_rate_limits drop column if exists updated_at;

-- Drop old-style index if it exists.
drop index if exists public_comment_rate_limits_token_idx;

-- Create indexes for sliding-window lookups (columns now guaranteed to exist).
create index if not exists public_comment_rate_limits_token_created_idx
  on public.public_comment_rate_limits(token_hash, created_at);
create index if not exists public_comment_rate_limits_token_sender_created_idx
  on public.public_comment_rate_limits(token_hash, sender_hash, created_at);

-- Ensure RLS is enabled.
alter table public.public_comment_rate_limits enable row level security;

-- Remove any existing public policies.
drop policy if exists public_comment_rate_limits_all on public.public_comment_rate_limits;

-- Revoke all access from public roles.
revoke all on public.public_comment_rate_limits from public, anon, authenticated;

-- Grant minimum required privileges to service_role.
grant select, insert, delete on public.public_comment_rate_limits to service_role;

-- Create or replace the rate-limit RPC function.
create or replace function public.check_and_increment_comment_rate_limit(
    p_token_hash text,
    p_sender_hash text,
    p_window_minutes integer default 10,
    p_max_per_sender integer default 5,
    p_max_per_token integer default 30
)
returns table (
    allowed boolean,
    retry_after_seconds integer,
    sender_count integer,
    token_count integer
)
language plpgsql
set search_path = public, pg_temp
as $$
declare
    v_lock_key bigint;
    v_now timestamptz;
    v_window_start timestamptz;
    v_sender_count integer;
    v_token_count integer;
    v_oldest_event timestamptz;
    v_retry_after integer;
begin
    -- Validate required inputs: null or empty hashes are never accepted.
    if p_token_hash is null or p_token_hash = '' then
        return query select false, 0, 0, 0;
        return;
    end if;
    if p_sender_hash is null or p_sender_hash = '' then
        return query select false, 0, 0, 0;
        return;
    end if;

    -- Validate numeric parameters: must be within allowed ranges.
    -- Null, zero, negative, and excessive values are rejected explicitly;
    -- no silent parameter modification occurs.
    if p_window_minutes is null or p_window_minutes < 1 or p_window_minutes > 10080 then
        raise exception 'window_minutes must be between 1 and 10080';
    end if;
    if p_max_per_sender is null or p_max_per_sender < 1 or p_max_per_sender > 10000 then
        raise exception 'max_per_sender must be between 1 and 10000';
    end if;
    if p_max_per_token is null or p_max_per_token < 1 or p_max_per_token > 100000 then
        raise exception 'max_per_token must be between 1 and 100000';
    end if;

    -- Acquire per-token advisory transaction lock before reading/writing events.
    -- Held until transaction ends, serializing all concurrent requests for this token.
    v_lock_key := ('x' || substr(md5(p_token_hash), 1, 8))::bit(32)::int8;
    perform pg_advisory_xact_lock(v_lock_key);

    -- Acquire the current timestamp AFTER the advisory lock is held.
    -- now() represents transaction start time and would be stale for a request
    -- that waited for the lock; clock_timestamp() returns the real current time.
    v_now := clock_timestamp();

    -- The sliding window starts at v_now minus the window duration.
    -- An event exactly at v_window_start is expired (strict > boundary).
    v_window_start := v_now - (p_window_minutes || ' minutes')::interval;

    -- Remove expired events for this token (events at or before v_window_start).
    delete from public.public_comment_rate_limits
    where token_hash = p_token_hash
      and created_at <= v_window_start;

    -- Count events for this sender within the sliding window.
    select count(*) into v_sender_count
    from public.public_comment_rate_limits
    where token_hash = p_token_hash
      and sender_hash = p_sender_hash
      and created_at > v_window_start;

    -- Count all events for this token within the sliding window.
    select count(*) into v_token_count
    from public.public_comment_rate_limits
    where token_hash = p_token_hash
      and created_at > v_window_start;

    -- Check per-sender limit BEFORE recording.
    if v_sender_count >= p_max_per_sender then
        -- retry_after: seconds until the oldest sender event in the window expires.
        select min(created_at) into v_oldest_event
        from public.public_comment_rate_limits
        where token_hash = p_token_hash
          and sender_hash = p_sender_hash
          and created_at > v_window_start;

        if v_oldest_event is not null then
            v_retry_after := greatest(
                extract(epoch from (v_oldest_event + (p_window_minutes || ' minutes')::interval - v_now))::integer,
                0
            );
        else
            v_retry_after := 0;
        end if;

        return query select false, v_retry_after, v_sender_count, v_token_count;
        return;
    end if;

    -- Check per-token limit BEFORE recording.
    if v_token_count >= p_max_per_token then
        -- retry_after: seconds until the oldest token event in the window expires.
        select min(created_at) into v_oldest_event
        from public.public_comment_rate_limits
        where token_hash = p_token_hash
          and created_at > v_window_start;

        if v_oldest_event is not null then
            v_retry_after := greatest(
                extract(epoch from (v_oldest_event + (p_window_minutes || ' minutes')::interval - v_now))::integer,
                0
            );
        else
            v_retry_after := 0;
        end if;

        return query select false, v_retry_after, v_sender_count, v_token_count;
        return;
    end if;

    -- Both limits permit the request: record exactly one event.
    insert into public.public_comment_rate_limits (token_hash, sender_hash, created_at)
    values (p_token_hash, p_sender_hash, v_now);

    -- After insertion, recount to return accurate updated counts.
    select count(*) into v_sender_count
    from public.public_comment_rate_limits
    where token_hash = p_token_hash
      and sender_hash = p_sender_hash
      and created_at > v_window_start;

    select count(*) into v_token_count
    from public.public_comment_rate_limits
    where token_hash = p_token_hash
      and created_at > v_window_start;

    return query select true, 0, v_sender_count, v_token_count;
    return;
end;
$$;

-- Revoke EXECUTE from PUBLIC, anon, and authenticated (default public access).
revoke execute on function public.check_and_increment_comment_rate_limit(text, text, integer, integer, integer) from public, anon, authenticated;

-- Grant EXECUTE only to service_role (used by Edge Functions via adminClient()).
grant execute on function public.check_and_increment_comment_rate_limit(text, text, integer, integer, integer) to service_role;
