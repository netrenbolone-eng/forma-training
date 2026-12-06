-- Forward-only migration: converts public_comment_rate_limits to the sliding-window
-- event schema (id uuid PK, token_hash, sender_hash, created_at) and (re)creates the RPC.
--
-- Table states handled:
--   - missing                      -> created with the event schema
--   - already conforming           -> left untouched (idempotent)
--   - legacy (count/window_start) or any other non-conforming shape (missing columns,
--     primary key on other columns, nullable id, ...)
--                                  -> the WHOLE table is renamed to a unique archive table
--                                     (no copy, no row is deleted), then a fresh table is created.
--
-- Legacy rows are aggregate counters, not individual events, so they cannot be converted.
-- Rename is used instead of "create table if not exists ... as select": a name collision
-- raises an error instead of silently skipping the archive.

do $$
declare
  v_conforming boolean;
  v_suffix text;
begin
  if to_regclass('public.public_comment_rate_limits') is null then
    return;
  end if;

  select
    -- exactly the expected columns with expected types and NOT NULL
    (
      select count(*) = 4 from pg_attribute a
      where a.attrelid = 'public.public_comment_rate_limits'::regclass
        and a.attnum > 0 and not a.attisdropped
        and (a.attname, format_type(a.atttypid, a.atttypmod), a.attnotnull) in (
          ('id', 'uuid', true),
          ('token_hash', 'text', true),
          ('sender_hash', 'text', true),
          ('created_at', 'timestamp with time zone', true)
        )
    )
    and (
      select count(*) = 4 from pg_attribute a
      where a.attrelid = 'public.public_comment_rate_limits'::regclass
        and a.attnum > 0 and not a.attisdropped
    )
    -- primary key is exactly (id)
    and exists (
      select 1 from pg_constraint c
      where c.conrelid = 'public.public_comment_rate_limits'::regclass
        and c.contype = 'p'
        and c.conkey = array[(
          select attnum from pg_attribute
          where attrelid = c.conrelid and attname = 'id')]
    )
  into v_conforming;

  if v_conforming then
    return;
  end if;

  -- Unique archive name; the random part makes a same-second collision practically impossible
  -- and a plain rename fails loudly if the name is somehow taken.
  v_suffix := to_char(clock_timestamp(), 'YYYYMMDDHH24MISS') || '_' || substr(md5(random()::text), 1, 6);

  -- Free the constraint/index names the new table will use.
  if exists (
    select 1 from pg_constraint
    where conrelid = 'public.public_comment_rate_limits'::regclass and contype = 'p'
  ) then
    execute format(
      'alter table public.public_comment_rate_limits rename constraint %I to %I',
      (select conname from pg_constraint
        where conrelid = 'public.public_comment_rate_limits'::regclass and contype = 'p'),
      'pcrl_archive_pk_' || v_suffix
    );
  end if;
  execute 'drop index if exists public.public_comment_rate_limits_token_idx';
  execute 'drop index if exists public.public_comment_rate_limits_token_created_idx';
  execute 'drop index if exists public.public_comment_rate_limits_token_sender_created_idx';

  execute format(
    'alter table public.public_comment_rate_limits rename to %I',
    'public_comment_rate_limits_legacy_archive_' || v_suffix
  );
  execute format(
    'alter table public.%I enable row level security',
    'public_comment_rate_limits_legacy_archive_' || v_suffix
  );
  execute format(
    'revoke all on public.%I from public, anon, authenticated',
    'public_comment_rate_limits_legacy_archive_' || v_suffix
  );
end $$;

create table if not exists public.public_comment_rate_limits (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null,
  sender_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists public_comment_rate_limits_token_created_idx
  on public.public_comment_rate_limits(token_hash, created_at);
create index if not exists public_comment_rate_limits_token_sender_created_idx
  on public.public_comment_rate_limits(token_hash, sender_hash, created_at);

alter table public.public_comment_rate_limits enable row level security;
drop policy if exists public_comment_rate_limits_all on public.public_comment_rate_limits;
revoke all on public.public_comment_rate_limits from public, anon, authenticated;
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
