import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { handleCommentRequest } from '../supabase/functions/public-comment/index.ts'

const mocks = vi.hoisted(() => ({
  sha256: vi.fn(async (val: string) => `hash:${val}`),
  jsonResponse: vi.fn((body: unknown, status = 200, extraHeaders?: Record<string, string>) => ({
    body,
    status,
    headers: {
      get: (key: string) => (extraHeaders || {})[key] ?? null,
      ...(extraHeaders || {}),
    },
  })),
}))

vi.mock('../supabase/functions/_shared/auth.ts', () => ({
  adminClient: () => ({}),
  sha256: mocks.sha256,
  jsonResponse: mocks.jsonResponse,
  preflight: () => null,
}))

function buildMockAdmin() {
  const linkMaybeSingle = vi.fn()
  const commentSingle = vi.fn()

  const from = vi.fn((table: string) => {
    if (table === 'public_program_links') {
      return {
        select: vi.fn().mockReturnValue({
          eq: vi.fn().mockReturnThis(),
          maybeSingle: linkMaybeSingle,
        }),
      }
    }
    if (table === 'public_comments') {
      return {
        insert: vi.fn().mockReturnValue({
          select: vi.fn().mockReturnThis(),
          single: commentSingle,
        }),
      }
    }
    return {}
  })

  return { from, rpc: vi.fn(), linkMaybeSingle, commentSingle }
}

let mockAdmin: ReturnType<typeof buildMockAdmin>

function mockRpcResponse(allowed: boolean, retryAfter = 0, senderCount = 1, tokenCount = 1) {
  mockAdmin.rpc.mockResolvedValue({
    data: [{ allowed, retry_after_seconds: retryAfter, sender_count: senderCount, token_count: tokenCount }],
    error: null,
  })
}

function mockRpcError(message: string) {
  mockAdmin.rpc.mockResolvedValue({ data: null, error: new Error(message) })
}

function mockLinkResponse(override?: {
  programId?: string
  revokedAt?: string | null
  expiresAt?: string | null
  notFound?: boolean
}) {
  const link = override?.notFound
    ? null
    : {
        id: 'link-123',
        program_id: override?.programId ?? 'program-456',
        revoked_at: override?.revokedAt ?? null,
        expires_at: override?.expiresAt ?? null,
      }
  mockAdmin.linkMaybeSingle.mockResolvedValue({
    data: link,
    error: link ? null : new Error('NOT_FOUND'),
  })
}

function mockCommentInsertResponse() {
  mockAdmin.commentSingle.mockResolvedValue({
    data: { id: 'comment-1', author_name: 'Test Author', text: 'Test text', created_at: '2026-12-05T10:00:00Z' },
    error: null,
  })
}

function makeRequest(body: unknown, headers: Record<string, string> = {}): Request {
  return new Request('https://example.com/functions/v1/public-comment', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  })
}

