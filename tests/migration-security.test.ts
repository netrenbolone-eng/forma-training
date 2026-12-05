import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const migrationPath =
  'supabase/migrations/202612050002_public_comment_security_fixes.sql'
const migrationSql = readFileSync(migrationPath, 'utf-8')

describe('Migration SQL security analysis', () => {
  it('revokes ALL on public_program_links from public, anon, authenticated', () => {
    expect(migrationSql).toContain(
      "revoke all on public.public_program_links from public, anon, authenticated"
    )
  })

  it('revokes ALL on public_comments from public, anon, authenticated', () => {
    expect(migrationSql).toContain(
      "revoke all on public.public_comments from public, anon, authenticated"
    )
  })

  it('revokes ALL on public_comment_rate_limits from public, anon, authenticated', () => {
    expect(migrationSql).toContain(
      "revoke all on public.public_comment_rate_limits from public, anon, authenticated"
    )
  })

  it('revokes EXECUTE on RPC from PUBLIC, anon, authenticated', () => {
    expect(migrationSql).toContain(
      "revoke execute on function public.check_and_increment_comment_rate_limit(text, text, integer, integer, integer) from public, anon, authenticated"
    )
  })

  it('grants EXECUTE on RPC only to service_role', () => {
    expect(migrationSql).toContain(
      "grant execute on function public.check_and_increment_comment_rate_limit(text, text, integer, integer, integer) to service_role"
    )
  })

  it('grants select, insert, delete on rate-limit table to service_role', () => {
    expect(migrationSql).toContain(
      'grant select, insert, delete on public.public_comment_rate_limits to service_role'
    )
  })

  it('does not grant UPDATE on rate-limit table to service_role', () => {
    const updateGrants = migrationSql.match(/grant\s+update\s+on\s+public\.public_comment_rate_limits\s+to\s+service_role/g)
    expect(updateGrants).toBeNull()
  })

  it('drops public read policy on public_program_links', () => {
    expect(migrationSql).toContain(
      "drop policy if exists public_program_links_read on public.public_program_links"
    )
  })

  it('drops public read and insert policies on public_comments', () => {
    expect(migrationSql).toContain(
      "drop policy if exists public_comments_read on public.public_comments"
    )
    expect(migrationSql).toContain(
      "drop policy if exists public_comments_insert on public.public_comments"
    )
  })

  it('does not grant any access to public on public_program_links', () => {
    const publicGrants = migrationSql.match(/grant\s+\w+\s+on\s+public\.public_program_links\s+to\s+public/g)
    expect(publicGrants).toBeNull()
  })

  it('does not grant any access to anon on public_program_links', () => {
    const anonGrants = migrationSql.match(/grant\s+\w+\s+on\s+public\.public_program_links\s+to\s+anon/g)
    expect(anonGrants).toBeNull()
  })

  it('does not grant any access to authenticated on public_program_links', () => {
    const authGrants = migrationSql.match(/grant\s+\w+\s+on\s+public\.public_program_links\s+to\s+authenticated/g)
    expect(authGrants).toBeNull()
  })

  it('creates the rate limit RPC function', () => {
    expect(migrationSql).toContain(
      'create or replace function public.check_and_increment_comment_rate_limit'
    )
  })

  it('enables RLS on public_comment_rate_limits', () => {
    expect(migrationSql).toContain(
      'alter table public.public_comment_rate_limits enable row level security'
    )
  })

  it('uses pg_advisory_xact_lock for concurrency safety', () => {
    expect(migrationSql).toContain('pg_advisory_xact_lock')
  })

  it('uses event-based sliding window (delete expired events)', () => {
    expect(migrationSql).toContain(
      'delete from public.public_comment_rate_limits'
    )
    expect(migrationSql).toContain('created_at <= v_window_start')
  })

  it('uses strict greater-than boundary for active events', () => {
    expect(migrationSql).toContain('created_at > v_window_start')
  })

  it('creates rate-limit table with id, token_hash, sender_hash, created_at columns', () => {
    expect(migrationSql).toContain('id uuid primary key default gen_random_uuid()')
    expect(migrationSql).toContain('token_hash text not null')
    expect(migrationSql).toContain('sender_hash text not null')
    expect(migrationSql).toContain('created_at timestamptz not null default now()')
  })

  it('creates indexes for token and timestamp lookups', () => {
    expect(migrationSql).toContain(
      'create index if not exists public_comment_rate_limits_token_created_idx'
    )
    expect(migrationSql).toContain(
      'create index if not exists public_comment_rate_limits_token_sender_created_idx'
    )
  })

  it('does not store raw public tokens or IP addresses', () => {
    expect(migrationSql).not.toMatch(/ip_address/i)
    expect(migrationSql).not.toMatch(/raw_token/i)
    expect(migrationSql).not.toMatch(/plaintext_token/i)
  })

  it('does not use aggregate counter columns', () => {
    expect(migrationSql).not.toContain('count integer not null default 1')
    expect(migrationSql).not.toContain('window_start timestamptz not null default now()')
    expect(migrationSql).not.toContain('unique(token_hash, sender_hash)')
  })

  it('sets a fixed safe search_path', () => {
    expect(migrationSql).toContain('set search_path = public, pg_temp')
  })

  it('qualifies table names with public schema', () => {
    expect(migrationSql).toContain('public.public_comment_rate_limits')
  })

  it('validates null or empty token_hash', () => {
    expect(migrationSql).toContain("p_token_hash is null or p_token_hash = ''")
  })

  it('validates null or empty sender_hash', () => {
    expect(migrationSql).toContain("p_sender_hash is null or p_sender_hash = ''")
  })

  it('validates window_minutes range (1-10080)', () => {
    expect(migrationSql).toContain('p_window_minutes is null or p_window_minutes < 1 or p_window_minutes > 10080');
  })

  it('validates max_per_sender range (1-10000)', () => {
    expect(migrationSql).toContain('p_max_per_sender is null or p_max_per_sender < 1 or p_max_per_sender > 10000');
  })

  it('validates max_per_token range (1-100000)', () => {
    expect(migrationSql).toContain('p_max_per_token is null or p_max_per_token < 1 or p_max_per_token > 100000');
  })

  it('raises exception for out-of-range numeric parameters instead of silent capping', () => {
    expect(migrationSql).toContain("raise exception 'window_minutes must be between 1 and 10080'");
    expect(migrationSql).toContain("raise exception 'max_per_sender must be between 1 and 10000'");
    expect(migrationSql).toContain("raise exception 'max_per_token must be between 1 and 100000'");
  })

  it('does not silently cap parameter values', () => {
    expect(migrationSql).not.toContain('p_window_minutes := 10080');
    expect(migrationSql).not.toContain('p_max_per_sender := 10000');
    expect(migrationSql).not.toContain('p_max_per_token := 100000');
  })

  it('uses clock_timestamp() after advisory lock', () => {
    const lockIndex = migrationSql.indexOf('perform pg_advisory_xact_lock')
    const clockIndex = migrationSql.indexOf('v_now := clock_timestamp()')
    expect(clockIndex).toBeGreaterThan(lockIndex)
  })

  it('acquires advisory lock before clock_timestamp()', () => {
    const lockMatch = migrationSql.match(/perform pg_advisory_xact_lock/)
    const clockMatch = migrationSql.match(/v_now := clock_timestamp\(\)/)
    expect(lockMatch).not.toBeNull()
    expect(clockMatch).not.toBeNull()
    expect(migrationSql.indexOf(clockMatch[0])).toBeGreaterThan(migrationSql.indexOf(lockMatch[0]))
  })

  it('adds RETURN after empty token hash denial', () => {
    const tokenDenialIndex = migrationSql.indexOf("p_token_hash is null or p_token_hash = ''")
    const returnQueryIndex = migrationSql.indexOf('return query select false, 0, 0, 0;', tokenDenialIndex)
    const returnIndex = migrationSql.indexOf('return;', returnQueryIndex)
    expect(returnIndex).toBeGreaterThan(returnQueryIndex)
  })

  it('adds RETURN after empty sender hash denial', () => {
    const senderDenialIndex = migrationSql.indexOf("p_sender_hash is null or p_sender_hash = ''")
    const returnQueryIndex = migrationSql.indexOf('return query select false, 0, 0, 0;', senderDenialIndex)
    const returnIndex = migrationSql.indexOf('return;', returnQueryIndex)
    expect(returnIndex).toBeGreaterThan(returnQueryIndex)
  })

  it('adds RETURN after per-sender rate-limit denial', () => {
    const senderLimitIndex = migrationSql.indexOf('if v_sender_count >= p_max_per_sender')
    const returnQueryIndex = migrationSql.indexOf(
      'return query select false, v_retry_after, v_sender_count, v_token_count;',
      senderLimitIndex
    )
    const returnIndex = migrationSql.indexOf('return;', returnQueryIndex)
    expect(returnIndex).toBeGreaterThan(returnQueryIndex)
  })

  it('adds RETURN after per-token rate-limit denial', () => {
    const tokenLimitIndex = migrationSql.indexOf('if v_token_count >= p_max_per_token')
    const returnQueryIndex = migrationSql.indexOf(
      'return query select false, v_retry_after, v_sender_count, v_token_count;',
      tokenLimitIndex
    )
    const returnIndex = migrationSql.indexOf('return;', returnQueryIndex)
    expect(returnIndex).toBeGreaterThan(returnQueryIndex)
  })

  it('does not use SECURITY DEFINER', () => {
    expect(migrationSql).not.toContain('security definer')
    expect(migrationSql).not.toContain('SECURITY DEFINER')
  })
})
