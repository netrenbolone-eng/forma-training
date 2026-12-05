import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const migrationPath =
  'supabase/migrations/202612050003_public_comment_rate_limit_migration.sql'
const migrationSql = readFileSync(migrationPath, 'utf-8')

describe('Migration 003 — public_comment_rate_limits schema migration', () => {
  describe('Fresh installation (table does not exist)', () => {
    it('creates table with new schema columns', () => {
      expect(migrationSql).toContain(
        'create table if not exists public.public_comment_rate_limits ('
      )
      expect(migrationSql).toContain('id uuid primary key default gen_random_uuid()')
      expect(migrationSql).toContain('token_hash text not null')
      expect(migrationSql).toContain('sender_hash text not null')
      expect(migrationSql).toContain('created_at timestamptz not null default now()')
    })

    it('creates indexes after table creation', () => {
      const tableIdx = migrationSql.indexOf('create table if not exists public.public_comment_rate_limits')
      const indexIdx = migrationSql.indexOf('create index if not exists public_comment_rate_limits_token_created_idx')
      expect(indexIdx).toBeGreaterThan(tableIdx)
    })

    it('enables RLS on the table', () => {
      expect(migrationSql).toContain(
        'alter table public.public_comment_rate_limits enable row level security'
      )
    })

    it('grants select, insert, delete to service_role', () => {
      expect(migrationSql).toContain(
        'grant select, insert, delete on public.public_comment_rate_limits to service_role'
      )
    })
  })

  describe('Legacy schema migration (table exists with count, window_start, updated_at)', () => {
    it('archives legacy table before structural changes', () => {
      expect(migrationSql).toContain('public_comment_rate_limits_legacy_archive_')
      expect(migrationSql).toContain('create table if not exists')
      expect(migrationSql).toContain('as select * from public.public_comment_rate_limits')
    })

    it('does not overwrite existing archive table', () => {
      expect(migrationSql).toContain('create table if not exists public.public_comment_rate_limits_legacy_archive_')
    })

    it('conditionally adds id column', () => {
      expect(migrationSql).toContain("column_name = 'id'")
      expect(migrationSql).toContain('add column id uuid')
    })

    it('conditionally adds token_hash column', () => {
      expect(migrationSql).toContain("column_name = 'token_hash'")
      expect(migrationSql).toContain('add column token_hash text not null default')
    })

    it('conditionally adds sender_hash column', () => {
      expect(migrationSql).toContain("column_name = 'sender_hash'")
      expect(migrationSql).toContain('add column sender_hash text not null default')
    })

    it('conditionally adds created_at column', () => {
      expect(migrationSql).toContain("column_name = 'created_at'")
      expect(migrationSql).toContain('add column created_at timestamptz not null default')
    })

    it('adds primary key if none exists', () => {
      expect(migrationSql).toContain("constraint_type = 'PRIMARY KEY'")
      expect(migrationSql).toContain('add primary key (id)')
    })

    it('drops legacy count column only after new columns exist', () => {
      const addTokenHashIdx = migrationSql.indexOf("add column token_hash text not null default")
      const dropCountIdx = migrationSql.indexOf('drop column if exists count')
      expect(dropCountIdx).toBeGreaterThan(addTokenHashIdx)
    })

    it('drops legacy window_start column', () => {
      expect(migrationSql).toContain('drop column if exists window_start')
    })

    it('drops legacy updated_at column', () => {
      expect(migrationSql).toContain('drop column if exists updated_at')
    })

    it('does not silently destroy legacy data without archiving', () => {
      const archiveIdx = migrationSql.indexOf('public_comment_rate_limits_legacy_archive_')
      const dropCountIdx = migrationSql.indexOf('drop column if exists count')
      expect(dropCountIdx).toBeGreaterThan(archiveIdx)
    })
  })

  describe('Existing complete new schema (idempotent)', () => {
    it('does not fail when table already exists', () => {
      expect(migrationSql).toContain('create table if not exists public.public_comment_rate_limits')
    })

    it('does not add duplicate columns', () => {
      expect(migrationSql).toContain('if not exists (')
      expect(migrationSql).toContain('select 1 from information_schema.columns')
      expect(migrationSql).toContain("and column_name = 'id'")
      expect(migrationSql).toContain("and column_name = 'token_hash'")
      expect(migrationSql).toContain("and column_name = 'sender_hash'")
      expect(migrationSql).toContain("and column_name = 'created_at'")
    })

    it('does not add duplicate primary key', () => {
      expect(migrationSql).toContain("constraint_type = 'PRIMARY KEY'")
    })
  })

  describe('Archive table safety', () => {
    it('uses IF NOT EXISTS for archive table to prevent overwrite', () => {
      expect(migrationSql).toContain('create table if not exists public.public_comment_rate_limits_legacy_archive_')
    })

    it('uses timestamped archive name', () => {
      expect(migrationSql).toContain('to_char(now(),')
    })
  })

  describe('RPC function', () => {
    it('creates or replaces the rate-limit RPC function', () => {
      expect(migrationSql).toContain(
        'create or replace function public.check_and_increment_comment_rate_limit'
      )
    })

    it('uses per-token advisory transaction lock', () => {
      expect(migrationSql).toContain('pg_advisory_xact_lock')
    })

    it('acquires clock_timestamp() after advisory lock', () => {
      const lockIndex = migrationSql.indexOf('perform pg_advisory_xact_lock')
      const clockIndex = migrationSql.indexOf('v_now := clock_timestamp()')
      expect(clockIndex).toBeGreaterThan(lockIndex)
    })

    it('uses true sliding-window event counting', () => {
      expect(migrationSql).toContain('delete from public.public_comment_rate_limits')
      expect(migrationSql).toContain('created_at <= v_window_start')
      expect(migrationSql).toContain('created_at > v_window_start')
    })

    it('checks limits before inserting events', () => {
      const firstLimitIdx = migrationSql.indexOf('if v_sender_count >= p_max_per_sender')
      const insertIdx = migrationSql.indexOf('insert into public.public_comment_rate_limits')
      expect(insertIdx).toBeGreaterThan(firstLimitIdx)
    })

    it('rejects null or empty token_hash', () => {
      expect(migrationSql).toContain("p_token_hash is null or p_token_hash = ''")
    })

    it('rejects null or empty sender_hash', () => {
      expect(migrationSql).toContain("p_sender_hash is null or p_sender_hash = ''")
    })

    it('validates window_minutes range (1-10080)', () => {
      expect(migrationSql).toContain('p_window_minutes is null or p_window_minutes < 1 or p_window_minutes > 10080')
    })

    it('validates max_per_sender range (1-10000)', () => {
      expect(migrationSql).toContain('p_max_per_sender is null or p_max_per_sender < 1 or p_max_per_sender > 10000')
    })

    it('validates max_per_token range (1-100000)', () => {
      expect(migrationSql).toContain('p_max_per_token is null or p_max_per_token < 1 or p_max_per_token > 100000')
    })

    it('uses RETURN after every RETURN QUERY denial branch', () => {
      // Empty token hash
      const tokenDenialIdx = migrationSql.indexOf("p_token_hash is null or p_token_hash = ''")
      const tokenRQIdx = migrationSql.indexOf('return query select false, 0, 0, 0;', tokenDenialIdx)
      const tokenReturnIdx = migrationSql.indexOf('return;', tokenRQIdx)
      expect(tokenReturnIdx).toBeGreaterThan(tokenRQIdx)

      // Empty sender hash
      const senderDenialIdx = migrationSql.indexOf("p_sender_hash is null or p_sender_hash = ''")
      const senderRQIdx = migrationSql.indexOf('return query select false, 0, 0, 0;', senderDenialIdx)
      const senderReturnIdx = migrationSql.indexOf('return;', senderRQIdx)
      expect(senderReturnIdx).toBeGreaterThan(senderRQIdx)

      // Per-sender limit
      const senderLimitIdx = migrationSql.indexOf('if v_sender_count >= p_max_per_sender')
      const senderLimitRQIdx = migrationSql.indexOf(
        'return query select false, v_retry_after, v_sender_count, v_token_count;',
        senderLimitIdx
      )
      const senderLimitReturnIdx = migrationSql.indexOf('return;', senderLimitRQIdx)
      expect(senderLimitReturnIdx).toBeGreaterThan(senderLimitRQIdx)

      // Per-token limit
      const tokenLimitIdx = migrationSql.indexOf('if v_token_count >= p_max_per_token')
      const tokenLimitRQIdx = migrationSql.indexOf(
        'return query select false, v_retry_after, v_sender_count, v_token_count;',
        tokenLimitIdx
      )
      const tokenLimitReturnIdx = migrationSql.indexOf('return;', tokenLimitRQIdx)
      expect(tokenLimitReturnIdx).toBeGreaterThan(tokenLimitRQIdx)
    })

    it('does not use SECURITY DEFINER', () => {
      expect(migrationSql).not.toContain('security definer')
      expect(migrationSql).not.toContain('SECURITY DEFINER')
    })
  })

  describe('Privileges', () => {
    it('revokes all from public, anon, authenticated on rate-limit table', () => {
      expect(migrationSql).toContain(
        'revoke all on public.public_comment_rate_limits from public, anon, authenticated'
      )
    })

    it('revokes EXECUTE from PUBLIC, anon, authenticated on RPC', () => {
      expect(migrationSql).toContain(
        "revoke execute on function public.check_and_increment_comment_rate_limit(text, text, integer, integer, integer) from public, anon, authenticated"
      )
    })

    it('grants EXECUTE only to service_role on RPC', () => {
      expect(migrationSql).toContain(
        "grant execute on function public.check_and_increment_comment_rate_limit(text, text, integer, integer, integer) to service_role"
      )
    })

    it('does not grant UPDATE on rate-limit table', () => {
      const updateGrants = migrationSql.match(
        /grant\s+update\s+on\s+public\.public_comment_rate_limits\s+to\s+service_role/g
      )
      expect(updateGrants).toBeNull()
    })
  })

  describe('Migration ordering (002 → 003 interaction)', () => {
    it('is idempotent if migration 002 already applied the new schema', () => {
      // CREATE TABLE IF NOT EXISTS is a no-op when table exists with new schema
      expect(migrationSql).toContain('create table if not exists public.public_comment_rate_limits')
      // Conditional column adds are no-ops when columns already exist
      expect(migrationSql).toContain('if not exists (')
      expect(migrationSql).toContain('select 1 from information_schema.columns')
      // Index creation is idempotent with IF NOT EXISTS
      expect(migrationSql).toContain('create index if not exists public_comment_rate_limits_token_created_idx')
      expect(migrationSql).toContain('create index if not exists public_comment_rate_limits_token_sender_created_idx')
    })

    it('can run independently if migration 002 was never applied', () => {
      // Creates table from scratch with all required columns
      expect(migrationSql).toContain('id uuid primary key default gen_random_uuid()')
      expect(migrationSql).toContain('token_hash text not null')
      expect(migrationSql).toContain('sender_hash text not null')
      expect(migrationSql).toContain('created_at timestamptz not null default now()')
      // Creates indexes after columns exist
      const tableIdx = migrationSql.indexOf('create table if not exists public.public_comment_rate_limits')
      const indexIdx = migrationSql.indexOf('create index if not exists public_comment_rate_limits_token_created_idx')
      expect(indexIdx).toBeGreaterThan(tableIdx)
    })
  })
})
