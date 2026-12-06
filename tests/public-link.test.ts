import { describe, it, expect, vi } from 'vitest'
import { handlePublicLinkRequest } from '../supabase/functions/public-link/index.ts'

vi.mock('../supabase/functions/_shared/auth.ts', () => ({
  adminClient: () => ({}),
  sha256: async (v: string) => `hash:${v}`,
  randomToken: () => 'tok'.padEnd(64, 'a'),
  requireRole: async () => ({}),
  logAdminAction: vi.fn(async () => undefined),
  jsonResponse: (body: unknown, status = 200) => ({ body, status }),
  preflight: () => null,
}))

type Row = Record<string, any>
const P1 = '11111111-1111-4111-8111-111111111111'
const L1 = '22222222-2222-4222-8222-222222222222'

function fakeAdmin(tables: Record<string, Row[]>) {
  return {
    from(table: string) {
      const rows = tables[table]
      let filtered = [...rows]
      let pendingUpdate: Row | null = null
      let pendingInsert: Row | null = null
      const b: any = {
        select() { return b },
        eq(c: string, v: unknown) { filtered = filtered.filter((r) => r[c] === v); return b },
        insert(r: Row) { pendingInsert = r; return b },
        update(r: Row) { pendingUpdate = r; return b },
        maybeSingle: async () => ({ data: filtered[0] ?? null, error: null }),
        single: async () => {
          if (pendingInsert) { const r = { id: L1, ...pendingInsert }; rows.push(r); return { data: r, error: null } }
          return { data: filtered[0] ?? null, error: null }
        },
        then: (res: (v: unknown) => unknown) => {
          if (pendingUpdate) filtered.forEach((r) => Object.assign(r, pendingUpdate))
          return res({ data: null, error: null })
        },
      }
      return b
    },
  } as any
}

const tables = () => ({
  programs: [{ id: P1, trainer_link_id: 'trainerA' }],
  public_program_links: [{ id: L1, program_id: P1, revoked_at: null }],
})
const req = (body: unknown, method = 'POST') => new Request('https://x', { method, body: method === 'POST' ? JSON.stringify(body) : undefined })
const run = (body: unknown, linkId = 'trainerA', t: any = tables()) =>
  handlePublicLinkRequest(req(body), fakeAdmin(t), { userId: 'u', linkId }, 'https://app.example/') as unknown as Promise<{ body: any; status: number }>

describe('public-link', () => {
  it('creates a link for the trainer who owns the program; stores only the hash; url uses /p/<token>', async () => {
    const t = tables()
    const res = await run({ action: 'create', programId: P1, expiresInDays: 7 }, 'trainerA', t)
    expect(res.status).toBe(200)
    expect(res.body.url).toMatch(/^https:\/\/app\.example\/p\/tokaaaa/)
    const stored = t.public_program_links.at(-1)!
    expect(stored.token_hash).toMatch(/^hash:tok/)
    expect(Object.keys(stored).sort()).toEqual(['expires_at', 'id', 'program_id', 'token_hash'])
    expect(new Date(stored.expires_at).getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000)
  })

  it("refuses to create or revoke links for another trainer's program", async () => {
    expect((await run({ action: 'create', programId: P1 }, 'trainerB')).status).toBe(403)
    expect((await run({ action: 'revoke', linkId: L1 }, 'trainerB')).status).toBe(403)
  })

  it('validates input', async () => {
    expect((await run({ action: 'create', programId: 'nope' })).status).toBe(400)
    expect((await run({ action: 'create', programId: P1, expiresInDays: 0 })).status).toBe(400)
    expect((await run({ action: 'create', programId: P1, expiresInDays: 9999 })).status).toBe(400)
    expect((await run({ action: 'create', programId: '33333333-3333-4333-8333-333333333333' })).status).toBe(404)
    expect((await run({ action: 'zzz' })).status).toBe(400)
    expect((await handlePublicLinkRequest(req({}, 'GET'), fakeAdmin(tables()), { userId: 'u', linkId: 'a' }, '')).status).toBe(405)
  })

  it('revokes an owned link (idempotent)', async () => {
    const t = tables()
    expect((await run({ action: 'revoke', linkId: L1 }, 'trainerA', t)).status).toBe(200)
    expect(t.public_program_links[0].revoked_at).toBeTruthy()
    expect((await run({ action: 'revoke', linkId: L1 }, 'trainerA', t)).status).toBe(200)
    expect((await run({ action: 'revoke', linkId: '44444444-4444-4444-8444-444444444444' }, 'trainerA', t)).status).toBe(404)
  })
})
