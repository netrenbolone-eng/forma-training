import { describe, it, expect, vi } from 'vitest'
import { handlePublicProgramRequest } from '../supabase/functions/program-public/index.ts'

vi.mock('../supabase/functions/_shared/auth.ts', () => ({
  adminClient: () => ({}),
  sha256: async (v: string) => `hash:${v}`,
  jsonResponse: (body: unknown, status = 200) => ({ body, status }),
  preflight: () => null,
}))

type Row = Record<string, unknown>
type Tables = Record<string, Row[]>

// Minimal chainable fake of the supabase-js query builder (select/eq/in/order/maybeSingle/await).
// It only returns the columns requested in select(), like PostgREST does.
function fakeAdmin(tables: Tables) {
  return {
    from(table: string) {
      let rows = [...(tables[table] ?? [])]
      let cols: string[] | null = null
      const b: any = {
        select(c: string) { cols = c.split(',').map((x) => x.trim()); return b },
        eq(col: string, val: unknown) { rows = rows.filter((r) => r[col] === val); return b },
        in(col: string, vals: unknown[]) { rows = rows.filter((r) => vals.includes(r[col])); return b },
        order(col: string, o?: { ascending?: boolean }) {
          rows = [...rows].sort((a, c) => (Number(a[col]) - Number(c[col])) * (o?.ascending === false ? -1 : 1)); return b
        },
        maybeSingle: async () => ({ data: project(rows)[0] ?? null, error: null }),
        then: (res: (v: unknown) => unknown) => res({ data: project(rows), error: null }),
      }
      const project = (rs: Row[]) => rs.map((r) => (cols ? Object.fromEntries(cols.map((c) => [c, r[c]])) : r))
      return b
    },
  } as any
}

const base = (): Tables => ({
  public_program_links: [{ id: 'l1', token_hash: 'hash:validtoken123', program_id: 'p1', revoked_at: null, expires_at: null }],
  programs: [{ id: 'p1', title: 'Push/Pull', description: 'd', version: 2, created_at: '2026-12-01T00:00:00Z', client_link_id: 'SECRET-CLIENT' }],
  program_days: [{ id: 'd1', program_id: 'p1', day_index: 1, title: 'Day A' }, { id: 'd2', program_id: 'p1', day_index: 2, title: 'Day B' }],
  program_items: [
    { id: 'i2', program_day_id: 'd1', exercise_id: 'e1', sets: 3, reps_from: 8, reps_to: 10, sort_order: 2 },
    { id: 'i1', program_day_id: 'd1', exercise_id: 'e1', sets: 4, reps_from: 5, reps_to: 5, sort_order: 1 },
    { id: 'i3', program_day_id: 'd2', exercise_id: 'e2', sets: 2, reps_from: 12, reps_to: 15, sort_order: 1 },
  ],
  exercises: [{ id: 'e1', name_ru: 'Жим', name_latin: 'Bench', owner_link_id: 'SECRET-OWNER' }, { id: 'e2', name_ru: 'Тяга' }],
  public_comments: [{ id: 'c1', program_id: 'p1', author_name: 'A', text: 'hi', created_at: '2026-12-02T00:00:00Z' }],
})

const post = (body: unknown) => new Request('https://x/f', { method: 'POST', body: JSON.stringify(body) })
const call = (req: Request, t: Tables = base()) => handlePublicProgramRequest(req, fakeAdmin(t)) as unknown as Promise<{ body: any; status: number }>

describe('program-public', () => {
  it('serves the POST { token } request the web client actually sends, with exercises inside their days', async () => {
    const res = await call(post({ token: 'validtoken123' }))
    expect(res.status).toBe(200)
    expect(res.body.days).toHaveLength(2)
    expect(res.body.days[0].items.map((i: any) => i.id)).toEqual(['i1', 'i2']) // sorted, assigned to day 1
    expect(res.body.days[1].items.map((i: any) => i.id)).toEqual(['i3'])
    expect(res.body.days[0].items[0].exercise.name_ru).toBe('Жим')
    expect(res.body.comments).toHaveLength(1)
  })

  it('still supports GET ?token=', async () => {
    const res = await call(new Request('https://x/f?token=validtoken123'))
    expect(res.status).toBe(200)
    expect(res.body.days[0].items.length).toBeGreaterThan(0)
  })

  it('does not leak internal identifiers or private columns', async () => {
    const res = await call(post({ token: 'validtoken123' }))
    const json = JSON.stringify(res.body)
    expect(res.body.program.id).toBeUndefined()
    expect(json).not.toContain('SECRET-CLIENT')
    expect(json).not.toContain('SECRET-OWNER')
    expect(json).not.toContain('client_link_id')
  })

  it('rejects unknown, short, revoked and expired tokens', async () => {
    expect((await call(post({ token: 'doesnotexist1' }))).status).toBe(404)
    expect((await call(post({ token: 'short' }))).status).toBe(400)
    expect((await call(post({}))).status).toBe(400)
    const revoked = base(); revoked.public_program_links[0].revoked_at = '2026-12-03T00:00:00Z'
    expect((await call(post({ token: 'validtoken123' }), revoked)).status).toBe(410)
    const expired = base(); expired.public_program_links[0].expires_at = '2020-01-01T00:00:00Z'
    expect((await call(post({ token: 'validtoken123' }), expired)).status).toBe(410)
  })

  it('returns only the program of the validated token', async () => {
    const t = base()
    t.programs.push({ id: 'p2', title: 'OTHER', description: null, version: 1, created_at: 'x' })
    t.program_days.push({ id: 'd9', program_id: 'p2', day_index: 1, title: 'Other day' })
    const res = await call(post({ token: 'validtoken123' }), t)
    expect(res.body.program.title).toBe('Push/Pull')
    expect(JSON.stringify(res.body)).not.toContain('Other day')
  })

  it('handles bad JSON and wrong methods', async () => {
    expect((await call(new Request('https://x/f', { method: 'POST', body: '{nope' }))).status).toBe(400)
    expect((await call(new Request('https://x/f', { method: 'PUT' }))).status).toBe(405)
  })
})
