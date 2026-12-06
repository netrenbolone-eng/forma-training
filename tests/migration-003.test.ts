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

  describe('Legacy / non-conforming table (behaviour is verified on real PostgreSQL by `npm run test:db`)', () => {
    it('detects a conforming table via the catalog (columns, types, NOT NULL, PK on id only)', () => {
      expect(migrationSql).toContain('pg_attribute')
      expect(migrationSql).toContain("format_type(a.atttypid, a.atttypmod), a.attnotnull")
      expect(migrationSql).toContain("c.contype = 'p'")
    })

    it('archives a non-conforming table by renaming it, never by copying or dropping data', () => {
      expect(migrationSql).toMatch(/alter table public\.public_comment_rate_limits rename to %I/)
      expect(migrationSql).not.toMatch(/create table if not exists public\.public_comment_rate_limits_legacy_archive/i)
      expect(migrationSql).not.toMatch(/drop table/i)
      expect(migrationSql).not.toMatch(/truncate/i)
      expect(migrationSql).not.toMatch(/drop column/i)
      expect(migrationSql).not.toMatch(/delete from public\.public_comment_rate_limits_legacy/i)
    })

    it('uses a unique archive name so a collision fails loudly instead of skipping', () => {
      expect(migrationSql).toContain("to_char(clock_timestamp(), 'YYYYMMDDHH24MISS')")
      expect(migrationSql).toContain('md5(random()::text)')
    })

    it('frees the primary-key name before creating the new table and locks the archive down', () => {
      expect(migrationSql).toContain('rename constraint')
      expect(migrationSql).toMatch(/enable row level security/)
      expect(migrationSql).toMatch(/revoke all on public\.%I from public, anon, authenticated/)
    })

    it('creates the new table with id uuid primary key default gen_random_uuid()', () => {
      expect(migrationSql).toContain('id uuid primary key default gen_random_uuid()')
    })

    it('does not rely on adding a nullable id column to existing rows', () => {
      expect(migrationSql).not.toMatch(/add column id uuid;/)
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


  describe('Migration ordering (002 -> 003)', () => {
    it('002 guards its index creation so a legacy table does not abort the chain', () => {
      const m002 = readFileSync('supabase/migrations/202612050002_public_comment_security_fixes.sql', 'utf-8')
      expect(m002).toMatch(/information_schema\.columns[\s\S]*column_name in \('token_hash', 'sender_hash', 'created_at'\)/)
    })

    it('003 can run with or without 002 applied', () => {
      expect(migrationSql).toContain('create or replace function public.check_and_increment_comment_rate_limit')
      expect(migrationSql).toContain('create table if not exists public.public_comment_rate_limits')
    })
  })
})