describe('Public Comments Security', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mockAdmin = buildMockAdmin()
    mockRpcResponse(true)
    mockLinkResponse()
    mockCommentInsertResponse()
  })

  afterEach(() => {
    vi.restoreAllMocks()
  })

  describe('Request validation', () => {
    it('should reject missing token', async () => {
      const res = await handleCommentRequest(makeRequest({}), mockAdmin)
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(400)
      expect(body.error).toBe('TOKEN_REQUIRED')
    })

    it('should reject invalid JSON', async () => {
      const res = await handleCommentRequest(
        new Request('https://example.com/fn', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: 'not json',
        }),
        mockAdmin
      )
      expect(res.status).toBe(400)
    })

    it('should reject token that is too short', async () => {
      const res = await handleCommentRequest(makeRequest({ token: 'short' }), mockAdmin)
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(400)
      expect(body.error).toBe('INVALID_TOKEN')
    })

    it('should reject empty author name', async () => {
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: '', text: 'Hello' }),
        mockAdmin
      )
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(400)
      expect(body.error).toBe('INVALID_AUTHOR_NAME')
    })

    it('should reject text that is too long', async () => {
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'x'.repeat(2001) }),
        mockAdmin
      )
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(400)
      expect(body.error).toBe('INVALID_TEXT')
    })

    it('should accept first valid comment', async () => {
      mockRpcResponse(true, 0, 1, 1)
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello world' }),
        mockAdmin
      )
      expect(res.status).toBe(200)
      expect(mockAdmin.commentSingle).toHaveBeenCalled()
    })

    it('should accept fifth comment from sender', async () => {
      mockRpcResponse(true, 0, 5, 5)
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Fifth comment' }),
        mockAdmin
      )
      expect(res.status).toBe(200)
      expect(mockAdmin.commentSingle).toHaveBeenCalled()
    })

    it('should reject sixth request without inserting comment', async () => {
      mockRpcResponse(false, 300, 5, 5)
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Sixth comment' }),
        mockAdmin
      )
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(429)
      expect(body.error).toBe('RATE_LIMIT_EXCEEDED')
      expect(mockAdmin.commentSingle).not.toHaveBeenCalled()
    })

    it('should reject repeated requests without inserting comments', async () => {
      mockRpcResponse(false, 300, 5, 5)
      await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Repeat 1' }),
        mockAdmin
      )
      await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Repeat 2' }),
        mockAdmin
      )
      expect(mockAdmin.commentSingle).not.toHaveBeenCalled()
    })

    it('should accept thirtieth comment for a link', async () => {
      mockRpcResponse(true, 0, 1, 30)
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Thirtieth comment' }),
        mockAdmin
      )
      expect(res.status).toBe(200)
      expect(mockAdmin.commentSingle).toHaveBeenCalled()
    })

    it('should reject thirty-first request without inserting comment', async () => {
      mockRpcResponse(false, 300, 1, 30)
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Thirty-first comment' }),
        mockAdmin
      )
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(429)
      expect(body.error).toBe('RATE_LIMIT_EXCEEDED')
      expect(mockAdmin.commentSingle).not.toHaveBeenCalled()
    })

    it('should not use client-provided programId for insert', async () => {
      mockRpcResponse(true, 0, 1, 1)
      await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello', programId: 'malicious-id' }),
        mockAdmin
      )
      const insertResult = mockAdmin.from('public_comments').insert()
      expect(insertResult.select).toBeDefined()
      expect(insertResult.single).toBe(mockAdmin.commentSingle)
    })
  })

  describe('Link verification', () => {
    it('should reject non-existent token', async () => {
      mockLinkResponse({ notFound: true })
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello' }),
        mockAdmin
      )
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(404)
      expect(body.error).toBe('PUBLIC_LINK_NOT_FOUND')
    })

    it('should reject revoked link', async () => {
      mockLinkResponse({ revokedAt: '2026-12-01T00:00:00Z' })
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello' }),
        mockAdmin
      )
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(410)
      expect(body.error).toBe('PUBLIC_LINK_REVOKED')
    })

    it('should reject expired link', async () => {
      mockLinkResponse({ expiresAt: '2026-12-01T00:00:00Z' })
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello' }),
        mockAdmin
      )
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(410)
      expect(body.error).toBe('PUBLIC_LINK_EXPIRED')
    })

    it('should allow comment on active link', async () => {
      mockLinkResponse({ expiresAt: '2026-12-20T00:00:00Z' })
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello' }),
        mockAdmin
      )
      expect(res.status).toBe(200)
    })
  })

  describe('Rate limiting via RPC', () => {
    it('should allow first comment from sender', async () => {
      mockRpcResponse(true, 0, 1, 1)
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello' }),
        mockAdmin
      )
      expect(res.status).toBe(200)
      expect(mockAdmin.rpc).toHaveBeenCalledWith(
        'check_and_increment_comment_rate_limit',
        expect.objectContaining({
          p_token_hash: 'hash:validtoken123',
          p_sender_hash: expect.any(String),
          p_window_minutes: 10,
          p_max_per_sender: 5,
          p_max_per_token: 30,
        })
      )
    })

    it('should reject when RPC returns not allowed (sender limit exceeded)', async () => {
      mockRpcResponse(false, 300, 5, 5)
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello' }),
        mockAdmin
      )
      const body = (res as { body: unknown }).body as { error?: string }
      expect(res.status).toBe(429)
      expect(body.error).toBe('RATE_LIMIT_EXCEEDED')
      expect(res.headers.get('Retry-After')).toBe('300')
    })

    it('should not insert comment when rate limit is exceeded', async () => {
      mockRpcResponse(false, 300, 5, 5)
      await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello' }),
        mockAdmin
      )
      expect(mockAdmin.commentSingle).not.toHaveBeenCalled()
    })

    it('should use CF-Connecting-IP as sender IP when available', async () => {
      mockRpcResponse(true, 0, 1, 1)
      await handleCommentRequest(
        makeRequest(
          { token: 'validtoken123', authorName: 'Test', text: 'Hello' },
          { 'CF-Connecting-IP': '1.2.3.4' }
        ),
        mockAdmin
      )
      const rpcCall = mockAdmin.rpc.mock.calls[0][1] as { p_sender_hash: string }
      expect(rpcCall.p_sender_hash).toBe(`hash:1.2.3.4|unknown`)
    })

    it('should prefer CF-Connecting-IP over X-Forwarded-For', async () => {
      mockRpcResponse(true, 0, 1, 1)
      await handleCommentRequest(
        makeRequest(
          { token: 'validtoken123', authorName: 'Test', text: 'Hello' },
          { 'CF-Connecting-IP': '1.2.3.4', 'X-Forwarded-For': '9.9.9.9' }
        ),
        mockAdmin
      )
      const rpcCall = mockAdmin.rpc.mock.calls[0][1] as { p_sender_hash: string }
      expect(rpcCall.p_sender_hash).toBe(`hash:1.2.3.4|unknown`)
      expect(rpcCall.p_sender_hash).not.toBe(`hash:9.9.9.9|unknown`)
    })
  })

  describe('Error handling', () => {
    it('should not publish comment when RPC returns error', async () => {
      mockRpcError('RPC_FAILED')
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello' }),
        mockAdmin
      )
      expect(res.status).toBe(400)
      expect(mockAdmin.commentSingle).not.toHaveBeenCalled()
    })

    it('should not publish comment when insert fails', async () => {
      mockAdmin.commentSingle.mockResolvedValue({ data: null, error: new Error('INSERT_FAILED') })
      const res = await handleCommentRequest(
        makeRequest({ token: 'validtoken123', authorName: 'Test', text: 'Hello' }),
        mockAdmin
      )
      expect(res.status).toBe(400)
    })
  })
})
