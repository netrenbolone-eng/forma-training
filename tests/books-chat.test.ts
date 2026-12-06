import { describe, it, expect, vi, beforeEach } from 'vitest'
import { handleChatRequest } from '../supabase/functions/books-chat/index.ts'

const m = vi.hoisted(() => ({
  requireAppSession: vi.fn(),
  chatComplete: vi.fn(),
  embedTexts: vi.fn(),
}))

vi.mock('../supabase/functions/_shared/auth.ts', () => ({
  adminClient: () => ({}),
  jsonResponse: (body: unknown, status = 200) => ({ body, status }),
  failureResponse: (e: unknown, code: string) => {
    const msg = e instanceof Error ? e.message : ''
    return msg === 'AUTH_REQUIRED' ? { body: { error: msg }, status: 401 } : { body: { error: code }, status: 500 }
  },
  preflight: () => null,
  requireAppSession: m.requireAppSession,
}))
vi.mock('../supabase/functions/_shared/books.ts', () => ({ chatComplete: m.chatComplete, embedTexts: m.embedTexts }))

const chunk = {
  id: 'c1', book_id: 'b1', chapter: '3', page: 42, text: 'Гипертрофия зависит от объёма.',
  chunk_index: 7, score: 0.9, book_title: 'Научные основы', book_author: 'Иванов',
}
const admin = (data: unknown[] | null, error: unknown = null) => ({ rpc: vi.fn(async () => ({ data, error })) }) as any
const req = (body: unknown) => new Request('https://x', { method: 'POST', body: JSON.stringify(body) })
const run = (body: unknown, a: any) => handleChatRequest(req(body), a) as unknown as Promise<{ body: any; status: number }>

beforeEach(() => {
  vi.clearAllMocks()
  m.requireAppSession.mockResolvedValue({})
  m.embedTexts.mockResolvedValue(null)
})

describe('books-chat', () => {
  it('returns sources in the BookChunk shape the UI reads (book.title) and passes book names to the model', async () => {
    m.chatComplete.mockResolvedValue('Ответ [Книга «Научные основы», гл. 3, стр. 42]')
    const res = await run({ message: 'Как растут мышцы?' }, admin([chunk]))
    expect(res.status).toBe(200)
    expect(res.body.sources[0].book).toEqual({ title: 'Научные основы', author: 'Иванов' })
    expect(res.body.sources[0]).toMatchObject({ id: 'c1', book_id: 'b1', page: 42, chapter: '3' })
    const prompt = m.chatComplete.mock.calls[0][0][1].content as string
    expect(prompt).toContain('Книга «Научные основы, Иванов»')
    expect(prompt).not.toContain('Источник неизвестен')
  })

  it('does not call the model or fabricate sources when nothing is retrieved', async () => {
    const res = await run({ message: 'Что-то редкое' }, admin([]))
    expect(m.chatComplete).not.toHaveBeenCalled()
    expect(res.body.sources).toEqual([])
    expect(res.body.answer).toContain('нет информации')
  })

  it('when the model is unavailable, lists only really retrieved sources', async () => {
    m.chatComplete.mockResolvedValue(null)
    const res = await run({ message: 'Как растут мышцы?' }, admin([chunk]))
    expect(res.body.answer).toContain('Научные основы')
    expect(res.body.answer).toContain('стр. 42')
    expect(res.body.sources).toHaveLength(1)
  })

  it('uses the query embedding when an embedding provider is configured', async () => {
    m.embedTexts.mockResolvedValue([[0.1, 0.2]])
    m.chatComplete.mockResolvedValue('ok')
    const a = admin([chunk])
    await run({ message: 'вопрос' }, a)
    expect(a.rpc).toHaveBeenCalledWith('book_search', expect.objectContaining({ p_query_embedding: '[0.1,0.2]' }))
  })

  it('bounds untrusted client context before it reaches the prompt', async () => {
    m.chatComplete.mockResolvedValue('ok')
    const context = { user: Object.fromEntries(Array.from({ length: 50 }, (_, i) => [`k${i}`, 'x'.repeat(5000)])) }
    await run({ message: 'вопрос', context }, admin([chunk]))
    const prompt = m.chatComplete.mock.calls[0][0][1].content as string
    expect(prompt.length).toBeLessThan(20 * 600 + 4000)
    expect(prompt).not.toContain('k25:')
  })

  it('requires a message, rejects wrong methods and never leaks internal error text', async () => {
    expect((await run({ message: '   ' }, admin([]))).status).toBe(400)
    expect((await handleChatRequest(new Request('https://x', { method: 'GET' }), admin([])) as any).status).toBe(405)
    const res = await run({ message: 'q' }, admin(null, new Error('relation "book_chunks" does not exist')))
    expect(res.status).toBe(500)
    expect(JSON.stringify(res.body)).not.toContain('book_chunks')
    m.requireAppSession.mockRejectedValue(new Error('AUTH_REQUIRED'))
    expect((await run({ message: 'q' }, admin([]))).status).toBe(401)
  })
})
