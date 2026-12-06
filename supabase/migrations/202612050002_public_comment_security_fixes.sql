-- Security fixes for public program links and comments.
-- 1. Remove all public access to public_program_links (PUBLIC, anon, authenticated).
--    The program-public Edge Function uses adminClient() (service_role) which bypasses RLS.
-- 2. Remove all public access to public_comments (PUBLIC, anon, authenticated).
--    Comments are only writable via the public-comment Edge Function.
-- 3. Add rate-limit table storing individual accepted comment events for true sliding-window limits.
-- 4. Add atomic RPC function for rate-limit checking and recording.
--    Counters are checked BEFORE recording; rejected requests never insert events.
--    An event exactly 10 minutes old is expired (strict > boundary).
--    All early-denial branches terminate execution with RETURN.
--    Timestamp is acquired via clock_timestamp() AFTER advisory lock acquisition.

-- Remove all public access to public_program_links
drop policy if exists public_program_links_read on public.public_program_links;
revoke all on public.public_program_links from public, anon, authenticated;

-- Remove all public access to public_comments
drop policy if exists public_comments_read on public.public_comments;
drop policy if exists public_comments_insert on public.public_comments;
revoke all on public.public_comments from public, anon, authenticated;

-- Rate-limit table storing individual accepted comment events.
-- Each row represents one accepted comment within a rolling window.
-- Only service_role (adminClient) can access this table.
create table if not exists public.public_comment_rate_limits (
  id uuid primary key default gen_random_uuid(),
  token_hash text not null,
  sender_hash text not null,
  created_at timestamptz not null default now()
);
-- Indexes are created only when the table already has the event schema. A legacy
-- table (count/window_start) is converted by migration 003, which creates them.
do $$
begin
  if (
    select count(*) from information_schema.columns
    where table_schema = 'public'
      and table_name = 'public_comment_rate_limits'
      and column_name in ('token_hash', 'sender_hash', 'created_at')
  ) = 3 then
    create index if not exists public_comment_rate_limits_token_created_idx
      on public.public_comment_rate_limits(token_hash, created_at);
    create index if not exists public_comment_rate_limits_token_sender_created_idx
      on public.public_comment_rate_limits(token_hash, sender_hash, created_at);
  end if;
end $$;

alter table public.public_comment_rate_limits enable row level security;
drop policy if exists public_comment_rate_limits_all on public.public_comment_rate_limits;
-- No public policies: PUBLIC, anon and authenticated have no access.
revoke all on public.public_comment_rate_limits from public, anon, authenticated;
grant select, insert, delete on public.public_comment_rate_limits to service_role;

-- Atomic RPC for checking and recording comment rate-limit events.
-- Uses a true sliding window: individual events with timestamps are stored and counted.
-- Counters are checked BEFORE recording; rejected requests never insert events.
-- Per-token advisory lock serializes concurrent requests for the same public link.
-- Only service_role can execute this; PUBLIC/anon/authenticated are revoked.
-- Timestamp is acquired via clock_timestamp() AFTER advisory lock acquisition.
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
